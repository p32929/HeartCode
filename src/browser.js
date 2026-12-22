// The browser tool: a real headless browser (Chrome, Chromium or Edge, check.js: no packages; its own temp profile,
// port 0, killed by its PID) that stays open over a task's calls, for reading pages and testing the apps the model
// builds. One browser per session, opened by the first "open"; closed by "close", when the message is done (agent.js)
// or after BROWSER_IDLE of no use. Pages are the web, localhost (a dev server), or a file in the project (served from
// the project folder, as a page check does it).
import path from 'node:path'
import { openPage, serve } from './check.js'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const BROWSER_IDLE = 300_000
const MAX_TEXT = 12_000

// the element for "text" (the smallest visible one that shows it: links, buttons, inputs, labels first) or a selector:
// scrolled into view, its centre as { x, y }
const FIND = (what, selector) => `(() => {
  const what = ${JSON.stringify(what ?? '')}.trim().toLowerCase(), sel = ${JSON.stringify(selector ?? '')}
  const shown = (e) => { const r = e.getBoundingClientRect(), st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' }
  const label = (e) => (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || e.title || e.alt || '').trim().toLowerCase()
  let el
  if (sel) el = document.querySelector(sel)
  else {
    const all = [...document.querySelectorAll('a,button,input,textarea,select,label,summary,[role=button],[role=link],[role=tab],[onclick]')].filter(shown)
    el = all.find((e) => label(e) === what) || all.find((e) => label(e).includes(what))
    if (!el) el = [...document.querySelectorAll('body *')].filter((e) => shown(e) && (e.innerText || '').toLowerCase().includes(what)).sort((a, b) => a.innerText.length - b.innerText.length)[0]
  }
  if (!el) return null
  el.scrollIntoView({ block: 'center', inline: 'center' })
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase(), text: label(el).slice(0, 60) }
})()`

const PAGE_TEXT = `(() => ({ url: location.href, title: document.title, text: document.body ? document.body.innerText : '' }))()`

// the tool: action open (url) / click (text or selector) / type (text, into selector or the focused field; submit presses
// Enter) / read / screenshot / console / wait (text, selector or ms) / close. Returns { text, png } (png: a screenshot).
export async function browserTool(s, args, signal) {
  const action = String(args.action ?? '').toLowerCase()
  const b = s.browser
  if (action === 'close') return { text: b ? (await closeBrowser(s), 'closed') : 'no browser was open' }
  if (action === 'open') {
    const target = String(args.url ?? '').trim()
    if (!target) return { text: 'error: give the page in "url" (a web address, a localhost one, or a file in the project)' }
    let url = target
    let srv
    if (!/^[a-z][a-z0-9+.-]*:/i.test(target)) srv = await serve(path.resolve(s.root)) // a file in the project
    if (srv) url = `${srv.url}/${target.replace(/^\.?\//, '').split(path.sep).join('/')}`
    try {
      if (b) {
        await b.page.goto(url)
        b.page.errors.length = 0
        if (srv) (b.srv?.close(), (b.srv = srv))
      } else {
        const { page, close, pid } = await openPage(url, { signal })
        s.browser = { page, close, srv, pid }
      }
    } catch (e) {
      srv?.close()
      return { text: `error: ${e.message}` }
    }
    touch(s)
    return { text: `Opened ${target}\n${await summary(s.browser.page)}` }
  }
  if (!b) return { text: 'error: no page is open. Use action "open" with a url first.' }
  touch(s)
  const { page } = b
  if (action === 'read') {
    const d = await page.run(PAGE_TEXT)
    const text = d.text.replace(/\n{3,}/g, '\n\n').trim()
    return { text: `${d.url}\n${d.title ? `Title: ${d.title}\n` : ''}\n${text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (${text.length - MAX_TEXT} more characters)` : text || '(no text on the page)'}` }
  }
  if (action === 'screenshot') {
    const r = await page.send('Page.captureScreenshot', { format: 'png' })
    return { text: 'Screenshot taken.', png: Buffer.from(r.data, 'base64') }
  }
  if (action === 'console') {
    const list = [...page.errors]
    return { text: list.length ? `${list.length} problem(s) on the page since it opened:\n${list.map((e) => `- ${e}`).join('\n')}` : 'No console errors, page errors or failed requests.' }
  }
  if (action === 'wait') {
    const end = Date.now() + Math.min(Number(args.seconds ?? 10), 30) * 1000
    if (!args.text && !args.selector) return await wait(Math.min(Number(args.seconds ?? 1), 30) * 1000), { text: 'waited' }
    for (; Date.now() < end; await wait(200)) {
      if (signal?.aborted) throw signal.reason
      const got = await page.run(`(() => ${args.selector ? `Boolean(document.querySelector(${JSON.stringify(String(args.selector))}))` : `(document.body?.innerText || '').toLowerCase().includes(${JSON.stringify(String(args.text).toLowerCase())})`})()`)
      if (got) return { text: `Found ${args.selector ? `"${args.selector}"` : `"${args.text}"`}.` }
    }
    return { text: `error: ${args.selector ? `"${args.selector}"` : `"${args.text}"`} didn't appear within the wait.\n${await summary(page)}` }
  }
  if (action === 'click' || action === 'type') {
    const find = action === 'click' || args.selector // type: into this field, else into the one that has the focus
    if (action === 'click' && !args.text && !args.selector) return { text: 'error: say what to click: its text in "text", or a "selector"' }
    const at = find ? await page.run(FIND(action === 'click' ? args.text : '', args.selector)) : null
    if (find) {
      if (!at) return { text: `error: nothing on the page matches ${args.selector ? `"${args.selector}"` : `the text "${args.text}"`}.\n${await summary(page)}` }
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 })
    }
    if (action === 'type') {
      await page.run('(() => { const e = document.activeElement; if (e && e.select && /^(input|textarea)$/i.test(e.tagName)) e.select() })()') // replaces what the field had
      await page.send('Input.insertText', { text: String(args.text ?? '') })
      if (args.submit) await page.key('Enter')
    }
    await settle(page)
    return { text: `${action === 'click' ? `Clicked ${at.tag} "${at.text}".` : `Typed${args.selector ? ` into ${args.selector}` : ''}${args.submit ? ' and pressed Enter' : ''}.`}\n${await summary(page)}` }
  }
  return { text: `error: no action "${args.action}". Actions: open, click, type, read, screenshot, console, wait, close.` }
}

// after a click or a key: what it started (a page loading) has a moment to show
async function settle(page) {
  await wait(300)
  for (let i = 0; i < 40; i++) {
    const ready = await page.run('document.readyState').catch(() => 'loading') // a page that's being replaced answers nothing for a moment
    if (ready === 'complete') return
    await wait(250)
  }
}

// where the browser is now, in a few lines (the model reads the page itself with "read")
async function summary(page) {
  const d = await page.run(PAGE_TEXT).catch(() => null)
  const errs = page.errors.length
  return d ? `Now at ${d.url}${d.title ? ` ("${d.title}")` : ''}, ${d.text.length} characters of text${errs ? `; ${errs} problem(s) logged (action "console")` : ''}.` : "The page isn't answering."
}

// closed when not used for a while
function touch(s) {
  clearTimeout(s.browser.idle)
  s.browser.idle = setTimeout(() => closeBrowser(s), BROWSER_IDLE)
  s.browser.idle.unref?.()
}

export async function closeBrowser(s) {
  const b = s.browser
  if (!b) return
  s.browser = null
  clearTimeout(b.idle)
  b.srv?.close()
  await b.close().catch(() => {})
}
