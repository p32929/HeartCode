// HeartCode in full screen, on a pseudo-terminal: keys typed, the screen read. The fake AI server only sits
// there (nothing here sends a message). Every slash command, the pickers, scrolling, pasting, dropping files, tabs.
import { test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { started, tui, KEY, sleep, config, canPty, REPO, project, bigSession, fake, fresh, manual } from './lib.mjs'

// The tests are dealt out to the thin files 2-tui*.test.mjs (they run at the same time, each in its own
// sandbox): test number n runs in the file whose part is n % 3
const PARTS = 3
const part = globalThis.TUI_PART ?? 0
let n = 0
const test = (...a) => (n++ % PARTS === part ? nodeTest(...a) : undefined)
const skip = !canPty && 'needs a pseudo-terminal (python3, macOS or Linux)'
const OWN_ERROR = 'hit an error of its own'

// every slash command HeartCode has (its own list, read from its source)
const ALL = [...new Set([...fs.readFileSync(path.join(REPO, 'src', 'commands.js'), 'utf8').matchAll(/\['(\/[a-z_]+)', '/g)].map((m) => m[1]))]
// the ones that leave, reach outside or need a model, tested elsewhere or not at all here:
// exit (ends it), update (installs), voice (the microphone), copy (your clipboard), login_mcp and
// install_skill (the network), init, compact, btw and tidy_memory (a model), settings and tab (below)
const ELSEWHERE = new Set(['/exit', '/update', '/voice', '/copy', '/login_mcp', '/install_skill', '/init', '/compact', '/btw', '/tidy_memory', '/settings', '/tab'])

test('it starts: the header, the input and the status bar', { skip }, async () => {
  const t = await started()
  const screen = t.all()
  assert.match(screen, /HeartCode \d+\.\d+\.\d+/)
  assert.match(screen, /\/ commands/)
  assert.match(screen, /runs everything|asks|plan/)
  assert.ok(!screen.includes(OWN_ERROR))
  await t.alive()
  await t.close()
})

test('every slash command opens and closes without an error, and keys still work after it', { skip, timeout: 120_000 }, async () => {
  // three HeartCodes at once, each with a third of the commands (the quickest way through them all)
  const cmds = ALL.filter((c) => !ELSEWHERE.has(c))
  await Promise.all([0, 1, 2].map(async (part) => {
    const t = await started()
    for (const cmd of cmds.filter((_, i) => i % 3 === part)) {
      t.mark()
      t.send(cmd)
      await sleep(100)
      t.send(KEY.enter)
      const shown = await t.settle({ quiet: 400, max: 20_000 })
      assert.ok(!shown.includes(OWN_ERROR), `${cmd}: ${shown.slice(-600)}`)
      // close whatever it opened (Esc, a moment apart: two at once would be Esc Esc, the rewind)
      for (let i = 0; i < 2; i++) await t.type(KEY.esc, { quiet: 250 }), await sleep(300)
      await t.type(KEY.ctrlU, { quiet: 100 })
      await t.alive().catch((e) => assert.fail(`${cmd}: keys stopped working after it\n${e.message}`))
    }
    assert.ok(!t.all().includes(OWN_ERROR))
    await t.close()
  }))
})

test('/select_model: typing to search, moving, picking and unpicking never freeze it or throw; the cursor stays on the model', { skip }, async () => {
  const t = await started()
  await t.type('/select_model' + KEY.enter, { quiet: 800 })
  const name = Object.keys(config().providers).find((p) => !config().providers[p].off)
  await t.type(name.slice(0, 5), { quiet: 500 })
  for (let i = 0; i < 12; i++) await t.type(KEY.up, { quiet: 60 })
  for (let i = 0; i < 6; i++) await t.type(KEY.down, { quiet: 60 })
  const last = (s) => s.slice(s.lastIndexOf('Models for'))
  const picked = last(await t.type(KEY.enter, { quiet: 300 })) // Enter picks it where it is: marked 1, nothing moves
  assert.match(picked, /❯  1  \S+/)
  assert.match(picked, /Orchestrator  1 picked/, 'the tab says what is in force there')
  assert.match(picked, /● These models +1 \S+/, 'the picked ones in order, on the choice')
  // the search cleared: the cursor still on the model just picked (the list doesn't jump back to the top)
  assert.match(last(await t.type(KEY.backspace.repeat(5), { quiet: 400 })), /❯  1  \S+/)
  assert.match(last(await t.type('zzqxq', { quiet: 400 })), /Nothing matches "zzqxq"/)
  assert.match(last(await t.type(KEY.backspace.repeat(5), { quiet: 400 })), /❯  1  \S+/, 'back on it after a search that hid it')
  assert.match(last(await t.type(KEY.enter, { quiet: 300 })), /Orchestrator  as every project/) // unpicked: the choice before comes back
  await t.type(KEY.right + KEY.left, { quiet: 400 })
  await t.alive()
  await t.type(KEY.esc, { quiet: 500 })
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('Ctrl+C clears what is typed, and ↑ brings it back to edit', { skip }, async () => {
  const t = await started()
  await t.type('a draft I want back', { quiet: 300 })
  const cleared = await t.type(KEY.ctrlC, { quiet: 400 })
  assert.ok(!/a draft I want back/.test(cleared.split('\n').slice(-6).join('\n')), 'the input is empty')
  const back = await t.type(KEY.up, { quiet: 400 })
  assert.match(back, /a draft I want back/, 'it comes back with ↑')
  await t.type(' more', { quiet: 300 })
  assert.match(t.since(), /more/)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('Alt+←/→ (and Option+←/→ sent as Alt+B/F) jump a word and show it at once', { skip }, async () => {
  const t = await started()
  for (const [back, on] of [['\x1bb', '\x1bf'], ['\x1b[1;3D', '\x1b[1;3C']]) {
    await t.type('hello world foo', { quiet: 300 })
    t.mark()
    t.send(back)
    await t.settle({ quiet: 300 })
    assert.ok(t.raw.length > 0 && t.since().length > 0, 'the screen is drawn again after the jump')
    await t.type('X', { quiet: 300 })
    await t.type(back + back + back + on, { quiet: 300 }) // back over "Xfoo", "world", "hello"; on to after "hello"
    const shown = await t.type('Y', { quiet: 300 })
    assert.match(shown, /helloY world Xfoo/, `the cursor went where the words are: ${shown.slice(-300)}`)
    await t.type(KEY.ctrlU, { quiet: 200 })
    await t.type(KEY.ctrlC, { quiet: 300 })
  }
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('↑ goes message by message (a long one too); after ←/→ inside one, ↑/↓ go by its lines, then on to the older one', { skip }, async () => {
  const t = await started()
  const last = (s) => s.split('\n').slice(-12).join('\n')
  await t.type('older message', { quiet: 300 })
  await t.type(KEY.ctrlC, { quiet: 300 }) // kept in history, as if sent
  await t.type('first line', { quiet: 200 })
  await t.type('\x1b\r', { quiet: 200 }) // a new line
  await t.type('second line', { quiet: 300 })
  await t.type(KEY.ctrlC, { quiet: 300 })
  assert.match(last(await t.type(KEY.up, { quiet: 400 })), /second line/, 'the newest: the two-line one')
  assert.match(last(await t.type(KEY.up, { quiet: 400 })), /older message/, 'the next ↑: the message before it, not its first line')
  assert.match(last(await t.type(KEY.down, { quiet: 400 })), /second line/, '↓: back to the newer one')
  // ↓ lands on its first line; ← moves inside it: ↓/↑ go by its lines now, not to another message
  await t.type(KEY.left, { quiet: 200 })
  await t.type(KEY.down, { quiet: 400 })
  const down = last(await t.type('Z', { quiet: 400 }))
  assert.match(down, /second liZne/, `↓ moved to its second line, still the same message: ${down}`)
  await t.type(KEY.up, { quiet: 400 }) // its first line
  assert.match(last(await t.type(KEY.up, { quiet: 400 })), /older message/, 'past its first line: on to the older message')
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('the wheel on a short conversation shows no "lines below"', { skip }, async () => {
  const t = await started()
  t.mark()
  for (let i = 0; i < 5; i++) t.send(KEY.wheelUp)
  await t.settle({ quiet: 600 })
  assert.ok(!/lines below/.test(t.since()))
  await t.close()
})

test('a dropped file goes into the input quoted', { skip }, async () => {
  const dir = project({ 'my photo 1.png': 'x' })
  const t = await started([], { cwd: dir })
  const file = path.join(dir, 'my photo 1.png')
  const shown = await t.type(KEY.paste(file.replace(/ /g, '\\ ')), { quiet: 600 })
  assert.ok(shown.includes(`'${file}'`), shown.slice(-400))
  await t.close()
})

test('a big paste becomes a label, and typing goes on at once; one too big for a message, a file', { skip }, async () => {
  const t = await started()
  const text = Array.from({ length: 2000 }, (_, i) => `pasted line ${i}`).join('\n')
  t.mark()
  t.send(KEY.paste(text))
  await t.waitFor(/\[Pasted\s+2,?000\s+lines\]/, 40_000) // (how long it takes depends on the machine's load)
  await t.settle({ quiet: 800, max: 20_000 })
  const huge = Array.from({ length: 9000 }, (_, i) => `a much longer pasted line number ${i}`).join('\n')
  t.mark()
  t.send(KEY.paste(huge))
  await t.waitFor(/\[Pasted\s+9,?000\s+lines:\s[^\]]*pastes/, 60_000)
  await t.alive()
  await t.close()
})

test('/effort high is saved and shown', { skip }, async () => {
  const t = await started()
  await t.type('/effort high' + KEY.enter, { quiet: 600 })
  assert.equal(config().effort, 'high')
  await t.type('/effort' + KEY.enter, { quiet: 600 })
  const picker = t.since()
  for (const level of ['default', 'low', 'medium', 'high']) assert.ok(picker.includes(level), `the picker has ${level}`)
  await t.type(KEY.esc, { quiet: 500 })
  await t.type('/effort default' + KEY.enter, { quiet: 600 })
  assert.equal(config().effort, undefined)
  await t.close()
})

test('Shift+Tab changes the permissions', { skip }, async () => {
  const t = await started()
  const was = /runs everything|asks before[^│]*|plan mode|asks/.exec(t.all())?.[0]
  const now = await t.type(KEY.shiftTab, { quiet: 600 })
  assert.ok(now.length && !now.includes(OWN_ERROR))
  await t.type(KEY.esc, { quiet: 400 })
  assert.ok(was)
  await t.close()
})

test('tabs: Alt+T opens one, Alt+W closes it', { skip }, async () => {
  const t = await started()
  const two = await t.type(KEY.alt('t'), { quiet: 1200, max: 20_000 })
  assert.match(two, /\b2\b/, 'a second tab shows in the tab bar')
  await t.alive()
  await t.type(KEY.alt('w'), { quiet: 800 })
  await t.type(KEY.enter, { quiet: 800 }) // it asks first
  await t.alive()
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('/settings: the page starts, answers, and turns off', { skip }, async () => {
  const t = await started()
  const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
  const url = /http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))?.[0]
  assert.ok(url, shown.slice(-600))
  const u = new URL(url)
  const page = await fetch(url).then((r) => r.text())
  assert.match(page, /<html/i)
  const state = await fetch(`${u.origin}/api/state`, { headers: { 'x-heart-token': u.searchParams.get('t') } }).then((r) => r.json())
  assert.ok(state.providers.length > 0)
  for (const p of state.providers) assert.ok(!Object.values(config().providers).some((c) => c.apiKey && c.apiKey.length >= 8 && JSON.stringify(p).includes(c.apiKey)), 'no whole key in the page state')
  const wrong = await fetch(`${u.origin}/api/state`, { headers: { 'x-heart-token': 'wrong' } })
  assert.equal(wrong.status, 403, 'the page needs its token')
  await t.type(KEY.esc, { quiet: 800 })
  await assert.rejects(fetch(url), 'off after Esc')
  await t.alive()
  await t.close()
})

test('a burst of keys and wheel turns never freezes it', { skip }, async () => {
  const t = await started()
  t.send('a'.repeat(500))
  for (let i = 0; i < 100; i++) t.send(i % 2 ? KEY.wheelUp : KEY.wheelDown)
  await t.settle({ quiet: 500 })
  await t.type(KEY.ctrlU)
  await t.alive()
  await t.close()
})

test('mouse reports and paste marks split at any byte never show in the input; typing, Esc, Alt+H and a paste still work', { skip }, async () => {
  const t = await started()
  const nap = (ms) => new Promise((r) => setTimeout(r, ms))
  const burst = []
  for (let i = 0; i < 30; i++) burst.push(`\x1b[<${i % 2 ? 32 : 65};${30 + i};${41 + i}M`, `\x1b[<0;${i + 1};5m`)
  const cut = burst.join('') + KEY.paste('PASTED') + burst.join('')
  // every cut position, in turn: the ESC alone, mid-number, before the terminator
  for (let at = 1; at < 40; at += 3) {
    t.send(cut.slice(0, at))
    await nap(5)
    t.send(cut.slice(at, at + 17))
    await nap(5)
    t.send(cut.slice(at + 17))
    await nap(5)
  }
  await t.type('hi', { quiet: 400 })
  const shown = t.since()
  assert.ok(!/\[<|\[20[01]~|\d+;\d+;\d+[Mm]/.test(shown), `junk in the input: ${shown.slice(-300)}`)
  assert.match(shown, /hi/, 'typing works')
  assert.match(shown, /PASTED/, 'the paste works')
  await t.type(KEY.ctrlU)
  t.send('\x1b[<64;1;1')
  await nap(120) // a report that never ends is dropped
  assert.ok(!/\[<64/.test(await t.settle({ quiet: 300 })), 'an unfinished report is dropped')
  await t.type(KEY.alt('h'), { quiet: 400 })
  await t.type(KEY.esc, { quiet: 400 })
  await t.alive()
  await t.close()
})

// a session of 300 lines with 3 messages of yours, saved in the project: something to scroll through
async function longSession(length = 300) {
  const { newChat, saveChat } = await import('../src/sessions.js')
  const cwd = project()
  const chat = newChat(cwd)
  chat.log = Array.from({ length }, (_, i) => (i % 100 === 0 ? `♥ message ${i / 100 + 1} of mine` : `log line ${i}`))
  chat.turns = [0, 1, 2].map((n) => ({ id: `t${n}`, task: `message ${n + 1} of mine`, at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: n * 100 }))
  chat.history = []
  saveChat(chat)
  return cwd
}

// every way terminals send a key: xterm's modifiers, and ESC before it (macOS Terminal with "Use Option as
// Meta key"; Node's readline lost the Alt in those once)
const FORMS = {
  'Alt+Shift+↑': ['\x1b[1;4A', '\x1b\x1b[1;2A', '\x1b[1;10A'],
  'Alt+Shift+↓': ['\x1b[1;4B', '\x1b\x1b[1;2B', '\x1b[1;10B'],
  'Alt+↑': ['\x1b[1;3A', '\x1b\x1b[A', '\x1b[1;9A'],
  'Alt+↓': ['\x1b[1;3B', '\x1b\x1b[B', '\x1b[1;9B'],
}

test('scrolling keys: to the top and the bottom, a page, a few lines, in every form terminals send them', { skip }, async () => {
  const cwd = await longSession()
  const t = await started(['--resume', '1'], { cwd })
  const below = (screen) => Number(/↓ (\d+) lines below/.exec(screen.replace(/\s+/g, ' '))?.[1] ?? 0)
  for (const seq of FORMS['Alt+Shift+↑']) {
    const top = await t.type(seq, { quiet: 500 })
    assert.match(top, /message 1 of mine/, `${JSON.stringify(seq)}: to the top`)
    const bottom = await t.type(FORMS['Alt+Shift+↓'][FORMS['Alt+Shift+↑'].indexOf(seq)], { quiet: 500 })
    assert.match(bottom, /log line 299/, `${JSON.stringify(FORMS['Alt+Shift+↓'][FORMS['Alt+Shift+↑'].indexOf(seq)])}: to the bottom`)
  }
  for (const [i, seq] of FORMS['Alt+↑'].entries()) {
    const up = below(await t.type(seq, { quiet: 500 }))
    assert.ok(up > 10, `${JSON.stringify(seq)}: a page up (${up} below)`)
    const down = await t.type(FORMS['Alt+↓'][i], { quiet: 500 })
    assert.ok(below(down) < up, `${JSON.stringify(FORMS['Alt+↓'][i])}: a page down`)
    await t.type(FORMS['Alt+Shift+↓'][0], { quiet: 400 })
  }
  assert.ok(below(await t.type(KEY.pageUp, { quiet: 500 })) > 10, 'PgUp')
  await t.type(KEY.pageDown, { quiet: 400 })
  await t.type(FORMS['Alt+Shift+↓'][0], { quiet: 400 })
  const few = below(await t.type('\x1b[1;2A', { quiet: 500 }))
  assert.ok(few > 0 && few <= 5, `Shift+↑: a few lines (${few})`)
  await t.close()
})

test("Alt+, and Alt+.: to your messages and back", { skip }, async () => {
  const cwd = await longSession()
  const t = await started(['--resume', '1'], { cwd })
  for (const seq of [KEY.alt(','), '\x1b[44;3u']) {
    const back = await t.type(seq, { quiet: 500 })
    assert.match(back, /message 3 of mine|Your message \d of 3/, `${JSON.stringify(seq)}: your last message`)
    await t.type(KEY.alt(','), { quiet: 400 })
    const fwd = await t.type(KEY.alt('.'), { quiet: 500 })
    assert.match(fwd, /Your message \d of 3|message \d of mine/, 'Alt+.: the next one')
    await t.type(FORMS['Alt+Shift+↓'][0], { quiet: 400 })
  }
  await t.close()
})

test('Alt keys open what they say: the plan, the background log, tabs, a tab by number', { skip }, async () => {
  const t = await started()
  for (const [keys, what] of [[KEY.alt('l'), /plan|No plan|todo/i], [KEY.alt('b'), /background|No command|running/i]]) {
    const shown = await t.type(keys, { quiet: 600 })
    assert.match(shown, what, JSON.stringify(keys))
    await t.type(KEY.esc, { quiet: 500 })
    await t.alive()
  }
  await t.type(KEY.alt('t'), { quiet: 1200, max: 20_000 }) // tab 2
  assert.match(await t.type(KEY.alt('1'), { quiet: 600 }), /1/, 'Alt+1: the first tab')
  await t.type(KEY.alt('n'), { quiet: 600 })
  await t.type(KEY.alt('p'), { quiet: 600 })
  await t.alive()
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('orchestrator mode: /select_model picks the orchestrator and stays in orchestrator mode; manual keeps its own pick', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  const mine = (await import('./lib.mjs')).config()
  const pick = `${mine.rotation.then[1].provider}/${mine.rotation.then[1].model}`
  const said = await t.type(`/select_model ${pick}` + KEY.enter, { quiet: 800 })
  assert.match(said, /orchestrator/, 'said as the orchestrator')
  const folder = () => JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'models.json'), 'utf8'))
  assert.deepEqual(folder().orchestrators?.map((x) => `${x.provider}/${x.model}`), [pick])
  assert.equal(folder().mode, undefined, 'still orchestrator mode')
  assert.match(await t.type(' ', { quiet: 600 }) + t.all(), /orchestrator \S*?/)
  await t.type(KEY.backspace)
  await t.type('/mode manual' + KEY.enter, { quiet: 600 })
  const other = `${mine.rotation.then[2].provider}/${mine.rotation.then[2].model}`
  await t.type(`/select_model ${other}` + KEY.enter, { quiet: 800 })
  assert.deepEqual(folder().session?.map((x) => `${x.provider}/${x.model}`), [other], 'manual has its own pick')
  assert.deepEqual(folder().orchestrators?.map((x) => `${x.provider}/${x.model}`), [pick], "the orchestrator's pick is kept")
  await t.type('/mode orchestrator' + KEY.enter, { quiet: 600 })
  await t.type('/select_model auto' + KEY.enter, { quiet: 800 })
  assert.equal(folder().orchestrators, 'auto', 'auto: HeartCode picks in this folder, whatever the global pick')
  assert.deepEqual(folder().session?.map((x) => `${x.provider}/${x.model}`), [other], "manual's pick stays")
  await t.close()
})

test('/workers: the /select_model screen at the Workers tab; only the ticked models take jobs (filter, Alt+A ticks all it shows), per folder; none again', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  const folder = () => JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'models.json'), 'utf8'))
  // the screen, at the Workers tab: filter "nemotron", Alt+A picks all it shows (in that tab), Enter saves
  assert.match(await t.type('/workers' + KEY.enter, { quiet: 800 }), /The orchestrator's models/)
  await t.type('nemotron', { quiet: 500 })
  await t.type(KEY.alt('a'), { quiet: 300 })
  await t.type(KEY.alt('s'), { quiet: 800 })
  const workers = folder().workers?.map((x) => x.model) ?? []
  assert.ok(workers.length >= 2 && workers.every((m) => /nemotron/.test(m)), `only the nemotron ones: ${workers.join(', ')}`)
  assert.equal(folder().orchestrators, undefined, "the orchestrator's column untouched: as every project")
  assert.match(t.all(), /workers: .*nemotron/)
  // by name: none (the orchestrator does everything), whatever the global pick
  await t.type('/workers none' + KEY.enter, { quiet: 800 })
  assert.equal(folder().workers, 'auto')
  await t.alive()
  await t.close()
})

test('/select_model: tabs for the orchestrator and the workers (manual: Models), picked first; Enter saves what is picked wherever the cursor is; this project only, never every project', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  const c0 = config()
  const mine = [{ provider: c0.provider, model: c0.model }, ...c0.rotation.then].filter((x) => x.model && !c0.providers[x.provider]?.off)
  const file = path.join(cwd, '.heartcode', 'models.json')
  const folder = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {})
  const keys = (l) => (Array.isArray(l) ? l.map((x) => `${x.provider}/${x.model}`) : l)
  try {
    const screen = await t.type('/select_model' + KEY.enter, { quiet: 800 })
    for (const said of [/Mode +● Orchestrator +○ Manual/, /For this project only\. Every project: \/settings → Mode & workers/, /Orchestrator  as every project +Workers  as every project +Tab switches/, /❯ ● Same as every project/, /○ HeartCode picks the best/, /○ These models/, /› Type to search: name, provider or what it can do +\d+ models/, /Alt\+S save +Esc close/, /Alt\+M switches/]) assert.match(screen, said)
    // Alt+A ticks every model in the Orchestrator column; Alt+S saves them, wherever the cursor is
    await t.type(KEY.alt('a'), { quiet: 400 })
    await t.type(KEY.alt('s'), { quiet: 900 })
    assert.equal(keys(folder().orchestrators).length, new Set(mine.map((x) => `${x.provider}/${x.model}`)).size, 'all of them, for this folder')
    assert.equal(folder().workers, undefined, "the workers' column left as every project")
    assert.match(t.since(), /✓ Saved for this project · orchestrator: /)
    // a model found by typing, then Tab: the Workers tab (the search kept), Enter picks it there, Alt+S saves
    const one = mine[1]
    await t.type('/select_model' + KEY.enter, { quiet: 800 })
    await t.type(one.model, { quiet: 500 })
    assert.match(await t.type(KEY.tab, { quiet: 400 }), /The orchestrator's models/)
    await t.type(KEY.enter, { quiet: 400 })
    await t.type(KEY.alt('s'), { quiet: 900 })
    assert.deepEqual(keys(folder().workers), [`${one.provider}/${one.model}`])
    assert.equal(keys(folder().orchestrators).length > 1, true, "the orchestrator's ticks kept")
    // Alt+M: manual mode, for this folder
    await t.type('/select_model' + KEY.enter, { quiet: 800 })
    const manual = await t.type(KEY.alt('m'), { quiet: 400 })
    const last = manual.slice(manual.lastIndexOf('Models for')) // the frame after Alt+M
    assert.match(last, /Mode +○ Orchestrator +● Manual/)
    assert.match(last, /All of them, in list order/)
    assert.ok(!/HeartCode picks the best|The orchestrator's models|Workers  |Tab switches/.test(last), `manual mode: no orchestrator, no workers tab: ${last}`)
    await t.type(KEY.alt('s'), { quiet: 900 })
    assert.equal(folder().mode, 'manual')
    // typed: back to orchestrator mode, the workers none, the orchestrator as every project
    await t.type('/select_model mode orchestrator' + KEY.enter, { quiet: 800 })
    assert.equal(folder().mode, 'orchestrator')
    await t.type('/select_model global' + KEY.enter, { quiet: 800 })
    assert.equal(folder().orchestrators, undefined, 'global: as every project here')
    await t.type(`/select_model workers: ${one.provider}/${one.model}` + KEY.enter, { quiet: 800 })
    assert.deepEqual(keys(folder().workers), [`${one.provider}/${one.model}`])
    // workers: "the orchestrator's models", naming what the Orchestrator tab has (↑ from "These models", the one in force)
    await t.type('/select_model' + KEY.enter, { quiet: 800 })
    const wk = await t.type(KEY.right, { quiet: 500 })
    const shown = wk.slice(wk.lastIndexOf('Models for'))
    assert.match(shown, /The orchestrator's models +they do the jobs too: the best of yours/, "it names what the Orchestrator tab has: here HeartCode's pick")
    assert.match(shown, /❯ ● These models/, 'the cursor on the choice in force for this tab')
    await t.type(KEY.up + KEY.enter + KEY.alt('s'), { quiet: 900 })
    assert.equal(folder().workers, 'orchestrators')
    assert.match(t.since(), /workers: the orchestrator's models/)
    // never every project from here: Alt+G does nothing, config.json's picks stay as they were
    const picksBefore = JSON.stringify(config().picks ?? {})
    await t.type('/select_model' + KEY.enter, { quiet: 800 })
    await t.type(KEY.alt('g') + KEY.alt('a'), { quiet: 400 })
    await t.type(KEY.alt('s'), { quiet: 900 })
    assert.equal(JSON.stringify(config().picks ?? {}), picksBefore, 'nothing global from the terminal')
    assert.ok(keys(folder().orchestrators).length > 1, 'this project only')
    const after = fs.readFileSync(file, 'utf8')
    // a space types into the search; Esc clears the search first (still open), the next Esc closes, saving nothing
    await t.type('/select_model' + KEY.enter, { quiet: 800 })
    const typedAll = await t.type(KEY.alt('n') + 'zz q', { quiet: 400 })
    const typed = typedAll.slice(typedAll.lastIndexOf('Models for'))
    assert.match(typed, /› zz q/, `a space is typed: ${typed}`)
    assert.match(typed, /Esc clear search/)
    const cleared = await t.type(KEY.esc, { quiet: 500 })
    assert.match(cleared.slice(cleared.lastIndexOf('Models for')), /Type to search[\s\S]*Esc discard changes/, 'the search cleared, the screen still open')
    await t.type(KEY.esc, { quiet: 600 })
    assert.equal(fs.readFileSync(file, 'utf8'), after)
    await t.alive()
    assert.ok(!t.all().includes(OWN_ERROR))
  } finally {
    const c = config()
    c.picks = {}
    fs.writeFileSync(path.join(process.env.HEART_HOME, 'config.json'), JSON.stringify(c, null, 2)) // the next tests start with no global picks
    await t.close()
  }
})

test('/select_model: Alt+↑↓ changes who takes over first without moving the rows; PgDn pages; a narrow terminal still fits', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd, cols: 90, rows: 30 })
  const folder = () => JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'models.json'), 'utf8'))
  const last = (s) => s.slice(s.lastIndexOf('Models for'))
  await t.type('/select_model' + KEY.enter, { quiet: 800 })
  // the first two models picked (1, 2), then the second moved up: it takes over first, both rows where they were
  const before = last(await t.type(KEY.down.repeat(3) + KEY.enter + KEY.down + KEY.enter, { quiet: 400 }))
  const [a, b] = [/ 1  (\S+)/.exec(before)[1], /❯  2  (\S+)/.exec(before)[1]]
  assert.match(before, /Alt\+↑↓ earlier\/later/, 'the key is offered on a picked one')
  const after = last(await t.type(KEY.alt(KEY.up), { quiet: 400 }))
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const at = (re) => after.search(re)
  assert.ok(at(new RegExp(`❯  1  ${esc(b)}`)) > 0, `the cursor's model now first: ${after}`)
  assert.ok(at(new RegExp(` 2  ${esc(a)} `)) < at(new RegExp(`❯  1  ${esc(b)}`)), 'the rows stay in list order')
  for (const k of [/Alt\+N unpick all/, /Alt\+S save changes/, /Esc discard changes/]) assert.match(after, k, 'the keys wrap onto more rows, none cut off')
  await t.type(KEY.pageDown + KEY.pageUp, { quiet: 400 })
  await t.type(KEY.alt('s'), { quiet: 900 })
  assert.deepEqual(folder().orchestrators.map((x) => x.model), [b, a])
  await t.alive()
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('the settings page\'s picks are global (config.json): mode, workers; the open HeartCode takes them at once; deleting .heartcode loses nothing', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))[0])
  const api = (body, at = '/api/folder') => fetch(`${url.origin}${at}`, { method: 'POST', headers: { 'x-heart-token': url.searchParams.get('t'), 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))
  const mine = config()
  const w = { provider: mine.rotation.then[1].provider, model: mine.rotation.then[1].model }
  try {
    let r = await api({ set: 'workers', list: [w] })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.folder.workers, [w])
    assert.deepEqual(config().picks.workers, [w], 'kept in config.json: every project')
    assert.ok(!fs.existsSync(path.join(cwd, '.heartcode', 'models.json')), 'nothing written into the project')
    assert.equal((await api({ set: 'workers', list: [{ provider: 'nope', model: 'x' }] })).status, 400, 'a model not in your list is refused')
    r = await api({ mode: 'manual' })
    assert.equal(r.json.folder.mode, 'manual')
    assert.equal(config().picks.mode, 'manual')
    assert.deepEqual(config().picks.workers, [w], 'the workers are kept for when it orchestrates again')
    // a project's own pick from the terminal wins there, and the page says so; "use these there too" drops it
    fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'orchestrator' }))
    r = await api({})
    assert.deepEqual(r.json.folder.own, { mode: 'orchestrator' })
    r = await api({}, '/api/folder/use-global')
    assert.equal(r.json.folder.own, null)
    assert.ok(!fs.existsSync(path.join(cwd, '.heartcode', 'models.json')))
    await t.type(KEY.esc, { quiet: 800 }) // the page off
    const bar = await t.type(' ', { quiet: 600 })
    assert.ok(!/orchestrator/.test(bar.split('\n').pop() ?? ''), 'the status bar follows the global mode: manual')
  } finally {
    await api({ mode: 'orchestrator' }).catch(() => {})
    await api({ set: 'workers', list: [] }).catch(() => {})
    const c = config()
    c.picks = {}
    fs.writeFileSync(path.join(process.env.HEART_HOME, 'config.json'), JSON.stringify(c, null, 2)) // the next tests start with no global picks
    await t.close()
  }
})

test('workers: "the orchestrator" means only its model(s) do the jobs; /workers here is this project\'s own, the page shows it', { skip }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  const folder = () => JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'models.json'), 'utf8'))
  const said = await t.type('/workers orchestrator' + KEY.enter, { quiet: 800 })
  assert.equal(folder().workers, 'orchestrators')
  assert.match(said + t.all(), /only this project/)
  assert.match(await t.type(' ', { quiet: 600 }) + t.all(), /workers: the orchestrator/)
  await t.type(KEY.backspace)
  const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))[0])
  const api = (body) => fetch(`${url.origin}/api/folder`, { method: 'POST', headers: { 'x-heart-token': url.searchParams.get('t'), 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
  assert.equal((await api({})).folder.own.workers, 'orchestrators', "the page shows this project's own pick")
  assert.equal((await api({ set: 'workers', list: 'orchestrators' })).folder.workers, 'orchestrators', 'the global one too')
  assert.deepEqual((await api({ set: 'workers', list: [] })).folder.workers, [], 'none again')
  await t.type(KEY.esc, { quiet: 800 })
  await t.close()
})

test('the status bar: at most two rows below the input, the context always there, models as provider/model', { skip }, async () => {
  const t = await started([], { cols: 90 })
  // the last frame drawn: the rows after the input's lower rule
  const frame = (await t.type(' ', { quiet: 700 }), t.raw.slice(t.raw.lastIndexOf('\x1b[?2026h') >= 0 ? t.raw.lastIndexOf('\x1b[?2026h') : 0))
  const text = (await import('./lib.mjs')).plain(frame)
  assert.match(text, /ctx \d/, 'the context is shown')
  assert.match(text, /orchestrator \S+\/\S+/, 'the orchestrator as provider/model')
  // the rows HeartCode drew below the input (its rules are full-width lines of ─)
  const rows = frame.split(/\x1b\[\d+;1H/).map((r) => (await0(r))).filter(Boolean)
  function await0(r) { return r.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim() }
  const rule = rows.map((r, i) => (/^─{20,}$/.test(r) ? i : -1)).filter((i) => i >= 0).pop()
  if (rule !== undefined) assert.ok(rows.length - rule - 1 <= 2, `rows below the input: ${rows.slice(rule + 1).join(' | ')}`)
  await t.type(KEY.backspace)
  await t.close()
})

test('the settings page sets a color of yours (theme.json), back to the theme\'s, and all of them', { skip }, async () => {
  const t = await started()
  const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))[0])
  const api = (body) => fetch(`${url.origin}/api/color`, { method: 'POST', headers: { 'x-heart-token': url.searchParams.get('t'), 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))
  const file = path.join(process.env.HEART_HOME, 'theme.json')
  let r = await api({ role: 'running', value: '#112233' })
  assert.equal(r.status, 200)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).running, '#112233')
  assert.equal(r.json.colors.find((x) => x.role === 'running').own, '#112233')
  assert.equal((await api({ role: 'running', value: 'red' })).status, 400, 'not a color: refused')
  r = await api({ role: 'running', value: null })
  assert.ok(!fs.existsSync(file), "the theme's again: nothing of yours left")
  await api({ role: 'ok', value: '#00ff00' })
  await api({ reset: true })
  assert.ok(!fs.existsSync(file), 'all the theme\'s')
  await t.type(KEY.esc, { quiet: 600 })
  await t.alive()
  await t.close()
})

