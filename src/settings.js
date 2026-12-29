// The settings page: a small web server (on this machine, and on its network address for another device) where everything but
// the chat can be changed: providers and their keys, the model, settings, MCP servers, hooks,
// keys, colors, skills. Open with `heartcode settings` or /settings. A secret token in
// the link guards it (another site, or another user on this machine, can't use it); API keys
// are never sent to the page, only their first and last characters.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { work } from './work.js'
import { spawn } from 'node:child_process'
import { inHeart } from './disk.js'
import { HOME, saveConfig, readJson, writeJson, outOfGit, byName, takeIn, whatOf, VERSION, speedOf, SPEED_LIMITS, HELPER_JOBS, helpersOf, testWaitOf, fitTimes } from './config.js'
import { newer } from './update.js'
import { DEFAULT_SERVERS, mcpAuth, serverName } from './mcp.js'
import { sections, BUILTIN_PROMPTS, prompt, reloadPrompts } from './prompts.js'
import { Client } from './client.js'
import { clisInfo, installCli, cliOf, cliUrl, CLIS } from './clis.js'
import { onPath } from './spawn.js'
import { clip, TOOL_DEFS } from './tools.js'
import { loadProfile, strategy, profilePath, profileFrom, holdsNothing } from './probe.js'
import zlib from 'node:zlib'
import { loadPrices, priceOf, limitsOf } from './usage.js'
import { THEMES, PERMISSIONS } from './ui.js'
import { SWITCHES, LEVELS, checkSwitches } from './permissions.js'
import { loadSkills, frontMatter, skillFiles } from './skills.js'
import { loadRankings, refreshRankings, rankIn, viewOf, sourceReport, rangesOf, validRanges, DEFAULT_RANGES } from './rankings.js'
import { renameRecords, mergeRecords, allRecords } from './record.js'
// a model's places in LMArena's public rankings, shown on Your models: { coding, web, vision } as { rank, of, score }
const RANKED_ON = { coding: 'text:coding', web: 'webdev:webdev', vision: 'vision:overall' }
const ranksOf = (model, data) => (data ? Object.fromEntries(Object.entries(RANKED_ON).map(([k, list]) => [k, rankIn(model, list, data)])) : null)
import { installSkill, findImports } from './importer.js'
import { capabilities } from './capabilities.js'
import { connect, sendTelegram, tokenHint, tgReady, EVENTS } from './telegram.js'
import { alert, ALERT_EVENTS } from './alert.js'
import { searchSettings, testSearxng, ENGINE_NAMES } from './web.js'
import { recordOf, unreliable, records } from './record.js'
import { log, LOGS, REQUESTS, useRequestLog, listRequests, readRequest, pruneLogs, logDays, logSize, clearLogs, LOG_KINDS, LOG_SAMPLES, kindsOn, listLogRuns, readLog, listCrashes } from './log.js'
import { fetch } from './http.js' // not the built-in one: see http.js

