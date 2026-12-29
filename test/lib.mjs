// What every test uses: HeartCode run for real (headless, or on a pseudo-terminal with keys typed and
// the screen read), fresh project folders, and the guard that keeps tests out of the user's own files.
// Run the tests with `npm test` (test/run.mjs): it makes the sandbox this file insists on.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { after, afterEach, test as nodeTest } from 'node:test'
import { fileURLToPath } from 'node:url'
import { start, writeConfig } from './fake.mjs'

export const REPO = fileURLToPath(new URL('..', import.meta.url))
export const BIN = path.join(REPO, 'bin', 'heartcode.js')
const PTY = fileURLToPath(new URL('terminal.py', import.meta.url))
export const SANDBOX = process.env.HEART_TEST_ROOT

// The guard: HeartCode's folder and the home folder must both be inside this run's sandbox, or nothing
// runs (a test once deleted the user's real ~/.heart; a model once wrote into it through `~`)
const inside = (p) => Boolean(SANDBOX && p && path.resolve(p).startsWith(path.resolve(SANDBOX) + path.sep))
if (!inside(process.env.HEART_HOME) || !inside(os.homedir()) || !inside(process.env.HEART_LOGS)) {
  console.error('Refusing to run: HEART_HOME, HOME and HEART_LOGS must be inside the test sandbox. Run the tests with: npm test')
  process.exit(2)
}

// This file's fake AI server (its own, on a free port) and the sandbox's settings pointing at it. A test
// scripts it (fake.script([...])), checks what HeartCode sent (fake.requests()) and resets it first (fake.reset()).
export const fake = await start()
fake.unref()
writeConfig(process.env.HEART_HOME, fake.url)
process.env.HEART_SEARCH_URL = `${fake.root}/__search` // web_search asks the fake too: no internet
export const FAKE = 'fake/fake-main' // the model the tests pin (-m)
after(() => fake.close())

// The tests of a file dealt out to several thin files (they run at the same time, each in its own sandbox
// and with its own fake server): the cases file calls deal(n of 3...) and its test number i runs in part i % parts
export const deal = (part, parts) => {
  let i = 0
  return (...a) => (i++ % parts === part ? nodeTest(...a) : undefined)
}

// A new, empty project folder in the sandbox
let n = 0
export function project(files = {}) {
  const dir = path.join(SANDBOX, 'projects', `p${process.pid}-${++n}`)
  fs.mkdirSync(dir, { recursive: true })
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), text)
  }
  return dir
}

export const plain = (t) => String(t).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[=>78DEHMc]/g, '')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// HeartCode headless (heart -p …): { code, out, err, json (the last JSON line, if any) }
export function heart(args, { cwd = project(), input = null, timeout = 60_000, env = {} } = {}) {
  return new Promise((done) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, ...env } })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    if (input !== null) p.stdin.end(input)
    else p.stdin.end()
    const t = setTimeout(() => p.kill('SIGKILL'), timeout)
    p.on('close', (code, signal) => {
      clearTimeout(t)
      let json = null
      for (const l of out.trim().split('\n').reverse()) {
        try {
          json = JSON.parse(l)
          break
        } catch {}
      }
      done({ code, signal, out, err, json, cwd })
    })
  })
}
// The JSON lines of a stream-json run
export const events = (out) => out.split('\n').flatMap((l) => {
  try {
    return [JSON.parse(l)]
  } catch {
    return []
  }
})

// every HeartCode a test started: stopped when the file's tests end, also after a failed one (left
// running, it would keep the test run from ending)
const open = new Set()
after(() => {
  for (const p of open) p.kill('SIGKILL')
})
// …and after every test: a HeartCode left open by a test that failed would go on asking the fake for answers
afterEach(() => {
  for (const p of open) p.kill('SIGTERM')
})

// Named keys, as a terminal sends them
export const KEY = {
  enter: '\r', esc: '\x1b', tab: '\t', backspace: '\x7f', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D',
  pageUp: '\x1b[5~', pageDown: '\x1b[6~', shiftTab: '\x1b[Z', ctrlC: '\x03', ctrlU: '\x15', ctrlV: '\x16',
  alt: (k) => `\x1b${k}`, wheelUp: '\x1b[<64;10;10M', wheelDown: '\x1b[<65;10;10M',
  paste: (text) => `\x1b[200~${text}\x1b[201~`,
}