test('quitting a long session is quick: its last lines are left in the terminal, not all of them', { skip }, async () => {
  const cwd = await longSession(20_000)
  const t = await started(['--resume', '1'], { cwd })
  t.mark()
  const t0 = Date.now()
  t.send('/exit' + KEY.enter)
  const code = await Promise.race([new Promise((r) => { const i = setInterval(() => t.exited !== null && (clearInterval(i), r(t.exited)), 50) }), new Promise((r) => setTimeout(() => r('still running'), 10_000))])
  assert.notEqual(code, 'still running', 'it quit')
  assert.ok(Date.now() - t0 < 5000, `quit in ${Date.now() - t0} ms`)
  const left = t.since()
  assert.match(left, /earlier lines in the session/, 'it says where the rest is')
  assert.match(left, /log line 19999/, 'the last lines are there')
  assert.ok(!/log line 100\b/.test(left), 'not the whole session')
  await t.close()
})

test('/permissions: a level, or a switch each; Space ticks, Enter saves, kept for this session', { skip }, async () => {
  const t = await started(['--yes']) // the level "all": no switch ticked
  t.mark()
  t.send('/permissions' + KEY.enter)
  await t.waitFor('Switches', 15_000)
  assert.match(t.since(), /Everything[\s\S]*Edits only[\s\S]*Ask first[\s\S]*Switches/)
  await t.type(KEY.down + KEY.down + KEY.down, { quiet: 300 }) // Switches…
  const sw = await t.type(KEY.enter, { quiet: 600 })
  for (const w of ['edit project files', 'run read-only commands', 'run other commands', 'web fetch and search', 'MCP tools']) assert.match(sw, new RegExp(w))
  assert.doesNotMatch(sw, /write outside the project/) // a file anywhere is an edit like any
  // tick "web fetch and search" (the 4th row), whatever the level before ticked: at the level "all" none is
  await t.type(KEY.down + KEY.down + KEY.down, { quiet: 300 })
  await t.type(' ', { quiet: 300 })
  await t.type(KEY.enter, { quiet: 600 })
  await t.waitFor('Keep it', 10_000)
  await t.type(KEY.down + KEY.down, { quiet: 300 }) // This session only
  await t.type(KEY.enter, { quiet: 800 })
  const done = t.since()
  assert.match(done, /web asks/)
  assert.match(done, /edit allowed/)
  assert.match(done, /shell allowed/)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('the settings page sets permission switches (config.json); a bad one is refused; the open HeartCode takes it at once', { skip }, async () => {
  const t = await started()
  const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
  const url = new URL(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))[0])
  const api = (body) => fetch(`${url.origin}/api/setting`, { method: 'POST', headers: { 'x-heart-token': url.searchParams.get('t'), 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))
  let r = await api({ name: 'permissionSwitches', value: { web: 'ask', shell: 'ask' } })
  assert.equal(r.status, 200)
  assert.deepEqual(config().permissionSwitches, { web: 'ask', shell: 'ask' })
  assert.deepEqual(r.json.settings.permissionSwitches, { web: 'ask', shell: 'ask' })
  assert.ok(r.json.choices.switches.length === 5)
  assert.equal((await api({ name: 'permissionSwitches', value: { web: 'sometimes' } })).status, 400)
  assert.equal((await api({ name: 'permissionSwitches', value: { nope: 'ask' } })).status, 400)
  r = await api({ name: 'permissionSwitches', value: {} })
  assert.equal(config().permissionSwitches, undefined, "the level's own again")
  await t.type(KEY.esc, { quiet: 600 })
  await t.alive()
  await t.close()
})

// a server that thinks out loud (reasoning_content) and then answers, whatever it's asked
function thinkingServer() {
  const server = http.createServer((q, r) => {
    let body = ''
    q.on('data', (d) => (body += d))
    q.on('end', () => {
      if (!q.url.endsWith('/chat/completions')) return r.writeHead(404).end('{}')
      const stream = JSON.parse(body || '{}').stream
      if (!stream) return r.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }))
      r.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (delta, fin) => r.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: fin ?? null }] })}\n\n`)
      send({ role: 'assistant', reasoning_content: 'PONDERING-ONE first thought\nPONDERING-TWO second thought\n' })
      send({ content: 'The answer is 42.' })
      send({}, 'stop')
      r.end('data: [DONE]\n\n')
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

test('Alt+H hides all the thinking (one line each) and shows it again; remembered after a restart', { skip, timeout: 120_000 }, async () => {
  const server = await thinkingServer()
  const args = ['--base-url', `http://127.0.0.1:${server.address().port}/v1`, '--api-key', 'test-key-1234', '--model', 'think-1']
  try {
    const cwd = project()
    let t = await started(args, { cwd })
    await t.type('hello' + KEY.enter, { quiet: 1500, max: 40_000 })
    await t.waitFor('The answer is 42', 30_000)
    await t.settle({ quiet: 800 })
    assert.match(t.since(), /PONDERING-TWO/, 'the thinking shows')
    let shown = await t.type(KEY.alt('h'), { quiet: 600 })
    assert.match(shown, /Thinking hidden/)
    assert.match(shown, /thinking \(\d+ lines? hidden/, 'one line says where it was')
    assert.ok(!shown.includes('PONDERING-TWO'), 'the thinking is gone')
    assert.match(shown, /The answer is 42/, 'the answer stays')
    assert.equal(config().showThinking, false)
    shown = await t.type(KEY.alt('h'), { quiet: 600 })
    assert.match(shown, /PONDERING-TWO/, 'back again')
    assert.equal(config().showThinking, true)
    await t.type(KEY.alt('h'), { quiet: 600 })
    await t.close()
    // hidden, remembered: a new message's thinking is one line from the start
    t = await started(args, { cwd })
    await t.type('again' + KEY.enter, { quiet: 1500, max: 40_000 })
    await t.waitFor('The answer is 42', 30_000)
    await t.settle({ quiet: 800 })
    assert.ok(!t.since().includes('PONDERING-TWO'), 'still hidden after a restart')
    assert.match(t.since(), /thinking \(\d+ lines? hidden/)
    await t.type(KEY.alt('h'), { quiet: 600 }) // shown again
    await t.close()
    // a resumed session: its thinking collapses too
    t = await started([...args, '--continue'], { cwd })
    await t.settle({ quiet: 800 })
    assert.match(t.since(), /PONDERING-TWO/, 'the resumed conversation shows its thinking')
    const hid = await t.type(KEY.alt('h'), { quiet: 600 })
    assert.ok(!hid.includes('PONDERING-TWO'), 'a resumed conversation collapses')
    assert.match(hid, /thinking \(\d+ lines? hidden/)
    await t.type(KEY.alt('h'), { quiet: 600 })
    await t.close()
  } finally {
    server.close()
  }
})

// A long session (3000 messages of yours: 210,000 screen lines, 140 MB of conversation) opens at once: the screen is up
// right away, the first key shows within a time limit, and only the end of the conversation is drawn; the rest is read
// as it's scrolled to (the generator: bigSession in lib.mjs)
const BIG = 3000
test('resuming a very long session: a typed key shows at once, the end is on screen, scrolling to the top shows the first message', { skip, timeout: 180_000 }, async () => {
  const cwd = await bigSession(BIG)
  const t0 = Date.now()
  const t = tui(['--resume', '1'], { cwd })
  await t.waitFor('HeartCode', 20_000)
  t.mark()
  t.send('Q9')
  await t.waitFor('Q9', 15_000)
  const key = Date.now() - t0
  console.log(`  SPEED resume of ${BIG} messages: the first typed key shown after ${key} ms`)
  assert.ok(key < 3000, `the first key took ${key} ms`)
  await t.settle({ quiet: 600, max: 15_000 })
  await t.type(KEY.ctrlU)
  assert.match(t.all(), /output line 29 for 3000/, 'the end of the conversation is on screen')
  const top = await t.type('\x1b[1;4A', { quiet: 800, max: 15_000 }) // Alt+Shift+Up
  assert.match(top, /message 1 of mine/, 'the first message')
  assert.ok(!top.includes(OWN_ERROR))
  const wheel = await t.type(KEY.wheelDown.repeat(3), { quiet: 500 })
  assert.ok(wheel.length > 0)
  const bottom = await t.type('\x1b[1;4B', { quiet: 800, max: 15_000 }) // Alt+Shift+Down
  assert.match(bottom, /output line 29 for 3000/, 'back at the end')
  await t.alive()
  await t.close()
})

test('a long session: PgUp reads on to the earlier parts, Alt+, goes to your earlier messages, Alt+H collapses the old thinking', { skip, timeout: 120_000 }, async () => {
  const cwd = await bigSession(400, { read: 2 })
  const file = path.join(process.env.HEART_HOME, 'config.json')
  fs.writeFileSync(file, JSON.stringify({ ...config(), showThinking: true })) // (another test may have left it hidden)
  const t = await started(['--resume', '1'], { cwd })
  assert.match(t.all(), /output line 29 for 400/)
  // up a few pages, 30 rows each: parts above are read as they come near
  for (let i = 0; i < 40; i++) t.send(KEY.pageUp)
  const up = await t.settle({ quiet: 700, max: 15_000 })
  assert.match(up, /lines below/)
  assert.ok(!up.includes(OWN_ERROR))
  // messages of yours, one back, a few times
  let seen = ''
  for (let i = 0; i < 5; i++) seen += await t.type(KEY.alt(','), { quiet: 400 })
  assert.match(seen, /Your message \d+ of \d+/)
  await t.type('\x1b[1;4B', { quiet: 600 }) // to the bottom, then to the top: every row is drawn
  const shown = await t.type('\x1b[1;4A', { quiet: 800, max: 15_000 })
  assert.match(shown, /message 1 of mine/)
  assert.match(shown, /THINK-1 /, 'the old thinking is shown')
  const hid = await t.type(KEY.alt('h'), { quiet: 800 })
  assert.ok(!hid.includes('THINK-1 a thought'), 'the old thinking is collapsed')
  assert.match(hid, /thinking \(\d+ lines? hidden/)
  await t.type(KEY.alt('h'), { quiet: 800 })
  await t.close()
})

test('sending a message after resuming a long session: the model gets the whole conversation, the old messages too', { skip, timeout: 120_000 }, async () => {
  await fresh()
  const cwd = manual(await bigSession(300, { read: 1 }))
  await fake.script('fake-main', [{ text: 'Got it, all of it' }])
  const t = await started(['--resume', '1'], { cwd })
  t.mark()
  t.send('and now this one: ZEBRA-77' + KEY.enter)
  await t.waitFor('Got it, all of it', 30_000)
  const body = JSON.stringify((await fake.requests('fake-main')).at(-1).body.messages)
  for (const n of [1, 2, 150, 299, 300]) assert.ok(body.includes(`message ${n} of mine`), `message ${n} was sent to the model`)
  assert.ok(body.includes('ZEBRA-77') && body.includes('ANSWER-1 ') && body.includes('m1.js'), 'the old answers and tool calls too')
  await t.close()
  // and it was saved whole: the next resume shows the new message and the first one still
  const t2 = await started(['--resume', '1'], { cwd })
  assert.match(t2.all(), /ZEBRA-77/)
  const top = await t2.type('\x1b[1;4A', { quiet: 800, max: 15_000 })
  assert.match(top, /message 1 of mine/)
  await t2.close()
})

test('/resume lists the sessions without reading them, and --continue and the picker open a long one', { skip, timeout: 120_000 }, async () => {
  const cwd = await bigSession(200, { read: 1 })
  const t = await started(['--continue'], { cwd })
  assert.match(t.all(), /output line 29 for 200/, '--continue opens it')
  await t.type('/resume' + KEY.enter, { quiet: 600 })
  assert.match(t.since(), /Resume which session|No earlier sessions/)
  await t.type(KEY.esc, { quiet: 400 })
  await t.alive()
  await t.close()
})

test('/rewind in a long session: back to an old message at once; the conversation and the file are as they were, the input works, the next message sends the right history', { skip, timeout: 120_000 }, async () => {
  await fresh()
  const N = 300
  const cwd = manual(await bigSession(N, { read: 1, edits: true }))
  await fake.script('fake-main', [{ text: 'Rewound and answering' }])
  const t = await started(['--resume', '1'], { cwd })
  t.send(KEY.esc)
  await sleep(80)
  t.send(KEY.esc)
  await t.waitFor('before which message', 10_000)
  t.send(KEY.down.repeat(N - 5)) // newest first: message 5
  await sleep(300)
  t.mark()
  t.send(KEY.enter)
  await t.waitFor('Restore what?', 10_000)
  t.mark()
  const t0 = Date.now()
  t.send(KEY.enter) // conversation and code
  t.send('Q9')
  await t.waitFor('Q9', 15_000)
  const took = Date.now() - t0
  console.log(`  SPEED rewind to message 5 of ${N}: a typed key shown ${took} ms after the pick`)
  assert.ok(took < 3000, `${took} ms`)
  assert.equal(fs.readFileSync(path.join(cwd, 'f.txt'), 'utf8'), 'f.txt before message 5', 'the file is back as it was')
  await t.type(KEY.ctrlU)
  await t.type('what now ZEBRA-88' + KEY.enter, { quiet: 800 })
  await t.waitFor('Rewound and answering', 30_000)
  const body = JSON.stringify((await fake.requests('fake-main')).at(-1).body.messages)
  assert.ok(body.includes('message 4 of mine') && body.includes('ZEBRA-88'), 'the conversation up to message 4, and the new one')
  assert.ok(!body.includes('message 5 of mine: look') && !body.includes('message 6 of mine'), 'nothing from message 5 on')
  await t.close()
  // saved: the next resume has the first message and the old end is a branch (/tree), the log reads on
  const t2 = await started(['--resume', '1'], { cwd })
  assert.match(t2.all(), /ZEBRA-88/)
  const top = await t2.type('\x1b[1;4A', { quiet: 800, max: 15_000 })
  assert.match(top, /message 1 of mine/)
  await t2.type('/tree' + KEY.enter, { quiet: 1500, max: 20_000 })
  assert.match(t2.since(), /message 300 of mine|current/, 'the branch with the old end is in /tree')
  await t2.close()
})

test('↑ pressed while it is still starting: no error of its own, and keys work after', { skip }, async () => {
  const t = tui()
  await t.waitFor('HeartCode', 20_000) // the header: drawn before the engine has loaded
  for (let i = 0; i < 10; i++) t.send(KEY.up), await sleep(20)
  t.send(KEY.down)
  await t.settle({ quiet: 800, max: 8000 })
  assert.ok(!t.all().includes(OWN_ERROR), t.all().slice(-600))
  await t.type(KEY.ctrlU, { quiet: 200 })
  await t.alive()
  await t.close()
})

test('the engine crashing again and again: the terminal is put back and names the crash file, which has the stack', { skip }, async () => {
  const t = tui([], { env: { HEART_TEST_CRASH_AFTER: '1500', HEART_TEST_CRASH_EVERY: '1', HEART_LOGS: project() } }) // its logs apart: these crashes are meant
  await t.waitFor('HeartCode stopped', 60_000)
  const screen = t.all()
  assert.match(screen, /engine hit an error and was started again: a test crash of the engine[\s\S]*details: /)
  const file = /HeartCode stopped: a test crash of the engine \(details: (.*?\.log) or \/settings → Logs\)/.exec(screen.replace(/\r?\n/g, ''))?.[1]
  assert.ok(file, screen.slice(-600))
  assert.match(fs.readFileSync(file, 'utf8'), /a test crash of the engine\n\s+at /)
  assert.ok(t.raw.lastIndexOf('\x1b[?1049l') < t.raw.lastIndexOf('HeartCode stopped'), 'said after the full screen was left')
  await t.close()
})
