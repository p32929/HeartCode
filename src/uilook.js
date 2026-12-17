// Run the app and look at it after a UI change (22). When a UI file is edited in a project with a dev server, the
// server is started right then (in the background, so it's up by the time the model is done), and before "done" the
// changed page is opened with the browser tool, its console read and a screenshot taken; a model that can see (one of
// yours, cheap and fast first) compares the screenshot with the request. Only a problem goes back to the model.
import fs from 'node:fs'
import path from 'node:path'
import { startJob, removeJob } from './background.js'
import { findChrome } from './check.js'
import { browserTool, closeBrowser } from './browser.js'
import { prompt } from './prompts.js'
import { log } from './log.js'
import { mayRunOwn } from './permissions.js'

export const UI_FILE = /\.(jsx|tsx|vue|svelte|astro|html?|css|scss|sass|less)$/i
const NODE_LOCKS = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']]

// The command that starts the project's dev server, from its package.json scripts (dev, then start, then serve), run
// with the project's own package manager (its lock file); null when there is none.
export function devCommand(root) {
  let pkg
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  } catch {
    return null
  }
  const script = ['dev', 'start', 'serve'].find((k) => pkg.scripts?.[k])
  if (!script) return null
  const pm = NODE_LOCKS.find(([f]) => fs.existsSync(path.join(root, f)))?.[1] ?? 'npm'
  return pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`
}

const URL_IN = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)[^\s'")]*/i
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Started once a message, at the first UI edit: s.ui_server = { job, url (a promise: the address it printed, or null) }
export function startServer(s, rel) {
  if (s.isSub || !s.workflow || s.uiServer || !UI_FILE.test(rel) || s.ui.permission === 'plan' || !mayRunOwn(s.ui) || !findChrome()) return
  const command = devCommand(s.root)
  if (!command) return
  const job = startJob(s.root, command)
  job.told = true // the model isn't told it exited: it's HeartCode's
  const server = (s.uiServer = { job, command })
  server.url = (async () => {
    for (let i = 0; i < 300; i++) { // 60 s
      let text = ''
      try {
        text = fs.readFileSync(job.file, 'utf8').replace(/\x1b\[[0-9;]*m/g, '')
      } catch {}
      const m = URL_IN.exec(text)
      if (m) return m[0].replace('0.0.0.0', 'localhost').replace(/[.,;]+$/, '')
      if (job.exited) return null
      await wait(200)
    }
    return null
  })()
  log('ui', `dev server started for the look: ${command}`)
}

export function stopServer(s) {
  const server = s.uiServer
  if (!server) return
  s.uiServer = null
  removeJob(server.job)
}

// The look: open the page, read the console, screenshot, ask a model that can see. Returns the problems (text) or ''.
// pick: who looks (askLook(model-or-self, content) → the reply's text); the caller chooses the model.
export async function look(s, task, signal, ask) {
  const server = s.uiServer
  if (!server) return ''
  const url = await server.url
  if (!url) {
    log('ui', `the dev server (${server.command}) gave no address`)
    return ''
  }
  const route = /\s(\/[\w\-/]+)(?=[\s.,;:]|$)/.exec(` ${task} `)?.[1] ?? ''
  try {
    s.ui.spinner('opening the app in a browser to look at it')
    const opened = await browserTool(s, { action: 'open', url: url.replace(/\/+$/, '') + route }, signal)
    if (/^error/.test(opened.text)) return log('ui', `couldn't open ${url}: ${opened.text}`), ''
    await wait(500) // its first render
    const consoleText = (await browserTool(s, { action: 'console' }, signal)).text
    const shot = await browserTool(s, { action: 'screenshot' }, signal)
    const file = shot.png && path.join(s.root, '.heartcode', 'page-shots', 'ui-look.png')
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(path.join(path.dirname(file), '.gitignore'), '*\n') // HeartCode's, not the project's
      fs.writeFileSync(file, shot.png)
    }
    const errors = /^No console errors/.test(consoleText) ? '' : consoleText
    s.ran?.push({ command: `HeartCode ran ${server.command} and looked at ${url}`, result: errors ? 'console problems' : 'no console problems' })
    const verdict = file ? await ask(file, errors) : null
    log('ui', `looked at ${url}: ${errors ? 'console problems; ' : ''}${verdict ?? 'nobody could look at the screenshot'}`)
    const wrong = verdict && !/^\W*yes\b/i.test(verdict) ? verdict.replace(/^\W*no\b[\s.:—-]*/i, '').trim() : ''
    if (!errors && !wrong) return ''
    return prompt('agent/ui-look', { url: url.replace(/\/+$/, '') + route, console: errors, wrong, shot: file ? path.relative(s.root, file) : '' })
  } finally {
    s.ui.stopSpin()
    await closeBrowser(s)
  }
}