// HeartCode in full screen on a pseudo-terminal (python3's pty; not on Windows). Keys go in as typed;
// what it drew comes back. waitFor(text or regex): resolves once it's on screen since the last mark.
export function tui(args = [], { cwd = project(), rows = 40, cols = 120, env = {} } = {}) {
  const p = spawn('python3', ['-I', PTY, String(rows), String(cols), process.execPath, BIN, ...args], { cwd, env: { ...process.env, TERM: 'xterm-256color', ...env } })
  let raw = ''
  let mark = 0
  let exited = null
  p.stdout.on('data', (d) => (raw += d.toString('utf8')))
  p.stderr.on('data', (d) => (raw += d.toString('utf8')))
  const gone = new Promise((r) => p.on('close', (code) => r((exited = code ?? 0))))
  open.add(p)
  p.on('close', () => open.delete(p))
  const t = {
    cwd,
    pid: p.pid, // the pseudo-terminal's (HeartCode is its child)
    get raw() {
      return raw
    },
    get exited() {
      return exited
    },
    since: () => plain(raw.slice(mark)),
    all: () => plain(raw),
    mark: () => (mark = raw.length),
    send: (keys) => (exited === null && p.stdin.write(keys), t),
    // type keys and wait until the screen settles (nothing new for `quiet` ms)
    async type(keys, { quiet = 250, max = 10_000 } = {}) {
      t.mark()
      t.send(keys)
      return t.settle({ quiet, max })
    },
    async settle({ quiet = 250, max = 10_000 } = {}) {
      const end = Date.now() + max
      let len = -1
      let still = Date.now()
      while (Date.now() < end && exited === null) {
        if (raw.length !== len) (len = raw.length), (still = Date.now())
        else if (Date.now() - still >= quiet) break
        await sleep(25)
      }
      return t.since()
    },
    async waitFor(what, max = 15_000) {
      const end = Date.now() + max
      const hit = () => (typeof what === 'string' ? t.since().includes(what) : what.test(t.since()))
      while (Date.now() < end) {
        if (hit()) return t.since()
        if (exited !== null) break
        await sleep(50)
      }
      throw new Error(`not on screen after ${max} ms: ${what}\n--- screen since the mark (last 1500 characters) ---\n${t.since().slice(-1500)}`)
    },
    // the quickest sign it still answers: a key typed shows up (then taken out)
    async alive() {
      t.mark()
      t.send('z')
      await t.waitFor('z', 5000)
      await t.type(KEY.backspace)
      return true
    },
    async close() {
      if (exited === null) p.kill('SIGTERM')
      const timer = setTimeout(() => p.kill('SIGKILL'), 5000)
      await gone
      clearTimeout(timer)
      return exited
    },
  }
  return t
}
// TUI tests need python3's pty (macOS, Linux)
export const canPty = process.platform !== 'win32' && spawnSync('python3', ['-c', 'import pty'], { stdio: 'ignore' }).status === 0

// HeartCode started in full screen and ready for typing (the header drawn, any first question closed)
export async function started(args = [], opts) {
  const t = tui(args, opts)
  await t.waitFor('HeartCode', 20_000)
  await t.settle({ quiet: 800, max: 8000 })
  return t
}

// Crashes HeartCode logged (its own errors, caught and carried on with) since the run began
export function crashes() {
  const out = []
  const walk = (d) => {
    if (!fs.existsSync(d)) return
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) walk(f)
      else if (/\.log$/.test(e.name)) for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (/\[crash\]/.test(l)) out.push(`${path.relative(process.env.HEART_LOGS, f)}: ${l.slice(0, 300)}`)
    }
  }
  walk(process.env.HEART_LOGS)
  return out
}

// The config HeartCode uses in the sandbox
export const config = () => JSON.parse(fs.readFileSync(path.join(process.env.HEART_HOME, 'config.json'), 'utf8'))