const PAGE = new URL('./settings.html', import.meta.url)
const EFFORTS = ['default', 'low', 'medium', 'high']
const TOGGLES = { autoCompact: 'compact the conversation when it fills 85% of the model\'s context window', director: 'let the model add skills, MCP servers and change settings when asked', format: "run the project's formatter on every file HeartCode writes", lsp: "show the model a language server's errors after each edit", updateCheck: 'check at every start whether a newer HeartCode is out (shown in the status bar; /update installs it)', trackRecord: "remember how each model does in real work (tasks finished; handed over, reviews that said no, broken replies): one that keeps doing well comes first where HeartCode picks by ranking (the next model after a failure, a handover, helpers by score), and one that fails most of its work moves down and doesn't start a message while another can. Off: the rankings and your order only", showThinking: "the model's thinking in the conversation (Alt+H hides or shows all of it; hidden, a block is one line)", browserMute: "no sound from the pages and games HeartCode opens in its headless browser to check them (off: they play on your speakers)", mouse: "the wheel scrolls only the conversation (the tabs, the input and the status bar stay put) and dragging copies; Option+drag (Shift+drag elsewhere) is the terminal's own selection. Off: the terminal's own mouse, and its wheel scrolls the whole screen" }
// The Logging page's: both off unless switched on; how much of each request ("full" or "summary")
// The status-bar items the visual editor offers (id must match App.status in bin/heartcode.js).
// `sample` is shown in the page's live preview.
const STATUS_ITEMS = [
  { id: 'provider', label: 'Provider', sample: '● openai (2)' },
  { id: 'model', label: 'Model', sample: 'gpt-5' },
  { id: 'mode', label: 'Mode', sample: 'tools' },
  { id: 'thinking', label: 'Thinking', sample: 'thinking' },
  { id: 'images', label: 'Images', sample: 'images' },
  { id: 'ctx', label: 'Context used', sample: 'ctx 12k/128k 9%' },
  { id: 'tps', label: 'Tokens / sec', sample: '48 tok/s' },
  { id: 'cache', label: 'Cache hit', sample: 'cache 82%' },
  { id: 'cost', label: 'Cost', sample: '$0.14' },
  { id: 'autocompact', label: 'Auto-compact off', sample: 'auto-compact off' },
  { id: 'worktree', label: 'Git worktree', sample: '⎇ feature' },
  { id: 'background', label: 'Background commands', sample: '⚙ 2 running' },
  { id: 'jobs', label: 'Jobs (workers at work)', sample: '2 jobs glm-5.3, qwen3.8' },
  { id: 'update', label: 'Update available', sample: '⬆ 0.1.38 /update' },
  { id: 'permissions', label: 'Permissions', sample: '⏵⏵ all allowed' },
]
const STATUS_IDS = new Set(STATUS_ITEMS.map((i) => i.id))
const DETAILS = ['full', 'summary']
// Files in ~/.heart the page edits as text: [name, what it is, JSON?]
const FILES = [
  ['mcp.json', 'MCP servers: programs that give the model more tools', true, '{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] },\n    "docs": { "url": "https://mcp.example.com/mcp" }\n  }\n}'],
  ['hooks.json', 'Commands run before or after the model uses a tool (one can block it)', true, '{\n  "hooks": {\n    "PreToolUse": [\n      { "matcher": "run_command", "hooks": [{ "type": "command", "command": "./check-command.sh" }] }\n    ]\n  }\n}'],
  ['keybindings.json', 'Custom keys: an action, or a /command to send', true, '{\n  "alt+g": "cycle_permissions",\n  "alt+r": "/rewind"\n}'],
  ['theme.json', 'Custom colors, on top of the chosen theme', true, '{\n  "brand": "#ff6b9d",\n  "background": "#101014"\n}'],
  ['format.json', 'The formatter to run on each kind of file HeartCode writes', true, '{\n  ".go": "gofmt -w {file}",\n  ".py": "ruff format {file}"\n}'],
  ['design-theme.css', 'Your design theme for UI work (CSS, like a tweakcn theme): sent with a message about a UI, so what is built uses it. A project can have its own in .heartcode/', false, ':root {\n  --background: oklch(1 0 0);\n  --primary: oklch(0.55 0.2 260);\n  --radius: 0.75rem;\n}'],
  ['HEARTCODE.md', 'Instructions for every project (like AGENTS.md, for all of them)', false, '- Answer briefly.\n- Use pnpm, not npm.'],
]
// The prompts the page edits: every section of these files (prompts/*.md); the system prompts first.
const PROMPT_FILES = ['agent', 'guides', 'guided', 'compact', 'tests']
const FIRST = { 'agent/system': 'System prompt (models with tool calls)', 'guided/system': 'System prompt (guided mode: models without tool calls)' }
const ownPrompts = (file) => path.join(HOME, 'prompts', `${file}.md`)
const tilde = (p) => (p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p)
const varsOf = (text) => new Set([...text.matchAll(/\{\{\s*(?:#if\s+)?(\w+)\s*\}\}/g)].map((m) => m[1]).filter((v) => v !== 'else'))
// built-in sections with their notes (the <!-- … --> under a heading, never sent)
function builtinPrompts(file) {
  const raw = fs.readFileSync(path.join(BUILTIN_PROMPTS, `${file}.md`), 'utf8')
  const notes = new Map([...raw.matchAll(/^## (\S+)\s*\n+<!--([\s\S]*?)-->/gm)].map((m) => [m[1], m[2].trim()]))
  return [...sections(raw)].map(([name, text]) => ({ name, text, note: notes.get(name) ?? '' }))
}
function prompts() {
  const out = PROMPT_FILES.flatMap((file) => {
    const own = sections(fs.existsSync(ownPrompts(file)) ? fs.readFileSync(ownPrompts(file), 'utf8') : '')
    return builtinPrompts(file).map((b) => ({ id: `${file}/${b.name}`, title: FIRST[`${file}/${b.name}`] ?? null, note: b.note, builtin: b.text, text: own.get(b.name) ?? b.text, changed: own.has(b.name) }))
  })
  return [...out.filter((p) => p.title), ...out.filter((p) => !p.title)]
}
// ~/.heart/prompts/<file>.md: the user's sections, one changed (text) or put back (null)
function setPrompt(file, name, text) {
  const f = ownPrompts(file)
  const own = sections(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')
  if (text === null) own.delete(name)
  else own.set(name, text.trim())
  if (!own.size) return fs.rmSync(f, { force: true })
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, `# ${file}.md: changes to HeartCode's prompts (the settings page; prompts/README.md in HeartCode)\n\n` + [...own].map(([n, t]) => `## ${n}\n\n${t}\n`).join('\n'))
}

// MCP servers: yours (mcp.json), each on or off (an entry with neither command nor url only switched off a
// server HeartCode used to come with: not listed).
// A local server's flags, to tick on and off: what comes after the package or script it runs (npx's
// own -y isn't one), a value kept with its flag ("--port 3000"); the ones ticked off are kept in its
// offFlags, so they can come back.
const RUNNER_WORDS = new Set(['dlx', 'exec', 'run', 'x', 'tool'])
function flagsOf(c) {
  const args = c.args ?? []
  const at = args.findIndex((a, i) => !a.startsWith('-') && !RUNNER_WORDS.has(a) && !(i === 0 && c.command === 'docker'))
  const on = []
  for (let i = at + 1; at >= 0 && i < args.length; i++) {
    if (!args[i].startsWith('-')) continue
    const value = args[i + 1] !== undefined && !args[i + 1].startsWith('-') && !args[i].includes('=') ? args[++i] : null
    on.push(value === null ? args[i] : `${args[i - 1]} ${value}`)
  }
  return [...on.map((flag) => ({ flag, on: true })), ...(c.offFlags ?? []).filter((f) => !on.includes(f)).map((flag) => ({ flag, on: false }))]
}

function mcpServers() {
  const own = readJson(path.join(HOME, 'mcp.json'), {})?.mcpServers ?? {}
  const from = Object.fromEntries(Object.keys(DEFAULT_SERVERS).map((n) => [n, 'built in']))
  const all = structuredClone(DEFAULT_SERVERS)
  for (const [n, c] of Object.entries(own)) all[n] = { ...all[n], ...c }
  return Object.entries(all).filter(([, c]) => c.command || c.url).map(([name, c]) => ({ name, from: from[name] ?? 'yours', on: !c.disabled, remote: Boolean(c.url), auth: mcpAuth(c), what: c.url ?? [c.command, ...(c.args ?? [])].filter(Boolean).join(' '), description: c.description ?? '' , flags: c.url ? [] : flagsOf(c) }))
}

// The model list: #1 is the model (cfg.provider/model), the rest cfg.rotation.then, in order.
const ROTATION = { on: ['failure', 'retries', 'any'], next: ['first', 'stay'] }
const rotationOf = (cfg) => ({ on: 'failure', retries: 2, next: 'stay', ...cfg.rotation, then: (cfg.rotation?.then ?? []).filter((t) => cfg.providers[t.provider]) })

const mask = (k) => (k ? (k.length > 12 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '…') : '')
async function schemeFor(address) {
  try {
    await fetch(`https://${address.replace(/\/+$/, '')}/models`, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
  } catch (e) {
    // https can't connect at all (refused, or a server that only speaks http): http, if that answers
    if (e.name !== 'TimeoutError') {
      try {
        await fetch(`http://${address.replace(/\/+$/, '')}/models`, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
        return `http://${address}`
      } catch {}
    }
  }
  return `https://${address}` // it answered on https, or is slow: never the key in the clear on a guess
}

const safeName = (n) => String(n ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
const skillsDir = () => path.join(HOME, 'skills')

// cfg: the running HeartCode's config (changed in place, and saved). apply(what): after a change,
// to bring it into the running sessions ('model', 'setting:<name>', 'theme', 'mcp', 'skill', 'keys').
// Each provider's model list, kept after it's loaded: { name: { baseUrl, at, models, details } },
// what the provider said (names, sizes, prices; not what's known from models.dev or tests, which
// changes). Asked for again when its list is switched on or off, or the provider is changed.
const LISTS = path.join(HOME, 'model-lists.json')
const LIST_V = 3 // how a saved list was read (2: airforce's cents, Cloudflare's prices; 3: a CLI's free and paid marks); another: read again
// The page's own choices (sorts, folded providers, the provider ranking): kept here, not in the
// browser, whose storage is per address (a new port each time)
const PREFS = path.join(HOME, 'settings-page.json')
const PREF_KEYS = ['catSort', 'freeOnly', 'onOnly', 'catKind', 'folded', 'sort', 'sorts', 'rank', 'filters']
// The saved lists (a MB or more): kept in memory, read again only when the file changes
let lists = null
const readLists = () => {
  const st = fs.statSync(LISTS, { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (lists?.at !== at) lists = { at, all: readJson(LISTS, {}) }
  return lists.all
}
function forgetList(...names) {
  const all = { ...readLists() }
  if (!names.some((n) => n in all)) return
  for (const n of names) delete all[n]
  writeJson(LISTS, all)
}

// A file shown in its folder, or a folder opened, in the system's file manager (Finder, Explorer, the desktop's):
// false over SSH (that screen isn't this machine's) or with none to open it
function reveal(p) {
  if (process.env.SSH_CONNECTION || process.env.HEART_NO_BROWSER) return false
  if (process.platform !== 'darwin' && process.platform !== 'win32' && !onPath('xdg-open')) return false // a desktop without one
  const dir = fs.statSync(p).isDirectory()
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', ...(dir ? [p] : ['-R', p])] : process.platform === 'win32' ? ['explorer', dir ? p : `/select,${p}`] : ['xdg-open', dir ? p : path.dirname(p)]
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

export function startSettings({ cfg, apply = () => {}, port = 0, root = process.cwd(), onLoginMcp = null, onFolder = () => {} } = {}) {
  let importCache = [] // the last /api/imports listing, so /api/imports/run can execute by id
  const token = crypto.randomBytes(16).toString('hex') // short enough for the link to stay on one row of an 80-column dialog, to select it
  const changed = (what) => {
    if (what === 'prompts') reloadPrompts() // this page's own Tests use them too (heart settings has no HeartCode to apply them)
    try {
      apply(what)
    } catch (e) {
      log('web', `applying ${what}: ${e.stack}`)
    }
  }
  // a file this page's server writes itself: its watcher (below) needn't look at it again
  let ownWrite = 0
  const save = (what) => ((ownWrite = Date.now()), saveConfig(cfg), changed(what))

  // the page listens (GET /api/events): a model's profile as it changes, a request as it's logged
  const listeners = new Set()
  const emit = (event, data) => {
    for (const res of listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  // A request logged (by this HeartCode or another one running): sent to the page as it's written.
  let watcher = null
  const read = new Map() // each run's index.jsonl → how much of it was sent already
  const watchRequests = () => {
    if (watcher) return
    try {
      // the logs folder (not requests/, which may not be there yet, or be deleted with old logs)
      fs.mkdirSync(LOGS, { recursive: true })
      for (const run of fs.existsSync(REQUESTS) ? fs.readdirSync(REQUESTS) : []) read.set(path.join(REQUESTS, run, 'index.jsonl'), fs.statSync(path.join(REQUESTS, run, 'index.jsonl'), { throwIfNoEntry: false })?.size ?? 0)
      watcher = fs.watch(LOGS, { recursive: true }, (_, name) => {
        const file = name && path.join(LOGS, name)
        if (!file?.endsWith('index.jsonl') || path.dirname(path.dirname(file)) !== REQUESTS) return
        try {
          const text = fs.readFileSync(file, 'utf8')
          const from = read.get(file) ?? 0
          read.set(file, Buffer.byteLength(text))
          const fresh = Buffer.from(text).subarray(from).toString('utf8')
          for (const line of fresh.split('\n').filter(Boolean)) emit('request', { run: path.basename(path.dirname(file)), ...JSON.parse(line) })
        } catch {}
      })
      watcher.on('error', () => {})
    } catch {}
  }
  // What a model is, for the page: { source, mode, context, sure, thinking, vision, stream, set }, or
  // null (not looked up yet). source: models.dev, you (set on this page), assumed (models.dev doesn't
  // know it: set it up), or tested (an older profile from a test).
  const clientFor = (t) => cfg.providers[t.provider] && new Client({ baseUrl: cfg.providers[t.provider].baseUrl, apiKey: cfg.providers[t.provider].apiKey, model: t.model, provider: t.provider })
  // a model's profile: its file (something was learned about it here, or set by hand), else what models.dev says, made
  // now (no file is written for that: probe.js holdsNothing)
  const profileOf = (c, t) => loadProfile(c) ?? profileFrom(c, limitsOf(t.provider ?? c.provider, c.baseUrl, t.model ?? c.model))
  const testedOf = (t) => {
    const c = clientFor(t)
    const p = c && profileOf(c, t)
    if (!p) return null
    const known = limitsOf(t.provider, c.baseUrl, t.model) ?? p.known
    const st = strategy({ ...p, known, source: p.source === 'assumed' && known ? 'models.dev' : p.source })
    return { source: p.source === 'assumed' && known ? 'models.dev' : (p.source ?? 'tested'), mode: st.actions, context: p.source === 'cli' ? 0 : st.context, sure: st.contextSure, thinking: st.thinking, vision: st.vision, stream: st.stream, set: p.set ?? {} }
  }
  const knownOf = (t) => {
    const p = cfg.providers[t.provider]
    return (p && limitsOf(t.provider, p.baseUrl, t.model)) ?? null
  }
  const priceFor = (t) => {
    const p = cfg.providers[t.provider]
    const x = p && priceOf(t.provider, p.baseUrl, t.model)
    return x && (x.input != null || x.output != null) ? { input: x.input ?? null, output: x.output ?? null } : null
  }
  const testNews = (key, t) => emit('test', { key, tested: t ? testedOf(t) : null, known: t ? knownOf(t) : null })
  // A model in your list gets its profile from models.dev at once (nothing is sent to the model); one
  // models.dev doesn't know is marked so, for you to set up.
  const told = new Set() // the models the page was told of already
  async function test(list) {
    await loadPrices()
    for (const t of list) {
      const c = clientFor(t)
      const key = `${t.provider}/${t.model}`
      if (!c || loadProfile(c) || told.has(key)) continue
      told.add(key)
      testNews(key, t) // what models.dev says of it (testedOf): no file is written for that
    }
  }


  // A failed request in a few words: its status and what the server said (its JSON's message).
  const whyFailed = (e) => {
    let said = String(e.body ?? '').trim()
    try {
      const j = [JSON.parse(said)].flat()[0]
      said = j?.error?.message ?? (typeof j?.error === 'string' ? j.error : null) ?? (typeof j?.detail === 'string' ? j.detail : null) ?? j?.message ?? j?.title ?? said
    } catch {}
    if (!said || /^\s*</.test(said)) said = e.message.replace(/^\d+ from \S+: /, '')
    return clip(`${e.status ? `${e.status}: ` : ''}${said}`, 300)
  }

  // The terminal's colors, one kind of thing each: the theme's, or yours from ~/.heart/theme.json (the
  // settings page's color pickers write it; HeartCode recolors at once)
  const THEME_FILE = path.join(HOME, 'theme.json')
  const ROLES = ['running', 'ok', 'err', 'brand', 'accent', 'info', 'job', 'warn', 'think', 'faint']
  const colorsOf = () => {
    const own = readJson(THEME_FILE, {})
    const base = THEMES[cfg.theme] ?? THEMES.dark
    return ROLES.map((k) => ({ role: k, theme: base[k]?.[0] ?? null, own: /^#[0-9a-f]{6}$/i.test(own[k] ?? '') ? own[k] : null }))
  }

  // Who does what, for every project (config.json "picks"; like everything on this page, global): orchestrator or
  // manual, the orchestrator's model(s), the workers, manual mode's models. None picked: auto (the best), none, the
  // whole list. The terminal's /mode, /select_model and /workers change only the project they're typed in
  // (.heartcode/models.json), and win there: own says what the folder HeartCode was opened in has of its own.
  const FOLDER = path.join(root, '.heartcode', 'models.json')
  const PICK_KINDS = ['orchestrators', 'workers', 'session']
  const listOf = (k, v) => (k === 'workers' && v === 'orchestrators' ? 'orchestrators' : v === 'auto' ? 'auto' : (Array.isArray(v) ? v : []).map(({ provider, model }) => ({ provider, model }))) // workers "orchestrators": the orchestrator's model(s); a folder's "auto": HeartCode picks there
  const folderOf = () => {
    const f = cfg.picks ?? {}
    const mine = readJson(FOLDER, null) ?? {}
    const own = Object.fromEntries(Object.entries(mine).filter(([k, v]) => (k === 'mode' ? v : v === 'orchestrators' || v === 'auto' || (Array.isArray(v) && v.length))).map(([k, v]) => [k, k === 'mode' ? v : listOf(k, v)]))
    return { root, own: Object.keys(own).length ? own : null, mode: f.mode === 'manual' ? 'manual' : 'orchestrator', ...Object.fromEntries(PICK_KINDS.map((k) => [k, listOf(k, f[k])])) }
  }
  const setFolder = ({ mode, set, list }) => {
    const f = folderOf()
    if (mode !== undefined) {
      if (!['orchestrator', 'manual'].includes(mode)) throw new Error('mode: orchestrator or manual')
      f.mode = mode
    }
    if (set !== undefined) {
      if (!PICK_KINDS.includes(set)) throw new Error(`no list "${set}"`)
      const same = set === 'workers' && list === 'orchestrators' // only the orchestrator's model(s) do the jobs
      const mine = new Set(orderOf().map((t) => `${t.provider}/${t.model}`))
      const clean = (Array.isArray(list) && !same ? list : []).map((t) => ({ provider: String(t?.provider ?? ''), model: String(t?.model ?? '') }))
      for (const t of clean) if (!mine.has(`${t.provider}/${t.model}`)) throw new Error(`${t.provider} · ${t.model} isn't in your list`)
      f[set] = same ? 'orchestrators' : clean
    }
    const keep = { ...Object.fromEntries(PICK_KINDS.filter((k) => f[k] === 'orchestrators' || f[k].length).map((k) => [k, f[k]])), ...(f.mode === 'manual' && { mode: 'manual' }) }
    cfg.picks = Object.keys(keep).length ? keep : {} // {}, not nothing: an older folder's picks aren't moved in again
    save('setting:picks') // every open HeartCode takes it now, where its project has none of its own
  }
  // The folder's own picks (from the terminal) dropped: the global ones are in force there too
  const useGlobalHere = () => {
    fs.rmSync(FOLDER, { force: true })
    onFolder(root)
  }

  // Model tests: one short message to a model, to see that it really answers (key, access, name, the
  // server itself), in the requests log as a model test. Run here, not in the page: closing the page
  // doesn't stop them. Each result is kept in ~/.heart/model-tests.json ("provider/model" → { ok, ms,
  // reply | error, status, at }) and sent to the page as it comes.
  const TESTS_FILE = path.join(HOME, 'model-tests.json')
  const tests = Object.fromEntries(Object.entries(readJson(TESTS_FILE, {})).map(([k, r]) => [k, judged(r)])) // older results judged the same way
  let saving = null
  const gone = new Set() // tests forgotten here since the last write
  // merged with the file as it is now: another HeartCode's results written meanwhile stay
  const writeTests = () => {
    saving = null
    const disk = readJson(TESTS_FILE, {})
    for (const k of gone) delete disk[k]
    gone.clear()
    for (const [k, v] of Object.entries(disk)) if (!(k in tests)) tests[k] = v
    writeJson(TESTS_FILE, Object.assign(disk, tests))
  }
  const saveTests = () => (saving ??= setTimeout(writeTests, 1000)) // at most once a second
  // a model taken off your list: its test result goes too (added again, it's not tested)
  const forgetTests = () => {
    const mine = new Set(orderOf().map((t) => `${t.provider}/${t.model}`))
    let n = 0
    for (const key of Object.keys(tests)) if (!mine.has(key)) (delete tests[key]), gone.add(key), n++
    if (n) saveTests()
  }
  // How long a model test waits for its answer (cfg.testTimeout, seconds; the settings page sets it).
  const testWait = () => testWaitOf(cfg) * 1000
  const noAnswer = () => `no answer within ${testWait() / 1000} seconds`
  // A run's order within a provider: names with the word "auto" (a router) first, then "free", then the
  // rest, each A to Z (a word: "openrouter/auto", "llama:free"; not "autoglm"). The name only, never the price.
  const word = (w) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`, 'i')
  const AUTO = word('auto')
  const FREE = word('free')
  const testOrder = (a, b) => {
    const group = (t) => (AUTO.test(t.model) ? 0 : FREE.test(t.model) ? 1 : 2)
    return group(a) - group(b) || a.model.localeCompare(b.model, undefined, { sensitivity: 'base' })
  }
  // Never throws: { ok, ms, reply } or { ok: false, ms, status, error }; { stopped } when stop
  // (a run's Stop) cancels it.
  async function tryOne({ provider, model }, stop) {
    const c = clientFor({ provider, model })
    if (!c || !model) return { ok: false, error: `no provider "${provider}"` }
    c.purpose = 'test'
    const t0 = Date.now()
    try {
      const signal = stop ? AbortSignal.any([AbortSignal.timeout(testWait()), stop]) : AbortSignal.timeout(testWait())
      const r = await c.chat({ messages: [{ role: 'user', content: prompt('tests/hello') }], stream: true }, { signal, once: true })
      const reply = (r.content || '').trim()
      if (!reply && !r.toolCalls.length) return { ok: false, kind: 'empty', ms: Date.now() - t0, error: `it answered with nothing${r.usage?.completion_tokens ? ` (${r.usage.completion_tokens} tokens it said it wrote)` : ''}` }
      const ms = Date.now() - t0
      const verdict = judged({ ok: true, ms, reply: reply.slice(0, 200) })
      if (!verdict.ok) return verdict // an error said as its answer, or no answer to the question: no tool test
      // both only need the hello to have passed: side by side
      const claimed = !c.cli && imageClaimed(c)
      const [tools, images] = await Promise.all([testedOf({ provider, model })?.mode === 'tools' && !c.cli && toolTest(c, stop), claimed && imageTest(c, stop)])
      return { ...verdict, ...tools, ...images }
    } catch (e) {
      if (stop?.aborted) return { stopped: true }
      return { ok: false, ms: Date.now() - t0, status: e.status ?? null, ...(e.name === 'TimeoutError' && { kind: 'timeout' }), error: e.name === 'TimeoutError' ? noAnswer() : whyFailed(e), ...(e.retryAfter > 0 && { retryAfter: Number(e.retryAfter) }) }
    }
  }
  // A model that says it calls tools: can it do work with one? One of HeartCode's own tools and a
  // small job; a call that does it passes. { toolsOk, toolsWhy }; nothing when it didn't answer in time.
  async function toolTest(c, stop) {
    const tools = TOOL_DEFS.filter((f) => f.name === 'write_file').map((f) => ({ type: 'function', function: f }))
    try {
      const signal = stop ? AbortSignal.any([AbortSignal.timeout(testWait()), stop]) : AbortSignal.timeout(testWait())
      const r = await c.chat({ messages: [{ role: 'user', content: prompt('tests/tool-check') }], tools, stream: true }, { signal, once: true })
      const call = r.toolCalls.find((x) => x.function.name === 'write_file')
      if (!call) return { toolsOk: false, toolsWhy: r.toolCalls.length ? `it called ${r.toolCalls[0].function.name} instead of write_file` : `it answered in text instead of calling the tool: "${clip((r.content || '').trim(), 80)}"` }
      let a
      try {
        a = JSON.parse(call.function.arguments || '{}')
      } catch {
        return { toolsOk: false, toolsWhy: `its tool call isn't valid JSON: ${clip(call.function.arguments, 80)}` }
      }
      return /notes\.txt$/.test(String(a.path ?? '')) && /hello/i.test(String(a.content ?? '')) ? { toolsOk: true } : { toolsOk: false, toolsWhy: `wrong arguments: ${clip(call.function.arguments, 100)}` }
    } catch (e) {
      if (stop?.aborted) return {}
      if (e.name === 'TimeoutError') return { toolsOk: false, toolsWhy: `no answer to a request with tools within ${testWait() / 1000} seconds` } // hung: not a pass
      return { toolsOk: false, toolsWhy: `a request with tools failed: ${whyFailed(e)}` }
    }
  }
  // A model marked as seeing images (you or models.dev): does it? Solid colours, picked at random, to name.
  const COLOURS = { red: [220, 30, 30], green: [30, 170, 60], blue: [30, 60, 220], yellow: [240, 220, 30] }
  const imageClaimed = (c) => {
    const p = profileOf(c, c)
    return Boolean(p) && strategy({ ...p, imageTest: undefined, quirks: { ...p.quirks, noImages: undefined } }).vision
  }
  async function imageTest(c, stop) {
    // two pictures of different colours, side by side: a model that answers the same colour whatever it is shown fails (one in sixteen guesses both)
    const names = Object.keys(COLOURS).sort(() => Math.random() - 0.5).slice(0, 2)
    const one = async (colour) => {
      const url = `data:image/png;base64,${solidPng(COLOURS[colour]).toString('base64')}`
      try {
        const signal = stop ? AbortSignal.any([AbortSignal.timeout(testWait()), stop]) : AbortSignal.timeout(testWait())
        const r = await c.chat({ messages: [{ role: 'user', content: [{ type: 'text', text: 'What colour fills this image? Answer with one word.' }, { type: 'image_url', image_url: { url } }] }], stream: true }, { signal, once: true })
        const said = (r.content || '').trim()
        const named = Object.keys(COLOURS).filter((n) => new RegExp(`\\b${n}\\b`, 'i').test(said))
        return named.length === 1 && named[0] === colour ? { ok: true } : { ok: false, why: `asked the colour of a ${colour} picture, it said: "${clip(said, 60)}"` }
      } catch (e) {
        if (stop?.aborted || e.name === 'TimeoutError' || !e.status || e.status === 429 || e.status >= 500) return {} // busy, down or slow: no verdict on its eyes
        return { ok: false, why: `a request with an image failed: ${whyFailed(e)}` }
      }
    }
    const rs = await Promise.all(names.map(one))
    const bad = rs.find((r) => r.ok === false)
    if (bad) return { imagesOk: false, imagesWhy: bad.why }
    return rs.every((r) => r.ok) ? { imagesOk: true } : {}
  }
  // result: kept and sent to the page (given: a test already made, as a run decided to end it)
  async function testOne(t, given) {
    const key = `${t.provider}/${t.model}`
    const result = { ...(given ?? (await tryOne(t))), at: Date.now() }
    tests[key] = result
    if (result.imagesOk !== undefined) {
      // kept in the model's profile too: strategy() reads it (no images sent to a model that failed)
      const c = clientFor(t)
      const p = c && profileOf(c, t)
      if (p) writeJson(profilePath(c), { ...p, imageTest: { ok: result.imagesOk, at: Date.now() } }), testNews(key, t)
    }
    saveTests()
    emit('tested', { key, result })
    return result
  }
  // The run going now: every provider at once (at most TEST_AT_ONCE tests running), and from each several models at a time (PER_PROVIDER; testOrder: "auto",
  // then "free", then the rest). A provider that says it's busy (429)
  // isn't a result about the model: that provider pauses (as long
  // as it asks, else 15s, 30s… up to 2 minutes), and the model is tried again later; it's kept as
  // a 429 only after the provider refused it RATE_TRIES times. A model taken off your list while
  // it runs isn't tested. Stop: each provider finishes the one it's on.
  const RATE_TRIES = 4
  const TEST_AT_ONCE = 96 // tests at the same time in a run, all providers together
  const PER_PROVIDER = 8 // at the same time on one provider to begin with; halved each time it says 429 (a pause as well), then grown back by each answer that isn't a 429 once it has been quiet 10s
  const QUIET = 10_000
  let run = null
  const runState = () => ({
    total: run.total, done: run.done, good: run.good, each: run.each, busy: [...run.busy.keys()], now: [...run.now], stopping: run.stopping, some: run.some, started: run.started,
    paused: Object.fromEntries([...run.providers].filter(([, p]) => p.until > Date.now()).map(([name, p]) => [name, Math.ceil((p.until - Date.now()) / 1000)])),
  })
  // your models now ("provider/model"), to skip the ones taken off while a run goes
  let mineOf = { then: undefined, model: undefined, keys: null }
  const inMine = (key) => {
    if (mineOf.then !== cfg.rotation?.then || mineOf.model !== cfg.model || mineOf.provider !== cfg.provider)
      mineOf = { then: cfg.rotation?.then, model: cfg.model, provider: cfg.provider, keys: new Set(orderOf().map((t) => `${t.provider}/${t.model}`)) }
    return mineOf.keys.has(key)
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  async function startRun(list, some) {
    // several models at a time from each provider; the providers side by side
    run = { total: list.length, done: 0, good: 0, each: PER_PROVIDER, busy: new Map(), now: new Set(), pending: new Set(list.map((t) => `${t.provider}/${t.model}`)), stopping: false, some, started: Date.now(), providers: new Map(), cancel: new AbortController() }
    emit('testrun', runState())
    for (const t of list) {
      if (!run.providers.has(t.provider)) run.providers.set(t.provider, { queue: [], until: 0, pausedAt: 0, backoff: 15_000, active: 0, limit: PER_PROVIDER, workers: 0, refused: new Map() })
      run.providers.get(t.provider).queue.push(t)
    }
    for (const p of run.providers.values()) p.queue.sort(testOrder)
    // what one provider may have going: PER_PROVIDER, or its share of the free slots when few providers are left
    const ceiling = () => Math.max(PER_PROVIDER, Math.floor(TEST_AT_ONCE / Math.max(1, [...run.providers.values()].filter((p) => p.queue.length || p.active).length)))
    const pool = []
    const ensure = () => {
      const max = ceiling()
      for (const [name, p] of run.providers) for (; !run.stopping && p.workers < Math.min(max, p.queue.length + p.active); ) pool.push(worker(name, p))
    }
    const ticker = setInterval(() => run && (ensure(), Object.keys(runState().paused).length && emit('testrun', runState())), 1000) // the pauses counting down; providers left alone given the free slots
    // the slots: a test takes one before it starts (a provider paused for a rate limit holds none)
    let using = 0
    const queue = []
    const slot = () => (using < TEST_AT_ONCE ? (using++, Promise.resolve()) : new Promise((r) => queue.push(r)))
    const free = () => (queue.length ? queue.shift()() : using--)
    // a provider's worker: its next model, while there's one
    const worker = (provider, p) => (p.workers++, work(provider, p).finally(() => p.workers--))
    const work = async (provider, p) => {
      // goes on while a model is queued, or one being tested may come back (429): then it is queued again
      while (!run.stopping && (p.queue.length || p.active)) {
        if (p.active >= p.limit || !p.queue.length || p.until > Date.now()) {
          await wait(p.until > Date.now() ? Math.min(200, p.until - Date.now()) : 100)
          continue
        }
        const t = p.queue.shift()
        p.active++
        try {
        const key = `${t.provider}/${t.model}`
        if (!inMine(key)) {
          run.pending.delete(key)
          run.total--
          emit('testrun', runState())
          continue
        }
        await slot() // at most TEST_AT_ONCE tests at a time, whatever the number of providers
        if (run.stopping) {
          free()
          break
        }
        run.busy.set(provider, 1)
        const sent = Date.now()
        run.now.add(`${t.provider} ${t.model}`) // the models being tested this moment, for the page
        emit('testrun', runState())
        const r = await tryOne(t, run.cancel.signal).finally(free)
        run.now.delete(`${t.provider} ${t.model}`)
        if (r.stopped) break // Stop: not a result (its last one stays)
        if (p.active === 1) run.busy.delete(provider)
        if (r.status === 429) {
          const times = (p.refused.get(key) ?? 0) + 1
          p.refused.set(key, times)
          // a pause, longer each time; not for a refusal of a request sent before the last pause began
          if (!(sent < p.pausedAt)) {
            p.pausedAt = Date.now()
            p.until = Date.now() + Math.min(120_000, r.retryAfter > 0 ? r.retryAfter * 1000 : p.backoff)
            p.backoff = Math.min(120_000, p.backoff * 2)
            p.limit = Math.max(1, p.limit >> 1)
          }
          log('test', `${provider} is busy (429): pausing ${Math.round((p.until - Date.now()) / 1000)}s${times < RATE_TRIES ? `; ${t.model} again later` : ''}`)
          if (times < RATE_TRIES) {
            p.queue.push(t)
            emit('testrun', runState())
            continue
          }
          r.error = `the provider kept saying it's busy (429), ${times} times with pauses between: try it again later`
        } else {
          if (r.ok) p.backoff = 15_000
          if (Date.now() - p.pausedAt > QUIET && p.limit < ceiling()) p.limit++ // quiet since the last 429: more at once again
        }
        await testOne(t, r)
        run.pending.delete(key)
        run.done++
        if (r.ok) run.good++
        emit('testrun', runState())
        } finally {
          p.active--
        }
      }
    }
    try {
      ensure()
      while (pool.length) await Promise.all(pool.splice(0))
    } finally {
      clearInterval(ticker)
      const over = { ...runState(), over: true }
      run = null
      emit('testrun', over)
      if (autoPick()) emit('helpers', { helpers: helpersOf(cfg.helpers) }) // picked for you: what the tests found counts
    }
  }

  const keyOf = (t) => `${t.provider}/${t.model}`

  // Helpers picked from what's known: every model of yours (#1 too) whose provider is on and that
  // didn't fail its test, each with the jobs it's good at: UI & visuals and Code & logic when it's in
  // the top half of LMArena's web-app or coding ranking; Big & hard when it thinks with a big context,
  // or is in the top half of its agent (long real tasks) or hardest-prompts ranking; Quick & cheap when
  // its test was faster than most (a tested model good at none of the others: that). A model not
  // tested and good at none isn't picked. have: picks already made (a job a model has isn't picked
  // again). { key: [jobs] }.
  const pickHelpers = (have = {}) => {
    const ranked = loadRankings()
    const order = [{ provider: cfg.provider, model: cfg.model }, ...rotationOf(cfg).then]
    const pool = order.map((t) => ({ ...t, can: testedOf(t), test: tests[keyOf(t)] })).filter((t) => cfg.providers[t.provider] && !cfg.providers[t.provider].off) // a failed test doesn't leave it out; without tool calls too: a helper then works in guided mode
    const ran = (t) => t.test?.ok && t.test.ms != null
    const top = (t, list) => ((x) => Boolean(x && x.rank / x.of <= 0.5))(rankIn(t.model, list, ranked))
    const times = pool.filter(ran).map((t) => t.test.ms).sort((x, y) => x - y)
    const fast = times[Math.floor((times.length - 1) / 2)] // the middle time: faster than that is quick
    const picks = Object.fromEntries(pool.flatMap((t) => {
      const tools = t.test?.toolsOk !== false // its tool test failed: the bigger jobs aren't for it
      const jobs = [tools && top(t, 'webdev:webdev') && 'ui', tools && top(t, 'text:coding') && 'code', tools && ((t.can?.thinking && t.can.context >= 128_000) || top(t, 'agent:overall') || top(t, 'text:hard_prompts')) && 'hard', ran(t) && t.test.ms <= fast && 'quick'].filter(Boolean)
      return jobs.length ? [[keyOf(t), jobs]] : ran(t) ? [[keyOf(t), ['quick']]] : []
    }))
    const out = {}
    for (const [k, jobs] of Object.entries(picks)) {
      const fresh = jobs.filter((j) => !have[k]?.includes(j))
      if (fresh.length) out[k] = fresh
    }
    return out
  }
  // Picked for you: the helpers made again from what's known now (after Update model info, a test run,
  // your list's order changed). true when they changed.
  const autoPick = () => {
    if (cfg.helpersAuto !== true) return false
    const next = pickHelpers()
    if (JSON.stringify(next) === JSON.stringify(helpersOf(cfg.helpers))) return false
    cfg.helpers = Object.keys(next).length ? next : undefined
    save('setting:helpers')
    return true
  }

  // its track record (record.js), rounded: { done, failed, poor } (poor: it doesn't start a message)
  const recordView = (t) => {
    const r = recordOf(t)
    return r && { done: Math.round(r.good), failed: Math.round(r.bad), poor: unreliable(t), kinds: Object.fromEntries(Object.entries(r.kinds ?? {}).filter(([, q]) => q.n >= 1).map(([k, q]) => [k, [Math.round(q.n), Math.round(((q.sum / q.n + 0.5) / 1.5) * 100)]])) } // kinds: each kind of job → [results, how well, in %]
  }
  // your models in order (#1, then the list): what most routes need, without building the whole state
  const orderOf = () => [...(cfg.providers[cfg.provider] && cfg.model ? [{ provider: cfg.provider, model: cfg.model }] : []), ...rotationOf(cfg).then]
  const state = (ranked = loadRankings()) => ({
    providers: Object.entries(byName(cfg.providers))
      .filter(([n]) => n !== cfg.adhoc)
      .map(([name, p]) => ({ name, baseUrl: p.baseUrl, key: mask(p.apiKey), list: p.list !== false, off: p.off === true, added: p.models ?? [] })),
    provider: cfg.provider ?? null,
    model: cfg.model ?? null,
    version: VERSION,
    update: (({ latest } = {}) => (cfg.updateCheck !== false && latest && newer(latest, VERSION) ? latest : null))(readJson(path.join(HOME, 'update-check.json'), {})), // the day's answer from npm: no request here
    colors: colorsOf(), // each kind of thing's color: the theme's, or yours (theme.json)
    palette: Object.fromEntries([...Object.entries(THEMES[cfg.theme] ?? THEMES.dark).map(([k, v]) => [k, v?.[0] ?? null]), ...colorsOf().filter((x) => x.own).map((x) => [x.role, x.own])]), // every role's color now: the status bar's preview draws with them
    folder: folderOf(), // the global mode and picks, and what the folder HeartCode was opened in has of its own
    limits: SPEED_LIMITS, // the seconds settings' bounds, for the page's boxes
    order: orderOf().map((t) => ({ ...t, tested: testedOf(t), known: knownOf(t), price: priceFor(t), ranks: ranksOf(t.model, ranked), scores: viewOf(t), record: records.on ? recordView(t) : null })),
    rankings: ranked && { fetched: ranked.fetched, source: ranked.source, sources: sourceReport() }, // sources: how each ranking source went
    rotation: (({ then, ...opts }) => opts)(rotationOf(cfg)),
    helpers: helpersOf(cfg.helpers), // { 'provider/model': [jobs] }
    helpersAuto: cfg.helpersAuto === true, // picked for you (pickHelpers), again whenever what's known changes: the models #1 may start as helpers, and what you picked each for
    jobs: HELPER_JOBS,
    settings: { permissions: cfg.permissions ?? 'all', permissionSwitches: cfg.permissionSwitches ?? {}, effort: cfg.effort ?? 'default', theme: cfg.theme ?? 'dark', context: cfg.context ?? null, ...Object.fromEntries(Object.keys(TOGGLES).map((k) => [k, cfg[k] !== false])), logs: kindsOn(cfg), logDetail: cfg.logDetail === 'summary' ? 'summary' : 'full', logDays: logDays(cfg), testTimeout: testWaitOf(cfg), levelRanges: rangesOf(), levelRangesDefault: DEFAULT_RANGES, ...speedOf(cfg) },
    logs: { runs: tilde(path.join(LOGS, 'runs')), requests: tilde(REQUESTS) },
    voice: cfg.voice ? JSON.stringify(cfg.voice, null, 2) : '',
    statusBar: cfg.statusBar === undefined ? null : cfg.statusBar, // false (off), a list of lines, or null (default)
    // Telegram notifications: never the token itself, only a hint of it
    telegram: (({ token, bot, chatName, chatId, on, events } = {}) => ({ hint: tokenHint(token), bot: bot ?? null, chatName: chatName ?? null, connected: Boolean(token && chatId), on: on !== false, events: Object.fromEntries(Object.keys(EVENTS).map((k) => [k, events?.[k] !== false])), names: EVENTS }))(cfg.telegram),
    // this computer: a sound and/or a desktop notification, off until switched on (alert.js)
    alerts: { sound: Boolean(cfg.alerts?.sound), popup: Boolean(cfg.alerts?.popup), events: Object.fromEntries(ALERT_EVENTS.map((k) => [k, cfg.alerts?.events?.[k] !== false])) },
    search: { ...(({ searxng, order, off }) => ({ searxng, order, off }))(searchSettings()), names: ENGINE_NAMES }, // web search: your SearXNG, the engines' order and switches
    capabilities: capabilities(cfg), // features that need outside tools, and whether they're here
    choices: { switches: SWITCHES, levels: LEVELS, permissions: PERMISSIONS, effort: EFFORTS, theme: Object.keys(THEMES), toggles: TOGGLES, statusItems: STATUS_ITEMS, logKinds: Object.fromEntries(Object.entries(LOG_KINDS).map(([k, { label, about }]) => [k, { label, about, ...LOG_SAMPLES[k] }])), logSamples: LOG_SAMPLES },
    files: FILES.map(([name, about, json, example]) => ({ name, about, json, example, text: fs.existsSync(path.join(HOME, name)) ? fs.readFileSync(path.join(HOME, name), 'utf8') : '' })),
    skills: [...loadSkills(null).values()].map((s) => ({ name: s.name, description: s.description, use: s.use, mine: s.file.startsWith(skillsDir() + path.sep), text: fs.readFileSync(s.file, 'utf8'), path: tilde(path.basename(s.file) === 'SKILL.md' ? path.dirname(s.file) : s.file), files: skillFiles(s) })), // a folder skill: its other files (guides, assets)
    mcp: mcpServers(),
    prompts: prompts(),
    home: tilde(HOME),
    prefs: readJson(PREFS, {}),
  })

  const routes = {
    'GET /api/state': () => state(),
    // The public rankings (LMArena and the other sources), fetched now (with models.dev: Update model info on Your models)
    'POST /api/rankings': async () => {
      if (!(await refreshRankings({ force: true }))) throw new Error("couldn't get the rankings (huggingface.co)")
      autoPick()
      return state()
    },
    'GET /api/log-size': () => logSize(),
    'POST /api/prefs': ({ key, value }) => {
      if (!PREF_KEYS.includes(key)) throw new Error(`no such choice: ${key}`)
      ownWrite = Date.now() // the page's own choice: not sent back to it as a change (a second redraw)
      writeJson(PREFS, { ...readJson(PREFS, {}), [key]: value })
      return {}
    },
    'POST /api/clear-logs': () => ({ gone: clearLogs(), size: logSize() }),
    // The snapshots kept for /rewind (snapshots.js), a store per project folder: how much room each takes and what's left
    // out of it; cleaned now (as the pass every few hours does, and everything packed); one project's deleted. In a worker.
    'GET /api/snapshots': () => work('snapsizes', { home: HOME }),
    'GET /api/disk-use': () => work('diskuse', { home: HOME, logs: LOGS }),
    'POST /api/disk-list': ({ kind, dir }) => work('disklist', { home: HOME, logs: LOGS, kind: String(kind ?? ''), ...(dir && { dir: String(dir) }) }),
    'POST /api/disk-file': ({ file }) => work('diskread', { home: HOME, logs: LOGS, file: String(file) }),
    'POST /api/disk-open': ({ file }) => {
      file = String(file ?? '')
      if (!inHeart({ home: HOME, logs: LOGS }, file) || !fs.existsSync(file)) throw new Error("that isn't HeartCode's")
      return { opened: reveal(file), path: file }
    },
    'POST /api/disk-drop': async ({ kind }) => ({ ...(await work('dropkind', { home: HOME, kind: String(kind) })), ...(await work('diskuse', { home: HOME, logs: LOGS })) }),
    'POST /api/snapshots/clean': async () => {
      const did = await work('snapclean', { home: HOME, force: true })
      return { freed: did.freed, skipped: did.skipped, ...(await work('snapsizes', { home: HOME })) }
    },
    'POST /api/snapshots/delete': async ({ id }) => ({ ...(await work('snapdelete', { home: HOME, id })), ...(await work('snapsizes', { home: HOME })) }),
    'POST /api/provider': async ({ name, baseUrl, apiKey, keepKey, was }) => {
      name = safeName(name)
      if (!name) throw new Error('a name is needed')
      baseUrl = String(baseUrl ?? '').trim()
      if (/^cli:/i.test(baseUrl) && !cliOf(baseUrl)) throw new Error(`"${baseUrl}": no such CLI`)
      // an address without http(s)://: whichever of the two the server answers on (any answer, even
      // a 401, means it's there), https first
      if (!/^(https?|cli):\/\//i.test(baseUrl)) baseUrl = await schemeFor(baseUrl) // cli://claude: a coding CLI (clis.js)
      try {
        if (!new URL(baseUrl).hostname) throw new Error()
      } catch {
        throw new Error(`"${baseUrl}" is not a URL`)
      }
      baseUrl = baseUrl.replace(/\/+$/, '')
      const old = cfg.providers[was ?? name]
      const key = keepKey ? old?.apiKey : String(apiKey ?? '').trim() || undefined
      // a new one that's there already: not added again (the same name, or the same address and key)
      if (!was) {
        if (cfg.providers[name]) throw new Error(`there's a provider named "${name}" already: edit it, or pick another name`)
        const same = Object.entries(cfg.providers).find(([, p]) => String(p.baseUrl ?? '').replace(/\/+$/, '').toLowerCase() === baseUrl.toLowerCase() && (p.apiKey || undefined) === key)
        if (same) throw new Error(`"${same[0]}" is this provider already (the same address${key ? ' and key' : ''}): edit it instead`)
      }
      if (was && was !== name) {
        if (cfg.providers[name]) throw new Error(`there's a provider named "${name}" already`)
        delete cfg.providers[was]
        if (cfg.provider === was) cfg.provider = name
        for (const t of cfg.rotation?.then ?? []) if (t.provider === was) t.provider = name
        // what's kept per model goes with it: the helpers, the tests, the track record
        const rekey = (o) => {
          for (const k of Object.keys(o ?? {})) if (k.startsWith(`${was}/`)) (o[`${name}/${k.slice(was.length + 1)}`] = o[k]), delete o[k]
        }
        rekey(cfg.helpers)
        rekey(tests)
        saveTests()
        renameRecords(was, name)
      }
      cfg.providers[name] = { ...old, baseUrl, apiKey: key } // its list switch and added models stay
      if (!key) delete cfg.providers[name].apiKey
      forgetList(name, ...(was ? [was] : [])) // a new URL or key: its models asked for again
      save('model')
      forgetTests()
      autoPick()
      return state()
    },
    // Settings to take to another machine (Advanced → Import & export): the parts asked for, keys only
    // when asked; and a file like it taken in, merged (nothing of yours is removed)
    'POST /api/export': ({ parts = [], keys = false } = {}) => exportSettings(cfg, parts, keys, tests),
    'POST /api/import': async ({ data, parts = [], keys = false } = {}) => {
      const report = importSettings(cfg, data, parts, keys === true)
      if (parts.includes('tests') && data.tests) (report.tests = mergeTests(tests, data.tests, cfg)), report.tests && saveTests()
      save('model')
      reloadPrompts()
      forgetTests()
      await test(orderOf()) // the models that came in get their profile from models.dev, as at start
      autoPick()
      return { ...state(), report }
    },
    // the coding CLIs (clis.js): which are installed, how to install the rest, an install going on
    'GET /api/clis': () => clisInfo(),
    // several CLIs added at once (Add CLIs): each a provider named after it; one added already is skipped
    'POST /api/clis/add': ({ ids }) => {
      if (!Array.isArray(ids) || !ids.length) throw new Error('no CLI picked')
      for (const id of ids) {
        if (!CLIS[id]) throw new Error(`no CLI "${id}"`)
        if (Object.values(cfg.providers).some((p) => cliOf(p.baseUrl) === id)) continue
        const name = cfg.providers[id] ? `${id}-cli` : id
        cfg.providers[name] = { baseUrl: cliUrl(id) }
        forgetList(name)
      }
      save('model')
      autoPick()
      return state()
    },
    'POST /api/cli/install': ({ id }) => (installCli(id, () => emit('clis', {})), clisInfo()),
    'POST /api/provider/delete': ({ name }) => {
      if (!cfg.providers[name]) throw new Error(`no provider "${name}"`)
      delete cfg.providers[name]
      forgetList(name)
      if (cfg.rotation?.then) cfg.rotation.then = cfg.rotation.then.filter((t) => t.provider !== name)
      if (cfg.provider === name) {
        const [first, ...rest] = cfg.rotation?.then ?? [] // the next in the list becomes #1
        Object.assign(cfg, { provider: first?.provider, model: first?.model })
        if (cfg.rotation) cfg.rotation.then = rest
      }
      save('model')
      forgetTests()
      autoPick()
      return state()
    },
    // a provider's models, and what's known about each (for the page's tooltip): what the provider
    // says (name, context, owner, date, description, price), HeartCode's price list, its own test
    // Its model list switched off: HeartCode never asks it for its models; only the ones added by name show.
    // one provider's list on or off, or every provider's (no name)
    'POST /api/provider/list': ({ name, on }) => {
      if (name !== undefined && !cfg.providers[name]) throw new Error(`no provider "${name}"`)
      for (const [n, p] of Object.entries(cfg.providers)) {
        if (name !== undefined && n !== name) continue
        if (on) delete p.list
        else p.list = false
      }
      forgetList(...(name !== undefined ? [name] : Object.keys(cfg.providers))) // switched: loaded again
      save('provider')
      return state()
    },
    // A provider switched off: kept (its key, its models in your list), but HeartCode skips its models
    // until it's on again.
    // names: several at once (the ones selected); neither: every provider (Turn all on / off)
    'POST /api/provider/on': ({ name, names, on }) => {
      const list = names ?? (name !== undefined ? [name] : Object.keys(cfg.providers))
      for (const n of list) if (!cfg.providers[n]) throw new Error(`no provider "${n}"`)
      // a coding CLI not installed here (one imported from another machine) stays off until it is
      const missing = on ? list.filter((n) => { const id = cliOf(cfg.providers[n].baseUrl); return id && !onPath(CLIS[id].bin) }) : []
      if (missing.length && list.length === 1) throw Object.assign(new Error(`${CLIS[cliOf(cfg.providers[missing[0]].baseUrl)].title} isn't installed on this computer: install it first (+ Add CLIs)`), { notInstalled: missing[0] })
      for (const p of list.filter((n) => !missing.includes(n)).map((n) => cfg.providers[n])) {
        if (on) delete p.off
        else p.off = true
      }
      save('model') // the running sessions' model lists follow at once
      autoPick()
      return { ...state(), ...(missing.length && { notInstalled: missing }) }
    },
    // A model added by its name (one the provider doesn't list, or its list is off): remembered under
    // the provider, not put in the list (clicked there, it is). models: several at once.
    // all: every model added by name forgotten at once
    'POST /api/provider/added': ({ name, model, models, remove, all }) => {
      const p = cfg.providers[name]
      if (!p) throw new Error(`no provider "${name}"`)
      if (all) {
        delete p.models
        save('provider')
        return state()
      }
      if (Array.isArray(models)) {
        const add = models.map((m) => String(m ?? '').trim()).filter(Boolean)
        if (!add.length) throw new Error('a model is needed')
        p.models = [...new Set([...(p.models ?? []), ...add])]
        save('provider')
        return state()
      }
      model = String(model ?? '').trim()
      if (!model) throw new Error('a model is needed')
      const rest = (p.models ?? []).filter((m) => m !== model)
      p.models = remove ? rest : [...rest, model]
      if (!p.models.length) delete p.models
      save('provider')
      return state()
    },
    'POST /api/models': async ({ name, fresh, saved: onlySaved }) => {
      const p = cfg.providers[name]
      if (!p) throw new Error(`no provider "${name}"`)
      if (p.list === false) return { models: [], details: {}, off: true }
      const lists = readLists()
      let saved = lists[name]?.baseUrl === p.baseUrl && lists[name].models?.length && lists[name].v === LIST_V && !fresh ? lists[name] : null // fresh: asked again (Refetch); an empty one, or one read the old way: asked again
      // never asked for by itself: what's kept (onlySaved: the page drawn), and nothing for a provider switched off; only a manual load, or a provider just added or changed, asks
      if (!saved && (onlySaved || p.off)) return { models: [], details: {}, none: true }
      if (!saved) {
        const entries = await new Client({ baseUrl: p.baseUrl, apiKey: p.apiKey }).modelEntries()
        const num = (...xs) => xs.map(Number).find((x) => x > 0)
        saved = { v: LIST_V, baseUrl: p.baseUrl, at: Date.now(), models: entries.map((m) => String(m.id ?? m.name)), details: Object.fromEntries(entries.map((m) => [String(m.id ?? m.name), {
          name: m.name && m.name !== String(m.id ?? m.name) ? String(m.name) : undefined,
          context: num(m.context_length, m.context_window, m.max_model_len, m.max_context_length, m.top_provider?.context_length),
          owner: m.owned_by && m.owned_by !== 'system' ? String(m.owned_by) : undefined,
          created: num(m.created) && Number(m.created) > 946684800 ? Number(m.created) * 1000 : undefined, // seconds; 2000 or later
          description: m.description ? String(m.description).slice(0, 400) : undefined,
          price: listedPrice(m),
          paid: m.paid === true || undefined, // a CLI that says the model costs, with no price
        }])) }
        writeJson(LISTS, { ...readLists(), [name]: saved })
      }
      await loadPrices().catch(() => null)
      // and what's known now: its test or setup, and models.dev
      const details = Object.fromEntries(saved.models.map((id) => {
        const profile = loadProfile(new Client({ baseUrl: p.baseUrl, apiKey: p.apiKey, model: id }))
        return [id, {
          ...saved.details[id],
          tested: profile ? ((st) => ({ mode: st.actions, context: profile.context, thinking: st.thinking, vision: st.vision }))(strategy(profile)) : undefined,
          known: limitsOf(name, p.baseUrl, id) ?? undefined,
        }]
      }))
      return { models: saved.models, details, at: saved.at }
    },
    'POST /api/model': ({ provider, model }) => {
      if (!cfg.providers[provider]) throw new Error(`no provider "${provider}"`)
      if (!String(model ?? '').trim()) throw new Error('a model is needed')
      Object.assign(cfg, { provider, model: String(model).trim(), pinned: undefined }) // saved, also from a run given -m (config.js saved)
      if (cfg.rotation?.then) cfg.rotation.then = cfg.rotation.then.filter((t) => t.provider !== provider || t.model !== cfg.model) // #1 now, not also further down
      save('model')
      test([{ provider, model: cfg.model }])
      forgetTests()
      return state()
    },
    // the helpers, all at once: { 'provider/model': [jobs] } (a model in it can be started as a helper; its
    // jobs: what you picked it for, told to #1). Models no longer in your list are left out.
    // picked for you (on), or by you (off: the helpers stay as they are, yours to change)
    'POST /api/helpers/auto': ({ on }) => {
      cfg.helpersAuto = on === true ? true : undefined
      if (!autoPick()) save('setting:helpersAuto')
      return { helpers: helpersOf(cfg.helpers), helpersAuto: cfg.helpersAuto === true }
    },
    // Update model info, with your picks: the helpers picked from what's known now, added to yours
    // (saved; what you picked stays). marked: how many models got a job they didn't have
    'POST /api/helpers/mark': () => {
      const add = pickHelpers(helpersOf(cfg.helpers))
      const next = { ...helpersOf(cfg.helpers) }
      for (const [k, jobs] of Object.entries(add)) next[k] = [...new Set([...(next[k] ?? []), ...jobs])]
      if (Object.keys(add).length) (cfg.helpers = next), save('setting:helpers')
      return { helpers: helpersOf(cfg.helpers), helpersAuto: cfg.helpersAuto === true, marked: Object.keys(add).length }
    },
    'POST /api/helpers': ({ helpers }) => {
      if (!helpers || typeof helpers !== 'object') throw new Error('helpers: an object')
      cfg.helpersAuto = undefined // your own picks now
      const yours = new Set(rotationOf(cfg).then.map((t) => `${t.provider}/${t.model}`).concat(cfg.provider && cfg.model ? [`${cfg.provider}/${cfg.model}`] : []))
      const clean = helpersOf(Object.fromEntries(Object.entries(helpers).filter(([k]) => yours.has(k))))
      cfg.helpers = Object.keys(clean).length ? clean : undefined
      save('setting:helpers')
      return { helpers: helpersOf(cfg.helpers), helpersAuto: false } // only these: the page saves a click at once, and the whole state of a long list takes seconds
    },
    // the model list, in order (#1 is the model), and when to go on to the next
    'POST /api/order': ({ list, on, retries, next }) => {
      if (!Array.isArray(list)) throw new Error('a list of models is needed')
      const seen = new Set()
      const clean = list.map((t) => ({ provider: String(t?.provider ?? ''), model: String(t?.model ?? '').trim() }))
      for (const t of clean) {
        if (!cfg.providers[t.provider]) throw new Error(`no provider "${t.provider}"`)
        if (!t.model) throw new Error('a model is needed')
        if (seen.has(`${t.provider}/${t.model}`)) throw new Error(`${t.provider} · ${t.model} is in the list twice`)
        seen.add(`${t.provider}/${t.model}`)
      }
      const opts = { ...rotationOf(cfg), ...(on !== undefined && { on }), ...(retries !== undefined && { retries: Number(retries) }), ...(next !== undefined && { next }) }
      if (!ROTATION.on.includes(opts.on)) throw new Error(`move on: ${ROTATION.on.join(', ')}`)
      if (!Number.isInteger(opts.retries) || opts.retries < 1 || opts.retries > 20) throw new Error('tries before moving on: 1 to 20')
      if (!ROTATION.next.includes(opts.next)) throw new Error(`a new message starts with: ${ROTATION.next.join(', ')}`)
      // an empty list: no model (HeartCode says so until one is chosen)
      // one taken off the list that its provider doesn't list (added by name): kept under the provider
      const kept = new Set(clean.map((t) => `${t.provider}/${t.model}`))
      for (const t of [{ provider: cfg.provider, model: cfg.model }, ...(cfg.rotation?.then ?? [])]) {
        const p = cfg.providers[t.provider]
        if (!p || !t.model || kept.has(`${t.provider}/${t.model}`) || readLists()[t.provider]?.models?.includes(t.model) || p.models?.includes(t.model)) continue
        p.models = [...(p.models ?? []), t.model]
      }
      const changed1 = cfg.provider !== clean[0]?.provider || cfg.model !== clean[0]?.model
      Object.assign(cfg, { provider: clean[0]?.provider, model: clean[0]?.model, pinned: undefined }) // a new #1 chosen here is saved, also from a run given -m (config.js saved)
      cfg.rotation = { on: opts.on, retries: opts.retries, next: opts.next, then: clean.slice(1) }
      ownWrite = Date.now()
      saveConfig(cfg)
      changed(changed1 ? 'model' : 'setting:rotation')
      autoPick() // picked for you: from your list as it is now
      test(clean)
      forgetTests()
      return state()
    },
    // models.dev again (one model, or all of yours): its list fetched anew, and each model's profile
    // takes what it says now (one it didn't know before becomes "from models.dev"; your own settings
    // for it stay above). A running HeartCode takes it at once.
    // Test: one short message to the model, to see that it answers (key, access, name, the server
    // itself). In the requests log as a model test. Never throws: { ok, ms, reply } or { ok: false, error }.
    'POST /api/try': async ({ provider, model } = {}) => {
      const r = await testOne({ provider, model: String(model ?? '') })
      if (autoPick()) emit('helpers', { helpers: helpersOf(cfg.helpers) }) // picked for you: what this test found counts
      return r
    },
    // Test, on a model's row: one "Hello" to it, and exactly what was sent and what came back (the
    // key masked), for the page to show. Not streamed, so the answer is the provider's own JSON.
    'POST /api/hello': async ({ provider, model }) => {
      const c = clientFor({ provider, model })
      if (!c || !model) throw new Error(`no provider "${provider}"`)
      const url = `${c.baseUrl}/chat/completions`
      const body = { model, messages: [{ role: 'user', content: 'Hello' }] }
      const sent = { method: 'POST', url, headers: { 'content-type': 'application/json', ...(c.apiKey && { authorization: `Bearer ${mask(c.apiKey)}` }) }, body }
      const t0 = Date.now()
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(c.apiKey && { authorization: `Bearer ${c.apiKey}` }) }, body: JSON.stringify(body), signal: AbortSignal.timeout(testWait()) })
        const text = await res.text()
        let json = null
        try {
          json = JSON.parse(text)
        } catch {}
        const reply = json?.choices?.[0]?.message?.content ?? null
        return { sent, received: { status: res.status, ok: res.ok, ms: Date.now() - t0, type: res.headers.get('content-type'), body: json ?? text.slice(0, 20_000) }, reply }
      } catch (e) {
        return { sent, received: { error: e.name === 'TimeoutError' ? noAnswer() : `couldn't send it: ${e.cause?.code || e.cause?.message || e.message}`, ms: Date.now() - t0 } }
      }
    },
    // the tests' results, and the run going now (with the models it hasn't tested yet)
    'POST /api/tests': () => ({ results: tests, run: run && { ...runState(), pending: [...run.pending] } }),
    // a run: all your models, or the ones given (only); one at a time if one is going already
    'POST /api/tests/start': ({ only } = {}) => {
      if (run) throw new Error('a test is running: wait for it, or stop it')
      const order = orderOf()
      const mine = new Set(order.map((t) => `${t.provider}/${t.model}`))
      const list = Array.isArray(only) ? only.map((t) => ({ provider: String(t?.provider ?? ''), model: String(t?.model ?? '') })).filter((t) => mine.has(`${t.provider}/${t.model}`)) : order.map(({ provider, model }) => ({ provider, model }))
      if (!list.length) throw new Error('no model to test')
      startRun(list, Array.isArray(only)).catch((e) => log('settings', `test run: ${e.message}`)) // a write that failed: logged, not an unhandled rejection in HeartCode
      return { run: { ...runState(), pending: [...run.pending] } }
    },
    'POST /api/tests/stop': () => {
      if (run && !run.stopping) (run.stopping = true), run.cancel.abort(), emit('testrun', runState()) // the ones on their way: cancelled
      return {}
    },
    'POST /api/models-dev': async ({ provider, model } = {}) => {
      await loadPrices({ force: true })
      const list = provider && model ? [{ provider, model: String(model) }] : orderOf()
      let found = 0
      for (const t of list) {
        const c = clientFor(t)
        if (!c) continue
        const known = limitsOf(t.provider, c.baseUrl, t.model)
        if (known) found++
        const p = loadProfile(c)
        const next = p?.source && known ? { ...p, known, source: p.source === 'assumed' ? 'models.dev' : p.source } : null
        if (next && !holdsNothing(next)) writeJson(profilePath(c), next) // one with nothing of its own has no file: models.dev's word is read when it's asked for
        testNews(`${t.provider}/${t.model}`, t)
      }
      changed('profile')
      autoPick() // picked for you: what models.dev says each can do counts
      return { ...state(), found, of: list.length }
    },
    // What a model can do, set by you (a model models.dev doesn't know, or to correct it): its
    // context window (null: as found) and tool calls, thinking, images, streaming. Kept in its profile,
    // above what models.dev says; a running HeartCode takes it at once.
    'POST /api/model-setup': async ({ provider, model, context, tools, thinking, images, stream }) => {
      const t = { provider, model: String(model ?? '').trim() }
      const c = clientFor(t)
      if (!c) throw new Error(`no provider "${provider}"`)
      if (!t.model) throw new Error('a model is needed')
      if (context !== null && context !== undefined && !(Number.isInteger(context) && context >= 512 && context <= 100_000_000)) throw new Error('the context window: a whole number of tokens (512 or more), or empty')
      for (const [k, v] of Object.entries({ tools, thinking, images, stream })) if (typeof v !== 'boolean') throw new Error(`${k}: yes or no`)
      await loadPrices()
      const p = loadProfile(c) ?? profileFrom(c, limitsOf(t.provider, c.baseUrl, t.model))
      // only what differs from models.dev is yours: the rest follows models.dev when it corrects itself
      const said = p.known ?? {}
      const as = { tools: said.tools !== false, thinking: Boolean(said.thinking), images: Boolean(said.images), stream: true }
      p.set = Object.fromEntries(Object.entries({ tools, thinking, images, stream }).filter(([k, v]) => v !== as[k]))
      if (context) p.set.context = context
      if (!Object.keys(p.set).length) delete p.set
      if (p.source === 'assumed') p.source = 'you'
      writeJson(profilePath(c), p)
      changed('profile')
      testNews(`${provider}/${t.model}`, t)
      autoPick() // picked for you: what it can do now counts (thinking, context)
      return state()
    },
    // Measure a tested model's window: one oversized request (client.measureContext); the limit the
    // server says is kept in its profile, above every other source. A running HeartCode uses it at once.
    'POST /api/measure': async ({ provider, model }) => {
      const t = { provider, model: String(model ?? '') }
      const c = clientFor(t)
      if (!c) throw new Error(`no provider "${provider}"`)
      await loadPrices()
      const p = loadProfile(c) ?? profileFrom(c, limitsOf(t.provider, c.baseUrl, t.model))
      const r = await c.measureContext()
      if (r.error) throw new Error(`couldn't measure it: ${r.error}`)
      Object.assign(p, { measured: r.limit ?? r.over, measuredAt: new Date().toISOString() })
      writeJson(profilePath(c), p)
      changed('profile')
      testNews(`${provider}/${t.model}`, t)
      return { ...state(), measured: r }
    },
    'POST /api/folder': (body = {}) => (setFolder(body), state()),
    'POST /api/folder/use-global': () => (useGlobalHere(), state()),
    // one color of yours ({ role, value: "#rrggbb" }), or the theme's again (value null); all of them again: { reset: true }
    'POST /api/color': ({ role, value, reset } = {}) => {
      const own = readJson(THEME_FILE, {})
      if (reset) for (const k of ROLES) delete own[k]
      else {
        if (!ROLES.includes(role)) throw new Error(`no color "${role}"`)
        if (value === null || value === undefined) delete own[role]
        else if (/^#[0-9a-f]{6}$/i.test(String(value))) own[role] = String(value).toLowerCase()
        else throw new Error('a color like #e0af68')
      }
      if (Object.keys(own).length) writeJson(THEME_FILE, own)
      else fs.rmSync(THEME_FILE, { force: true })
      changed('theme') // HeartCode recolors what's on screen at once
      return state()
    },
    // A page's settings back to their defaults: what you set there is taken out of config.json (the defaults
    // apply again). What's yours and not a setting stays: the model list and its order, providers, MCP
    // servers, skills, prompts, Telegram's bot and chat, your SearXNG address.
    'POST /api/reset': ({ part }) => {
      const drop = (...keys) => { for (const k of keys) if (cfg[k] !== undefined) (delete cfg[k], save(`setting:${k}`)) }
      const parts = {
        tests: () => drop('testTimeout'),
        failing: () => {
          drop('replyStart', 'replyIdle', 'trackRecord', 'effort', 'context')
          if (cfg.rotation) { const { then } = cfg.rotation; cfg.rotation = then?.length ? { then } : undefined; save('setting:rotation') } // the order stays
        },
        mode: () => {
          setFolder({ mode: 'orchestrator' })
          for (const k of PICK_KINDS) setFolder({ set: k, list: [] })
          drop('helpersAuto', 'levelRanges')
        },
        permissions: () => drop('permissions', 'permissionSwitches', 'director'),
        web: () => { const url = cfg.search?.searxng; cfg.search = url ? { searxng: url } : undefined; save('setting:search'); drop('browserMute') },
        behavior: () => drop('autoCompact', 'format', 'lsp', 'updateCheck'),
        appearance: () => { drop('theme', 'showThinking', 'mouse'); writeJson(THEME_FILE, {}); changed('setting:theme') },
        statusbar: () => drop('statusBar'),
        notify: () => { drop('alerts'); if (cfg.telegram) { delete cfg.telegram.events; delete cfg.telegram.on; save('setting:telegram') } },
        voice: () => drop('voice'),
        logging: () => drop('logs', 'log', 'logRequests', 'logDetail', 'logDays'),
      }
      if (!parts[part]) throw new Error(`nothing to reset on "${part}"`)
      parts[part]()
      return state()
    },
    'POST /api/setting': ({ name, value }) => {
      const notes = setSetting(cfg, name, value)
      save(`setting:${name}`)
      return notes.length ? { ...state(), notes } : state()
    },
    // Each kind of log on or off ({ kind, on }), or all of them off ({ all: false }): written as
    // config.json's "logs" (the older "log" and "logRequests" go), taken in at once by a running HeartCode
    'POST /api/log-kind': ({ kind, on, all }) => {
      const now = kindsOn(cfg)
      if (all === false) for (const k of Object.keys(now)) now[k] = false
      else if (kind in now && typeof on === 'boolean') now[kind] = on
      else throw new Error(`no kind of log "${kind}"`)
      cfg.logs = now
      delete cfg.log
      delete cfg.logRequests
      save('setting:logs')
      useRequestLog(cfg)
      return state()
    },
    // The text logs: the runs that have some, and one kind of one run (its last megabyte)
    'GET /api/log-runs': () => ({ runs: [...listLogRuns(), ...listCrashes()] }),
    'POST /api/log-read': ({ run, kind }) => readLog(run, kind),
    // The requests log: the newest first; one in full
    'GET /api/requests': () => ({ items: listRequests() }),
    'POST /api/request': ({ run, file }) => readRequest(run, file),
    'POST /api/voice': ({ text }) => {
      cfg.voice = String(text ?? '').trim() ? JSON.parse(text) : undefined
      save('setting:voice')
      return state()
    },
    // The status bar's layout from the visual editor: false (off), null (back to default), or a list
    // of lines ({ left:[item ids], right:[item ids] }). Unknown item ids are dropped; empty = off.
    // Telegram: a bot token checked (or the saved one, to look again for the chat once you pressed
    // Start in the bot); the newest chat that wrote to the bot is the one notifications go to, and
    // it gets a first message saying so.
    'POST /api/telegram/connect': async ({ token }) => {
      const tk = String(token ?? '').trim() || cfg.telegram?.token
      if (!tk) throw new Error('paste the token from @BotFather')
      if (!/^\d+:[\w-]{20,}$/.test(tk)) throw new Error("that doesn't look like a bot token (it's like 123456789:AAH…, from @BotFather)")
      const r = await connect(tk)
      const chat = r.chats[0]
      const was = cfg.telegram?.token === tk ? cfg.telegram : {}
      cfg.telegram = { ...was, token: tk, bot: r.bot, ...(chat ? { chatId: chat.id, chatName: chat.name } : { chatId: undefined, chatName: undefined }), on: was.on ?? true }
      save('setting:telegram')
      if (chat) await sendTelegram(cfg.telegram, "✅ HeartCode is connected. A message comes here when a task finishes, fails, or waits for an answer.")
      return { ...state(), found: chat?.name ?? null }
    },
    'POST /api/telegram/test': async () => {
      if (!tgReady({ ...cfg.telegram, on: true })) throw new Error('connect Telegram first')
      await sendTelegram(cfg.telegram, '🔔 A test from HeartCode\'s settings: notifications arrive.')
      return state()
    },
    'POST /api/telegram/set': ({ on, event, value }) => {
      if (!cfg.telegram) throw new Error('connect Telegram first')
      if (typeof on === 'boolean') cfg.telegram.on = on
      if (event !== undefined) {
        if (!EVENTS[event] || typeof value !== 'boolean') throw new Error(`event: ${Object.keys(EVENTS).join(', ')}, on or off`)
        cfg.telegram.events = { ...cfg.telegram.events, [event]: value }
      }
      save('setting:telegram')
      return state()
    },
    'POST /api/alerts/set': ({ sound, popup, event, value }) => {
      const a = { ...cfg.alerts }
      if (typeof sound === 'boolean') a.sound = sound
      if (typeof popup === 'boolean') a.popup = popup
      if (event !== undefined) {
        if (!ALERT_EVENTS.includes(event) || typeof value !== 'boolean') throw new Error(`event: ${ALERT_EVENTS.join(', ')}, on or off`)
        a.events = { ...a.events, [event]: value }
      }
      cfg.alerts = a
      save('setting:alerts')
      return state()
    },
    // what each event sounds and looks like, whatever is switched on
    'POST /api/alerts/test': ({ event }) => {
      if (!ALERT_EVENTS.includes(event)) throw new Error(`event: ${ALERT_EVENTS.join(', ')}`)
      const texts = { done: '✅ Done · a test from the settings', failed: '❌ Failed · a test from the settings', waiting: '⏳ Waiting for an answer · a test from the settings' }
      alert({ alerts: { sound: true, popup: Boolean(cfg.alerts?.popup), events: {} } }, event, texts[event])
      return state()
    },
    'POST /api/telegram/remove': () => {
      cfg.telegram = undefined
      save('setting:telegram')
      return state()
    },
    // Web search: your own SearXNG's address ('' removes it), the engines' order, the ones switched off.
    'POST /api/search': ({ searxng, order, off }) => {
      const now = searchSettings()
      const next = { searxng: now.searxng || undefined, order: now.order, off: now.off }
      if (searxng !== undefined) {
        let u = String(searxng ?? '').trim()
        if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`
        if (u) {
          try {
            if (!new URL(u).hostname) throw new Error()
          } catch {
            throw new Error(`"${searxng}" is not an address`)
          }
        }
        next.searxng = u ? u.replace(/\/?$/, '/') : undefined
      }
      const names = Object.keys(ENGINE_NAMES)
      if (Array.isArray(order)) next.order = [...order.filter((n) => names.includes(n)), ...names.filter((n) => !order.includes(n))]
      if (Array.isArray(off)) next.off = off.filter((n) => names.includes(n))
      cfg.search = next
      save('setting:search')
      return state()
    },
    'POST /api/search/test': async ({ searxng }) => {
      const u = String(searxng ?? '').trim() || searchSettings().searxng
      if (!u) throw new Error('type the SearXNG address first')
      const n = await testSearxng(/^https?:\/\//i.test(u) ? u : `https://${u}`).catch((e) => {
        throw new Error(`${u} didn't answer a search: ${e.cause?.code || e.message}`)
      })
      if (!n) throw new Error(`${u} answered, with no results (is it a SearXNG? are its engines on?)`)
      return { results: n }
    },
    'POST /api/statusbar': ({ statusBar }) => {
      const clean = (a) => (Array.isArray(a) ? a.filter((x) => STATUS_IDS.has(x)) : [])
      if (statusBar === false) cfg.statusBar = false
      else if (statusBar == null) cfg.statusBar = undefined
      else if (Array.isArray(statusBar)) {
        const line = (row) => (Array.isArray(row) ? { left: clean(row), right: [] } : { left: clean(row?.left), right: clean(row?.right) }) // a line is a bare list (all left) or { left, right }
        const lines = statusBar.map(line).filter((r) => r.left.length || r.right.length)
        cfg.statusBar = lines.length ? lines : false // every line emptied out: same as off
      } else throw new Error('statusBar: false, null, or a list of lines')
      save('setting:statusBar')
      return state()
    },
    'POST /api/file': ({ name, text }) => {
      const f = FILES.find(([n]) => n === name)
      if (!f) throw new Error(`not a settings file: ${name}`)
      const file = path.join(HOME, name)
      if (!String(text ?? '').trim()) fs.rmSync(file, { force: true })
      else {
        if (f[2])
          try {
            JSON.parse(text)
          } catch (e) {
            throw new Error(`${name} isn't saved: ${e.message}`) // a broken one isn't saved
          }
        fs.mkdirSync(HOME, { recursive: true })
        fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n', { mode: 0o600 })
      }
      changed({ 'mcp.json': 'mcp', 'keybindings.json': 'keys', 'theme.json': 'theme' }[name] ?? `file:${name}`)
      return state()
    },
    'POST /api/mcp/toggle': ({ name, on }) => {
      if (!mcpServers().some((m) => m.name === name)) throw new Error(`no MCP server "${name}"`)
      const file = path.join(HOME, 'mcp.json')
      const data = readJson(file, null) ?? {}
      if (fs.existsSync(file) && !readJson(file, null)) throw new Error("mcp.json isn't valid JSON: fix it below first")
      const servers = (data.mcpServers ??= {})
      if (on) {
        if (servers[name]) delete servers[name].disabled
        if (DEFAULT_SERVERS[name]?.disabled)
          servers[name] = { ...(servers[name] ?? {}), disabled: false } // a built-in that's off by default: write an explicit "on" to beat the default
        else if (servers[name] && !Object.keys(servers[name]).length) delete servers[name] // a default-on server we'd only turned off: back to the default
      } else servers[name] = { ...servers[name], disabled: true }
      writeJson(file, data)
      changed('mcp')
      return state()
    },
    // a server of yours, from the form: a command on this machine, or a remote URL
    'POST /api/mcp/add': ({ name, command, url }) => {
      const words = String(command ?? '').match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^(["'])(.*)\1$/, '$2')) ?? []
      url = String(url ?? '').trim()
      if (!words.length === !url) throw new Error('give a command, or a URL')
      if (url && !/^https?:\/\/\S+$/.test(url)) throw new Error(`"${url}" is not a URL`)
      const file = path.join(HOME, 'mcp.json')
      if (fs.existsSync(file) && !readJson(file, null)) throw new Error("mcp.json isn't valid JSON: fix it first")
      const data = readJson(file, null) ?? {}
      const servers = (data.mcpServers ??= {})
      // its name: as given, else from the command or URL; a name in use by a working server gets -2, -3…
      const inUse = Object.entries(servers).filter(([, c]) => c.command || c.url).map(([n]) => n)
      name = safeName(name) || serverName(url || String(command ?? ''), inUse)
      if (inUse.includes(name)) throw new Error(`there's a server "${name}" already`)
      servers[name] = url ? { url } : { command: words[0], args: words.slice(1) }
      writeJson(file, data)
      changed('mcp')
      return state()
    },
    // a flag of a local server ticked on (back into its command) or off (kept aside in offFlags)
    'POST /api/mcp/flag': ({ name, flag, on }) => {
      const file = path.join(HOME, 'mcp.json')
      if (fs.existsSync(file) && !readJson(file, null)) throw new Error("mcp.json isn't valid JSON: fix it first")
      const data = readJson(file, null) ?? {}
      const c = data.mcpServers?.[name]
      if (!c?.command) throw new Error(`no added local MCP server "${name}"`)
      flag = String(flag ?? '').trim().replace(/\s+/g, ' ')
      const words = flag.split(' ')
      if (!/^-/.test(words[0]) || words.length > 2) throw new Error('a flag starts with - (and may have one value: --port 3000)')
      const args = c.args ?? []
      const at = args.findIndex((a, i) => a === words[0] && (words.length === 1 || args[i + 1] === words[1]))
      if (at >= 0) args.splice(at, words.length)
      if (on) args.push(...words)
      c.args = args
      c.offFlags = on ? (c.offFlags ?? []).filter((f) => f !== flag) : [...new Set([...(c.offFlags ?? []), flag])]
      if (!c.offFlags.length) delete c.offFlags
      writeJson(file, data)
      changed('mcp')
      return state()
    },
    'POST /api/mcp/remove': ({ name }) => {
      const file = path.join(HOME, 'mcp.json')
      const data = readJson(file, null)
      if (!data?.mcpServers?.[name]) throw new Error(`no added server "${name}"`)
      delete data.mcpServers[name]
      writeJson(file, data)
      changed('mcp')
      return state()
    },
    // Sign in to a remote MCP server — needs the running HeartCode (it opens your browser). Not
    // available when the page was opened standalone with `heart settings`.
    'POST /api/mcp/login': async ({ name }) => {
      if (!onLoginMcp) throw new Error('open the settings from HeartCode (/settings), or sign in there with /login_mcp')
      const message = await onLoginMcp(String(name ?? ''))
      return { ...state(), message }
    },
    'POST /api/prompt': ({ id, text }) => {
      const [file, name] = String(id ?? '').split('/')
      const b = PROMPT_FILES.includes(file) && builtinPrompts(file).find((x) => x.name === name)
      if (!b) throw new Error(`no prompt "${id}"`)
      if (text === null || String(text).trim() === b.text.trim()) setPrompt(file, name, null) // as built in: nothing of yours to keep
      else {
        if (!String(text ?? '').trim()) throw new Error('a prompt can\'t be empty (Reset puts the built-in one back)')
        const known = varsOf(b.text)
        const unknown = [...varsOf(text)].filter((v) => !known.has(v))
        if (unknown.length) throw new Error(`HeartCode doesn't fill in ${unknown.map((v) => `{{${v}}}`).join(', ')} here${known.size ? `; it fills in ${[...known].map((v) => `{{${v}}}`).join(', ')}` : ''}`)
        setPrompt(file, name, text)
      }
      changed('prompts')
      return state()
    },
    'POST /api/skill': ({ name, text, was }) => {
      name = safeName(name)
      if (!name) throw new Error('a name is needed')
      if (!String(text ?? '').trim()) throw new Error('a skill needs its text')
      const { meta } = frontMatter(text)
      if (meta.name && safeName(meta.name) !== name) throw new Error(`the text says name: ${meta.name}, but the skill is called ${name}`)
      // where it lives: a one-file skill (<name>.md) stays one; a folder skill keeps its other files.
      // Renamed: its file or folder moves (a folder's guides go with it). New: a folder.
      const fileOf = (n) => (fs.existsSync(path.join(skillsDir(), `${n}.md`)) ? path.join(skillsDir(), `${n}.md`) : path.join(skillsDir(), n, 'SKILL.md'))
      const old = was && safeName(was)
      if (old && old !== name) {
        const from = fileOf(old)
        const to = path.basename(from) === 'SKILL.md' ? path.join(skillsDir(), name) : path.join(skillsDir(), `${name}.md`)
        if (fs.existsSync(to) || fs.existsSync(fileOf(name))) throw new Error(`there's already a skill called ${name}`)
        if (fs.existsSync(from)) fs.renameSync(path.basename(from) === 'SKILL.md' ? path.dirname(from) : from, to)
      }
      const file = fileOf(name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n')
      changed('skill')
      return state()
    },
    'POST /api/skill/delete': ({ name }) => {
      if (!removeSkill(name)) throw new Error(`no added skill "${name}"`)
      changed('skill')
      return state()
    },
    // Install a skill from a GitHub repo or a SKILL.md URL (same as /install_skill); global scope,
    // since the dashboard isn't tied to a project folder.
    'POST /api/skill/install': async ({ url }) => {
      const msg = await installSkill(null, String(url ?? ''), 'global')
      changed('skill')
      return { ...state(), message: msg }
    },
    // What other coding CLIs have set up that can be brought in (same as /import), listed to pick from.
    'POST /api/imports': () => {
      importCache = findImports(root)
      return { items: importCache.map((it, id) => ({ id, group: it.group, label: it.label, desc: it.desc })) }
    },
    // Run the picked imports (by id, from the last listing) and reload.
    'POST /api/imports/run': ({ ids }) => {
      const results = []
      for (const id of Array.isArray(ids) ? ids : []) {
        const it = importCache[id]
        if (!it) continue
        try {
          results.push({ ok: true, label: it.label, message: it.run() })
        } catch (e) {
          results.push({ ok: false, label: it.label, message: e.message })
        }
      }
      changed('skill')
      changed('mcp')
      return { ...state(), results }
    },
  }

  // Settings changed by anyone else (another HeartCode or page on this folder, a hand): taken in, and
  // every open page shown them at once (an event: the whole state, when it's different)
  const SETTINGS_FILES = ['config.json', 'settings-page.json', 'mcp.json', 'hooks.json', 'keybindings.json', 'theme.json', 'format.json', 'design-theme.css', 'HEARTCODE.md', 'prompts', 'skills', 'records.json', 'rankings.json', 'models', 'model-tests.json'] // and what other runs learn (track records, rankings, models' profiles, tests)
  let shown = ''
  const pushState = () => {
    for (const what of new Set(takeIn(cfg).map(whatOf))) changed(what)
    if (!listeners.size) return void (shown = '') // no page open: the whole state isn't built for nobody (the next page asks for it itself)
    const now = state()
    const text = JSON.stringify(now)
    if (text !== shown && listeners.size) emit('state', now)
    shown = text
  }
  let pending = null
  try {
    const w = fs.watch(HOME, { recursive: true }, (_, f) => {
      if (!SETTINGS_FILES.includes(String(f ?? '').split(path.sep)[0])) return
      if (Date.now() - ownWrite < 1000 && ['config.json', 'settings-page.json'].includes(String(f))) return // written here a moment ago: the page has it
      if (String(f) === 'model-tests.json') for (const [k, v] of Object.entries(readJson(TESTS_FILE, {}))) if (!(k in tests) && !gone.has(k)) tests[k] = v // another HeartCode's tests
      clearTimeout(pending)
      pending = setTimeout(pushState, 150) // a file written in parts, several at once: one look
    })
    w.on('error', () => {})
    w.unref()
  } catch (e) {
    log('web', `can't watch ${HOME}: ${e.message}`)
  }
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' })
      res.end(type === 'application/json' ? JSON.stringify(body) : body)
    }
    try {
      // only by this machine's own names and addresses (a site renamed to this address can't reach it), and only with the token
      const { port: p } = server.address()
      if (!['127.0.0.1', 'localhost', ...addresses()].map((h) => `${h}:${p}`).includes(req.headers.host)) return send(403, { error: 'wrong host' })
      const url = new URL(req.url, `http://${req.headers.host}`)
      if (url.pathname === '/favicon.ico') return res.writeHead(204).end() // the browser asks, without the token
      const given = url.pathname === '/' || url.pathname === '/api/events' ? url.searchParams.get('t') : req.headers['x-heart-token']
      if (!given || given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) return send(403, url.pathname === '/' ? 'Open the link HeartCode printed (it has the key to this page).' : { error: 'no token' }, url.pathname === '/' ? 'text/plain' : 'application/json')
      if (url.pathname === '/' && req.method === 'GET') return send(200, fs.readFileSync(PAGE, 'utf8'), 'text/html; charset=utf-8')
      if (url.pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-content-type-options': 'nosniff' })
        res.write(': listening\n\n')
        listeners.add(res)
        watchRequests()
        const beat = setInterval(() => res.write(': still here\n\n'), 25_000) // through proxies and sleep
        req.on('close', () => (clearInterval(beat), listeners.delete(res)))
        return
      }
      const route = routes[`${req.method} ${url.pathname}`]
      if (!route) return send(404, { error: 'not found' })
      // what another HeartCode (or a hand) changed meanwhile, first: shown, and changed from, not undone
      for (const what of new Set(takeIn(cfg).map(whatOf))) changed(what)
      let raw = ''
      for await (const ch of req) {
        raw += ch
        if (raw.length > (url.pathname === '/api/import' ? 50_000_000 : 1_000_000)) return send(413, { error: 'too big' }) // an import may carry skills
      }
      if (req.method === 'POST' && !/^application\/json/.test(req.headers['content-type'] ?? '')) return send(415, { error: 'JSON only' })
      send(200, await route(raw ? JSON.parse(raw) : {}))
    } catch (e) {
      send(400, { error: e.message })
    }
  })
  return new Promise((resolve, reject) => {
    server.on('error', reject)
    forgetTests() // results of models no longer yours, left from before
    // this machine only; over SSH, the address you reached it at too (the page holds your keys' settings,
    // over plain HTTP: not offered to everyone on the network)
    const ssh = process.env.SSH_CONNECTION?.split(' ')[2]
    server.listen(port, ssh ? '0.0.0.0' : '127.0.0.1', () => {
      const at = (host) => `http://${host}:${server.address().port}/?t=${token}`
      const local = at('127.0.0.1') // for a browser on this machine
      const url = ssh ? at(ssh.includes(':') ? `[${ssh}]` : ssh) : local
      log('web', `settings page at ${new URL(url).host}`)
      // models.dev's list (its sizes for your models, whether their providers' lists are on or not):
      // loaded now, and your models' lines brought up to date when it's in
      loadPrices().then(() => {
        for (const t of orderOf()) testNews(`${t.provider}/${t.model}`, t)
      test(orderOf()) // any without a profile yet
      warm()
      })
      resolve({ url, local, server, api: async (route, body = {}) => routes[route](body), close: () => (saving && (clearTimeout(saving), writeTests()), watcher?.close(), server.closeAllConnections?.(), server.close()) }) // a test result not written yet: written now
    })
  })
}

// The saved model lists' models, looked up once in the background (their profiles, models.dev's word),
// a few hundred at a time so the page isn't held up: then the Providers page loads at once.
function warm() {
  const all = Object.entries(readLists()).flatMap(([name, l]) => (l.models ?? []).map((id) => [name, l.baseUrl, id]))
  const step = (i) => {
    for (const [name, baseUrl, id] of all.slice(i, i + 300)) {
      loadProfile(new Client({ baseUrl, model: id }))
      limitsOf(name, baseUrl, id)
    }
    if (i + 300 < all.length) setImmediate(() => step(i + 300))
  }
  step(0)
}

// --- Import & export: settings taken to another machine ---
// A file: { heartcode: 'settings', version: 1, from (HeartCode's version), at, parts…, keys (whether
// keys are in it) }. Parts: providers (CLIs too), models (the list in order, when one fails, the
// helpers, models' abilities set by hand), mcp (servers), skills (your own, their files), prompts
// (your changes to HeartCode's prompts). Without keys: no provider key, no MCP server's env or headers.
export const EXPORT_PARTS = ['providers', 'models', 'mcp', 'skills', 'prompts', 'tests', 'profiles', 'records', 'lists']
// What a model's profile holds that was learned or set here (not what models.dev says, which each device looks up itself)
const BASE_KEYS = new Set(['version', 'model', 'baseUrl', 'known', 'at', 'usage', 'contextGuessed'])
const learnedOf = (p) => {
  const o = Object.fromEntries(Object.entries(p).filter(([k, v]) => !BASE_KEYS.has(k) && !(k === 'source' && (v === 'assumed' || v === 'models.dev')) && !(k === 'context' && p.contextGuessed)))
  return Object.keys(o).length ? o : null
}
// A profile learned elsewhere merged into this one: what's here stays unless the other is newer (by its time)
const newerAt = (a, b) => (b?.at ?? 0) > (a?.at ?? 0)
export function mergeLearned(here, theirs) {
  const out = { ...theirs, ...here }
  const num = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : (a ?? b))
  if (theirs.source === 'you' && here.source !== 'you') out.source = 'you' // set by hand there: set here too
  if (here.contextGuessed && theirs.context) (out.context = theirs.context), delete out.contextGuessed // measured there, a guess here
  if (theirs.set) out.set = { ...theirs.set, ...here.set }
  if (theirs.quirks) out.quirks = Object.fromEntries([...new Set([...Object.keys(theirs.quirks), ...Object.keys(here.quirks ?? {})])].map((q) => [q, num(here.quirks?.[q], theirs.quirks[q])])) // a quirk's time: the later
  if (theirs.imageTest && here.imageTest) out.imageTest = newerAt(here.imageTest, theirs.imageTest) ? theirs.imageTest : here.imageTest
  if (theirs.inputLimitAt > (here.inputLimitAt ?? 0)) Object.assign(out, { inputLimit: theirs.inputLimit, inputLimitAt: theirs.inputLimitAt })
  return out
}
// A test result per model ("provider/model"), a file's merged into the results: the newer (by its time) stays
export function mergeTests(tests, theirs, cfg) {
  let n = 0
  for (const [k, r] of Object.entries(theirs ?? {})) {
    if (!r || typeof r !== 'object' || !cfg.providers[k.slice(0, k.indexOf('/'))]) continue
    if (!tests[k] || (r.at ?? 0) > (tests[k].at ?? 0)) (tests[k] = r), n++
  }
  return n
}
const listOf = (cfg) => [...(cfg.providers[cfg.provider] && cfg.model ? [{ provider: cfg.provider, model: cfg.model }] : []), ...rotationOf(cfg).then]
const profileClient = (cfg, t) => cfg.providers[t.provider] && new Client({ baseUrl: cfg.providers[t.provider].baseUrl, model: t.model })
// a folder's text files, by their path in it (a skill's); nothing big or binary
function filesOf(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) filesOf(f, base, out)
    else if (e.isFile() && fs.statSync(f).size < 2_000_000) {
      const text = fs.readFileSync(f, 'utf8')
      if (!text.includes('\u0000')) out[path.relative(base, f).split(path.sep).join('/')] = text
    }
  }
  return out
}
export function exportSettings(cfg, parts, keys, tests = {}) {
  const want = new Set(parts.filter((p) => EXPORT_PARTS.includes(p)))
  if (!want.size) throw new Error('pick at least one part to export')
  const out = { heartcode: 'settings', version: 1, from: VERSION, at: new Date().toISOString(), keys: Boolean(keys) }
  if (want.has('providers')) out.providers = Object.fromEntries(Object.entries(cfg.providers).filter(([n]) => n !== cfg.adhoc).map(([n, p]) => [n, { baseUrl: p.baseUrl, ...(keys && p.apiKey && { apiKey: p.apiKey }), ...(p.off && { off: true }), ...(p.list === false && { list: false }), ...(p.models?.length && { models: p.models }) }]))
  if (want.has('models')) {
    const list = listOf(cfg)
    const { then, ...rotation } = rotationOf(cfg)
    const profiles = {}
    for (const t of list) {
      const c = profileClient(cfg, t)
      const p = c && loadProfile(c)
      if (p?.source === 'you' && p.set && Object.keys(p.set).length) profiles[`${t.provider}/${t.model}`] = p.set // set by hand (not a CLI's own)
    }
    out.models = { list, rotation, ...(Number(cfg.testTimeout) > 0 && { testTimeout: Number(cfg.testTimeout) }), ...(cfg.helpers && { helpers: cfg.helpers }), ...(cfg.helpersAuto && { helpersAuto: true }), ...(Object.keys(profiles).length && { profiles }) }
  }
  const mine = new Set(Object.keys(cfg.providers).filter((n) => n !== cfg.adhoc))
  if (want.has('tests')) out.tests = Object.fromEntries(Object.entries(tests).filter(([k]) => mine.has(k.slice(0, k.indexOf('/')))))
  if (want.has('records')) out.records = Object.fromEntries(Object.entries(allRecords()).filter(([k]) => mine.has(k.slice(0, k.indexOf('/')))))
  if (want.has('lists')) out.lists = Object.fromEntries(Object.entries(readLists()).filter(([n, l]) => mine.has(n) && l.models?.length).map(([n, l]) => [n, { v: l.v, at: l.at, models: l.models, details: l.details }]))
  if (want.has('profiles')) {
    out.profiles = {} // "provider/model" → what was learned or set (tested abilities, quirks, a measured window…)
    for (const name of mine) {
      const p = cfg.providers[name]
      const ids = new Set([...(p.models ?? []), ...(readLists()[name]?.models ?? []), ...listOf(cfg).filter((t) => t.provider === name).map((t) => t.model)])
      for (const id of ids) {
        const pr = profileClient(cfg, { provider: name, model: id }) && loadProfile(profileClient(cfg, { provider: name, model: id }))
        const l = pr && learnedOf(pr)
        if (l) out.profiles[`${name}/${id}`] = l
      }
    }
  }
  if (want.has('mcp')) {
    const servers = readJson(path.join(HOME, 'mcp.json'), {})?.mcpServers ?? {}
    out.mcp = Object.fromEntries(Object.entries(servers).map(([n, sv]) => { const { env, headers, ...rest } = sv; return [n, keys ? sv : rest] }))
  }
  if (want.has('skills')) {
    const dir = skillsDir()
    out.skills = {}
    for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      if (e.isDirectory()) out.skills[e.name] = filesOf(path.join(dir, e.name))
      else if (e.name.endsWith('.md')) out.skills[e.name.slice(0, -3)] = { 'SKILL.md': fs.readFileSync(path.join(dir, e.name), 'utf8'), single: true }
    }
  }
  if (want.has('prompts')) {
    out.prompts = {}
    for (const file of PROMPT_FILES) if (fs.existsSync(ownPrompts(file))) out.prompts[file] = Object.fromEntries(sections(fs.readFileSync(ownPrompts(file), 'utf8')))
  }
  return out
}
// Merged in: what the file has is added, or updates the one of the same name; nothing of yours goes.
// A coding CLI not installed here comes in switched off (switching it on asks to install it first).
// { providers, models, skipped, cliOff: [names], mcp, skills, prompts }: what was taken in.
// A key from a file that can be taken in: a real value, not empty and not one of the page's masked ones (sk-a…b1c2)
const realKey = (v) => typeof v === 'string' && v.trim() && !v.includes('…') && !/^\*+$/.test(v.trim())
// The secrets in a settings file: providers' API keys, MCP servers' env and header values
export function keysIn(data) {
  const n = (o) => Object.values(o && typeof o === 'object' ? o : {}).filter(realKey).length
  return Object.values(data?.providers ?? {}).filter((p) => realKey(p?.apiKey)).length + Object.values(data?.mcp ?? {}).reduce((t, sv) => t + n(sv?.env) + n(sv?.headers), 0)
}
// keys: take in the file's keys too (never an empty or masked one over what's here); else they are left out and yours stay
export function importSettings(cfg, data, parts, keys = false) { // (tests: merged by the caller, which holds them)
  if (data?.heartcode !== 'settings') throw new Error("that isn't a HeartCode settings file")
  const want = new Set(parts.filter((p) => EXPORT_PARTS.includes(p) && data[p]))
  if (!want.size) throw new Error('pick at least one part that the file has')
  const report = { cliOff: [], keys: 0 }
  if (want.has('providers')) {
    report.providers = 0
    for (const [raw, p] of Object.entries(data.providers ?? {})) {
      const name = safeName(raw)
      if (!name || typeof p?.baseUrl !== 'string') continue
      const id = cliOf(p.baseUrl)
      if (/^cli:/i.test(p.baseUrl) && !id) continue // a CLI this HeartCode doesn't know
      const had = cfg.providers[name] ?? {}
      if (keys && realKey(p.apiKey)) report.keys++
      const next = { ...had, baseUrl: p.baseUrl.replace(/\/+$/, ''), ...(keys && realKey(p.apiKey) && { apiKey: p.apiKey.trim() }) }
      const models = [...new Set([...(had.models ?? []), ...(Array.isArray(p.models) ? p.models.map(String) : [])])]
      if (models.length) next.models = models
      if (p.list === false) next.list = false
      if (p.off) next.off = true
      if (id && !onPath(CLIS[id].bin)) (next.off = true), report.cliOff.push(name)
      cfg.providers[name] = next
      forgetList(name)
      report.providers++
    }
  }
  if (want.has('models')) {
    const m = data.models
    const mine = listOf(cfg)
    const had = new Set(mine.map((t) => `${t.provider}/${t.model}`))
    const add = (Array.isArray(m.list) ? m.list : []).map((t) => ({ provider: safeName(t?.provider), model: String(t?.model ?? '').trim() })).filter((t) => t.model && cfg.providers[t.provider] && !had.has(`${t.provider}/${t.model}`) && had.add(`${t.provider}/${t.model}`))
    report.skipped = (Array.isArray(m.list) ? m.list : []).filter((t) => !cfg.providers[safeName(t?.provider)]).length // their provider isn't here (not in the file, or not imported)
    const all = [...mine, ...add]
    if (all.length) {
      const opts = mine.length ? rotationOf(cfg) : { ...rotationOf(cfg), ...Object.fromEntries(Object.entries(m.rotation ?? {}).filter(([k, v]) => (k === 'retries' ? Number.isInteger(v) && v >= 1 && v <= 20 : ROTATION[k]?.includes(v)))) } // yours kept when you had a list
      Object.assign(cfg, { provider: all[0].provider, model: all[0].model, rotation: { on: opts.on, retries: opts.retries, next: opts.next, then: all.slice(1) } })
    }
    report.models = add.length
    if (Number.isFinite(m.testTimeout) && m.testTimeout > 0 && m.testTimeout <= 600) cfg.testTimeout = m.testTimeout // the tests' wait, as on the other device
    if (m.helpers && typeof m.helpers === 'object') cfg.helpers = helpersOf({ ...m.helpers, ...cfg.helpers })
    if (m.helpersAuto && !cfg.helpers) cfg.helpersAuto = true
    for (const [k, set] of Object.entries(m.profiles ?? {})) {
      const t = { provider: k.slice(0, k.indexOf('/')), model: k.slice(k.indexOf('/') + 1) }
      const c = profileClient(cfg, t)
      if (!c || !set || typeof set !== 'object') continue
      const p = loadProfile(c) ?? profileFrom(c, limitsOf(t.provider, c.baseUrl, t.model))
      if (p.source !== 'you' && p.source !== 'cli') writeJson(profilePath(c), { ...p, set, source: 'you' }), (report.set = (report.set ?? 0) + 1) // yours set by hand stay; a CLI's are its own
    }
  }
  if (want.has('records')) report.records = mergeRecords(Object.fromEntries(Object.entries(data.records ?? {}).filter(([k]) => cfg.providers[k.slice(0, k.indexOf('/'))])))
  if (want.has('lists')) {
    report.lists = 0
    const all = { ...readLists() }
    for (const [name, l] of Object.entries(data.lists ?? {})) {
      if (!cfg.providers[name] || !Array.isArray(l?.models) || !l.models.length || all[name]?.models?.length) continue // here already: kept
      all[name] = { v: l.v, baseUrl: cfg.providers[name].baseUrl, at: l.at, models: l.models.map(String), details: l.details ?? {} }
      report.lists++
    }
    if (report.lists) writeJson(LISTS, all)
  }
  if (want.has('profiles')) {
    report.profiles = 0
    for (const [k, learned] of Object.entries(data.profiles ?? {})) {
      const t = { provider: k.slice(0, k.indexOf('/')), model: k.slice(k.indexOf('/') + 1) }
      const c = profileClient(cfg, t)
      if (!c || !learned || typeof learned !== 'object' || /^cli:/i.test(cfg.providers[t.provider].baseUrl)) continue
      const here = loadProfile(c)
      const base = here ?? profileFrom(c, limitsOf(t.provider, c.baseUrl, t.model))
      writeJson(profilePath(c), mergeLearned(base, learned))
      report.profiles++
    }
  }
  if (want.has('mcp')) {
    const file = path.join(HOME, 'mcp.json')
    const now = readJson(file, {}) ?? {}
    const servers = { ...now.mcpServers }
    report.mcp = 0
    for (const [n, sv] of Object.entries(data.mcp ?? {})) {
      if (!(sv && typeof sv === 'object' && (sv.command || sv.url))) continue
      const { env, headers, ...rest } = sv
      const secret = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => realKey(v)))
      const e = keys ? secret(env) : {}
      const hd = keys ? secret(headers) : {}
      const had = servers[n] ?? {}
      report.keys += Object.keys(e).length + Object.keys(hd).length
      servers[n] = { ...had, ...rest, ...((Object.keys(e).length || had.env) && { env: { ...had.env, ...e } }), ...((Object.keys(hd).length || had.headers) && { headers: { ...had.headers, ...hd } }) }
      report.mcp++
    }
    writeJson(file, { ...now, mcpServers: servers })
  }
  if (want.has('skills')) {
    report.skills = 0
    for (const [raw, files] of Object.entries(data.skills ?? {})) {
      const name = safeName(raw)
      if (!name || !files || typeof files !== 'object') continue
      let wrote = 0
      if (files.single) {
        fs.mkdirSync(skillsDir(), { recursive: true })
        fs.writeFileSync(path.join(skillsDir(), `${name}.md`), String(files['SKILL.md'] ?? ''))
        wrote++
      } else {
        const dir = path.join(skillsDir(), name)
        for (const [rel, text] of Object.entries(files)) {
          const to = path.resolve(dir, rel)
          if (!to.startsWith(dir + path.sep) || typeof text !== 'string') continue // nothing outside its folder
          fs.mkdirSync(path.dirname(to), { recursive: true })
          fs.writeFileSync(to, text)
          wrote++
        }
      }
      if (wrote) report.skills++
    }
  }
  if (want.has('prompts')) {
    report.prompts = 0
    for (const [file, secs] of Object.entries(data.prompts ?? {})) {
      if (!PROMPT_FILES.includes(file) || !secs || typeof secs !== 'object') continue
      for (const [name, text] of Object.entries(secs)) if (typeof text === 'string') setPrompt(file, name, text), report.prompts++
    }
  }
  return report
}

// The settings one value sets (the settings page's General, and the model's manage tool when asked):
// name → [what it takes, what it does]. The others (providers, models, MCP, hooks, keys, the status
// bar, logs, Telegram, notifications) have pages of their own.
export const SETTING_INFO = {
  permissions: ['all, commands, ask or plan (plan only for this session: Shift+Tab)', 'what runs without asking'],
  permissionSwitches: ['an object like {"web": "ask", "shell": "allow"}: edit, readonly, shell, web, mcp (allow or ask), {} for the level\'s own', 'what is asked about on top of the permission level, for every project'],
  effort: [EFFORTS.join(', '), 'how hard a thinking model thinks (default: low)'],
  theme: [Object.keys(THEMES).join(', '), 'the colors'],
  context: ['a number of tokens, or empty for what the model says', "the context window, whatever the model's profile says"],
  replyStart: [`seconds, ${SPEED_LIMITS.replyStart.join(' to ')}`, "Give up: a model that hasn't started its reply by then failed (the next one takes over)"],
  replyIdle: [`seconds, ${SPEED_LIMITS.replyIdle.join(' to ')}`, 'Stalled: a reply that stops sending for this long failed'],
  levelRanges: ['three whole numbers 0 to 100 in steps of 5, each above the last, like [35, 60, 80]; empty for those', 'Level ranges: where Everyday, Build and Expert start on a model\'s score (0 to 100); Quick is below the first, Unrated is for the models no ranking knows'],
  testTimeout: ['seconds, 1 to 600', "Tests wait: how long a model's test on the settings page waits for its answer"],
  logDetail: [DETAILS.join(' or '), "how much of each request the requests log keeps"],
  logDays: ['days, 1 to 3650', 'how long logs are kept'],
  ...Object.fromEntries(Object.entries(TOGGLES).map(([k, d]) => [k, ['on or off', d]])),
}

// One setting checked and set in cfg (not saved). Throws what's wrong. Returns notes: other settings
// moved to fit (Give up, Stalled).
export function setSetting(cfg, name, value) {
  if (name === 'permissions' && !PERMISSIONS.some(([p]) => p === value)) throw new Error('permissions: all, commands, ask or plan')
  if (name === 'permissions' && value === 'plan') throw new Error("HeartCode doesn't start in plan mode (Shift+Tab gets there)")
  if (name === 'permissionSwitches') value = checkSwitches(value)
  if (name === 'effort' && !EFFORTS.includes(value)) throw new Error(`effort: ${EFFORTS.join(', ')}`)
  if (name === 'theme' && !THEMES[value]) throw new Error(`theme: ${Object.keys(THEMES).join(', ')}`)
  if (name === 'context' && value !== null && !(Number(value) > 0)) throw new Error('context: a number of tokens, or empty for what the model says')
  if (name in TOGGLES && typeof value !== 'boolean') throw new Error(`${name}: on or off`)
  if (name === 'logDays' && !(Number.isInteger(value) && value >= 1 && value <= 3650)) throw new Error('logDays: a whole number of days, 1 to 3650')
  if (name === 'logDetail' && !DETAILS.includes(value)) throw new Error(`logDetail: ${DETAILS.join(' or ')}`)
  if (name === 'testTimeout' && !(Number.isInteger(value) && value >= 1 && value <= 600)) throw new Error('test timeout: a whole number of seconds, 1 to 600')
  if (name in SPEED_LIMITS && !(Number.isInteger(value) && value >= SPEED_LIMITS[name][0] && value <= SPEED_LIMITS[name][1])) throw new Error(`${name}: a whole number, ${SPEED_LIMITS[name][0]} to ${SPEED_LIMITS[name][1]}`)
  if (name === 'levelRanges' && value !== null && !validRanges(value)) throw new Error('levelRanges: three whole numbers from 0 to 100, in steps of 5, each above the one before (like 35, 60, 80)')
  if (!(name in SETTING_INFO)) throw new Error(`no setting "${name}"`)
  cfg[name] = (name === 'effort' && value === 'default') || (name === 'levelRanges' && (value === null || String(value) === String(DEFAULT_RANGES))) || (name === 'permissionSwitches' && !Object.keys(value).length) ? undefined : name === 'context' ? (value === null ? undefined : Number(value)) : value
  const notes = ['replyStart', 'replyIdle', 'testTimeout'].includes(name) ? fitTimes(cfg, name) : [] // the others moved to fit
  if (name === 'logDetail') useRequestLog(cfg) // from the next request (a running HeartCode takes it in too: applySettings)
  if (name === 'logDays') pruneLogs(value) // older ones go now
  return notes
}

// A small PNG of one colour (64x64, RGB), built here: signature, IHDR, IDAT (zlib), IEND, each with its CRC32.
export function solidPng([r, g, b], size = 64) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0), ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8, ihdr[9] = 2 // 8 bits, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]) // filter 0, then the pixels
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}
// A test's answer, judged: asked to reply with just "OK", a model that answered with an error as its
// text (a provider's "not enough credits", a CLI's "Model … is not available") or with something else
// altogether (an image link, a safety verdict, a persona's greeting) doesn't work for HeartCode,
// though the request went through. OK with more around it (thinking written into the answer) works.
const SAID_ERROR = /\b(error|exception|execution failed|not available|unavailable|not supported|insufficient|not enough credits|enough credits|top ?up|upgrade your plan|recharg\w*|quota|rate.?limit\w*|unauthori[sz]ed|forbidden|invalid (api )?key|access denied|not allowed|exceeded|billing|payment required)\b/i
export function judged(r) {
  if (!r?.ok || typeof r.reply !== 'string') return r
  const text = r.reply.trim()
  if (/^\W*ok(ay)?\W*$/i.test(text)) return r
  if (SAID_ERROR.test(text)) return { ...r, ok: false, kind: 'said-error', error: `it answered with an error: "${clip(text.replace(/\s+/g, ' '), 160)}"` }
  if (!/\bok(ay)?\b/i.test(text)) return { ...r, ok: false, kind: 'off-task', error: `it didn't answer the question (asked to reply "OK"): "${clip(text.replace(/\s+/g, ' '), 160)}"` }
  return r
}

// This machine's IPv4 addresses on its networks (Wi-Fi, Ethernet, a VPN), not the loopback one
const addresses = () => Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address)

// What a model costs at this provider, per million tokens, as its own model list says: { input,
// output } (either may be missing), or undefined. Not models.dev's: the same model costs differently
// at different providers. The forms lists use: pricing.prompt/completion (per token, OpenRouter's);
// pricing.input/output with a unit (per million when it says so; no unit: per token when it's that
// small); input_price/output_price (per token); pricepermilliontokens (in cents: api.airforce's 88
// is its own 880000 micro-dollars); Cloudflare's properties ("per M input tokens"); only a free
// tier (is_free, free: true, billing_mode "free", or a tier named free when nothing else is said: a list's "free tier" with a price
// is a plan that may use it, not a model that costs nothing).
const cfPrice = (m, unit) => (Array.isArray(m.properties) ? m.properties.find((p) => p?.property_id === 'price')?.value?.find?.((v) => unit.test(v?.unit ?? ''))?.price : undefined)
export function listedPrice(m) {
  const num = (x) => (x === null || x === undefined || x === '' || !(Number(x) >= 0) ? undefined : Number(x)) // -1: varies (a router's "auto")
  const pr = m.pricing && typeof m.pricing === 'object' && !Array.isArray(m.pricing) ? m.pricing : {}
  const unit = (x) => (pr.unit ? (/1m|million/i.test(pr.unit) ? 1 : 1e6) : x < 0.001 ? 1e6 : 1)
  for (const [i, o, k] of [
    [num(pr.prompt), num(pr.completion), () => 1e6],
    [num(pr.input), num(pr.output), unit],
    [num(m.input_price), num(m.output_price), () => 1e6],
    [num(m.pricepermilliontokens), num(m.output_pricepermilliontokens), () => 0.01],
    [num(cfPrice(m, /^per M input tokens$/i)), num(cfPrice(m, /^per M output tokens$/i)), () => 1],
    [num(m.cost?.text?.input?.price ?? m.cost?.input), num(m.cost?.text?.output?.price ?? m.cost?.output), () => 1], // opencode Zen and models.dev-shaped lists: $ per million
  ]) {
    if (i === undefined && o === undefined) continue
    const per = (x) => (x === undefined ? undefined : Number((x * k(x)).toPrecision(6)))
    return { input: per(i), output: per(o) }
  }
  if (m.is_free === true || m.free === true || m.billing_mode === 'free' || m.tier === 'free' || m.access_tier === 'free') return { input: 0, output: 0 }
}

function removeSkill(name) {
  const dir = path.join(skillsDir(), safeName(name))
  const file = path.join(skillsDir(), `${safeName(name)}.md`)
  for (const f of [dir, file]) if (safeName(name) && fs.existsSync(f)) return fs.rmSync(f, { recursive: true, force: true }), true
  return false
}