// ---- what the tests script and read, in short ----
export const json = ['--output-format', 'json', '--max-retries', '1']
export const stream = ['--output-format', 'stream-json', '--verbose', '--max-retries', '1']
export const pty = !canPty && 'needs a pseudo-terminal'
import { sentText } from './fake.mjs'
// the replies a model gives, in short
export const todo = (item = 'do it', status = 'in_progress') => ({ tool: 'todo', args: { todos: [{ content: item, status, criteria: 'the file is there' }] } }) // the plan HeartCode asks for before the first change
export const write = (file, content) => ({ tool: 'write_file', args: { path: file, content } })
export const sh = (command) => ({ tool: 'run_command', args: { command } })
export const resultsOf = (out) => events(out).filter((e) => e.type === 'user').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_result').map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))
export const callsOf = (out) => events(out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_use')
export const answerOf = (out) => events(out).find((e) => e.type === 'result')?.result ?? ''
// what the fake was sent, as one text per request
export const sent = async (model) => (await fake.requests(model)).map(sentText)
// a folder where your model answers itself (no orchestrator)
export const manual = (cwd, ...models) => {
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'manual', session: (models.length ? models : ['fake-main']).map((model) => ({ provider: 'fake', model })) }))
  return cwd
}
// what a model can do, set by hand (its profile: the thinking models keep their thoughts and take an effort)
export const profile = async (model, set) => {
  const { profilePath } = await import('../src/probe.js')
  const client = { baseUrl: config().providers.fake.baseUrl, model }
  fs.mkdirSync(path.dirname(profilePath(client)), { recursive: true })
  fs.writeFileSync(profilePath(client), JSON.stringify({ version: 2, model, baseUrl: client.baseUrl, at: new Date().toISOString(), set }))
}
export const logText = (dir, file) => (fs.existsSync(path.join(dir, 'runs')) ? fs.readdirSync(path.join(dir, 'runs')).map((d) => fs.readFileSync(path.join(dir, 'runs', d, file), 'utf8')).join('\n') : '')
// the fake emptied and scripted; HeartCode's record of how each model did and who can't run for now (both order models) forgotten, so a test doesn't see another's failures
export const fresh = async (...replies) => (await fake.reset(), fs.rmSync(path.join(process.env.HEART_HOME, 'records.json'), { force: true }), fs.rmSync(path.join(process.env.HEART_HOME, 'out.json'), { force: true }), replies.length && (await fake.script(replies)))

export const orchestra = (cwd, workers = ['fake-c', 'fake-b']) => {
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ orchestrators: [{ provider: 'fake', model: 'fake-main' }], workers: workers.map((model) => ({ provider: 'fake', model })) }))
  return cwd
}
export const job = (description, kind, prompt, size = 'Quick') => ({ tool: 'agent', args: { description, prompt, kind, size } })
export const shellJob = (what) => job(what, 'shell', `${what} (one shell command; no research needed)`)


// A long session saved in a project, drawn as the real screen draws it (its own thinking, answer and output lines):
// `turns` messages of yours, each with a thought "THINK-n", an answer "ANSWER-n" and `shown` lines of output on the
// screen, and `read` lines of a tool's output in the conversation the model has (long ones make the file big).
// edits: each message also changed f.txt. Returns the project folder; message n says "message n of mine" (n from 1).
export async function bigSession(turns, { shown = 30, read = 150, edits = false, cwd = fs.realpathSync(project()) } = {}) {
  const { UI } = await import('../src/ui.js')
  const { newChat, saveChat } = await import('../src/sessions.js')
  const ui = new UI({ input: { isTTY: true, on() {}, off() {} }, output: { isTTY: true, columns: 120, rows: 40, write() {}, on() {}, off() {} } })
  ui.full = true
  const chat = newChat(cwd)
  const messages = [{ role: 'system', content: 'You are a coding agent.' }]
  for (let b = 1; b <= turns; b++) {
    const task = `message ${b} of mine: look at module ${b}`
    chat.turns.push({ id: `t${b}`, task, at: new Date().toISOString(), msgIndex: messages.length, histIndex: 0, logIndex: ui.log.length - 1, files: edits ? { 'f.txt': `f.txt before message ${b}` } : {} })
    ui.print(`♥ ${task}`)
    messages.push({ role: 'user', content: task })
    const r = ui.response('')
    r.think(`THINK-${b} a thought about the module\nsecond line, with **bold** and \`code\`\nline three\n`)
    r.text(`ANSWER-${b} I looked at it.\n- a **bullet** with \`code\`\n\n${Array.from({ length: shown }, (_, i) => `    output line ${i} for ${b}: ${'x'.repeat(60)}`).join('\n')}\n`)
    r.end()
    messages.push({ role: 'assistant', content: `ANSWER-${b} I looked at it.`, tool_calls: [{ id: `c${b}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: `m${b}.js` }) } }] })
    messages.push({ role: 'tool', tool_call_id: `c${b}`, content: Array.from({ length: read }, (_, i) => `tool output line ${i} for call ${b} ${'y'.repeat(80)}`).join('\n') })
  }
  Object.assign(chat, { log: ui.log, messages, history: [] })
  saveChat(chat)
  if (edits) fs.writeFileSync(path.join(cwd, 'f.txt'), 'f.txt as it is now') // edits: every message changed f.txt (its earlier text kept for /rewind)
  return cwd
}
