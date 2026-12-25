import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HOME = process.env.HEART_HOME || path.join(os.homedir(), '.heart')
export const CONFIG_FILE = path.join(HOME, 'config.json')
// --temp (bin/heart.js): HOME is a throwaway folder, deleted after the run, and nothing is kept
// anywhere else either: the project's own HeartCode folders are copies in it (projectDir)
export const TEMP = process.env.HEART_TEMP === '1'

// The project's .heartcode/<what> (research, memory). In a --temp run, a copy in the throwaway
// folder instead: what the project has is read, what the run adds goes with the folder.
// A name kept out of git by the .gitignore in dir (added once; the file made when there's none)
export function outOfGit(dir, name) {
  const file = path.join(dir, '.gitignore')
  try {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (text.split(/\r?\n/).includes(name)) return
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${name}\n`)
  } catch {} // read-only: it shows in git status, nothing worse
}

export function projectDir(root, what) {
  const real = path.join(root, '.heartcode', what)
  if (!TEMP) return real
  const dir = path.join(HOME, 'projects', path.resolve(root).replace(/[^\w.-]+/g, '_'), what)
  if (!fs.existsSync(dir)) fs.existsSync(real) ? fs.cpSync(real, dir, { recursive: true }) : fs.mkdirSync(dir, { recursive: true })
  return dir
}

// The secrets HeartCode keeps (providers' API keys, the Telegram bot's token, HEART_API_KEY or OPENAI_API_KEY): never
// shown to a model. A tool's result has each one replaced (a config file read, an env printed, a log).
let secretsSeen = { at: -1, list: [] }
export function secrets() {
  let at = 0
  try {
    at = fs.statSync(CONFIG_FILE).mtimeMs
  } catch {}
  if (at !== secretsSeen.at) {
    const c = readJson(CONFIG_FILE, {})
    const keys = [...Object.values(c.providers ?? {}).map((p) => p?.apiKey), c.telegram?.token]
    secretsSeen = { at, list: keys }
  }
  return [...secretsSeen.list, process.env.HEART_API_KEY, process.env.OPENAI_API_KEY].filter((k) => typeof k === 'string' && k.length >= 8)
}
export const hideSecrets = (text) => secrets().reduce((t, k) => t.split(k).join('[an API key, hidden]'), text)

const SETTINGS = ['context', 'effort', 'permissions', 'permissionSwitches', 'autoCompact', 'director', 'theme', 'format', 'lsp', 'voice', 'queue', 'rotation', 'statusBar', 'log', 'logRequests', 'logDetail', 'logDays', 'telegram', 'search', 'testTimeout', 'updateCheck', 'logs', 'replyStart', 'replyIdle', 'mouse', 'showThinking', 'helpers', 'helpersAuto', 'trackRecord', 'alerts', 'levelRanges', 'picks', 'browserMute']
// How long a reply may take (the settings page's Your models), in seconds, with the defaults:
// replyStart: a reply must start within it, else that model failed; replyIdle: a reply that stops
// sending for it is stalled.
export function speedOf(cfg) {
  const sec = (v, d, min, max) => (Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : d)
  // HEART_REPLY_START / HEART_REPLY_IDLE (seconds, may be a fraction): tests only, to make a hang short
  const env = (k) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : null)
  return { replyStart: env('HEART_REPLY_START') ?? sec(cfg.replyStart, 60, 5, 600), replyIdle: env('HEART_REPLY_IDLE') ?? sec(cfg.replyIdle, 60, 10, 1800) }
}
// A model test's wait (seconds): the one set, else 60, never less than Give up's (a test that waits less
// would call a model broken that a task still waits for)
export const testWaitOf = (cfg) => (Number(cfg.testTimeout) > 0 ? Number(cfg.testTimeout) : Math.max(60, speedOf(cfg).replyStart))

// The time limits that depend on one another, kept from contradicting: a reply that has started may go
// quiet at least as long as a model gets to start answering (Stalled ≥ Give up: a pause mid-reply has
// the same causes as a slow start, a queue or thinking that isn't sent). Tests wait is the tests' own. The one just set (changed) stays; the other moves to fit. Returns
// what moved and why, for the page to say.
export function fitTimes(cfg, changed) {
  const notes = []
  const { replyStart: start, replyIdle: idle } = speedOf(cfg)
  const [sLo] = SPEED_LIMITS.replyStart
  if (changed === 'replyStart') {
    if (idle < start) (cfg.replyIdle = start), notes.push({ name: 'replyIdle', text: `Stalled raised to ${start} s too: a reply that has started may go quiet at least as long as a model gets to start` })
  } else if (changed === 'replyIdle') {
    if (start > idle) (cfg.replyStart = Math.max(sLo, idle)), notes.push({ name: 'replyStart', text: `Give up lowered to ${cfg.replyStart} s too: a model can't get longer to start than a started reply may go quiet` })
  } // Tests wait is the tests' own: a short one doesn't shorten how long real work waits for a model
  return notes
}

// What a helper can be picked for (Your models' pills): [its label there, what #1 is told it's good at,
// what the pill covers (its tooltip)]
export const HELPER_JOBS = {
  ui: ['UI & visuals', 'websites, app screens, games, animation, 3D, charts', 'Websites and landing pages, app screens, games and animation, 3D, charts and SVG: anything people look at.'],
  code: ['Code & logic', 'backend, APIs, scripts, automation, fixing bugs, tests, reviewing changes', 'Backend and APIs, scripts and automation, fixing bugs, tests and refactoring. Reviews of the work go to these first, then to the other models.'],
  hard: ['Big & hard', 'hard thinking, planning, long tasks with many steps, huge files', 'Planning and architecture, tricky logic, long tasks with many steps, huge files or whole folders.'],
  quick: ['Quick & cheap', 'small jobs: searching and reading code, lookups, small edits', 'Searching and reading code, looking things up, small edits: simple jobs, on a model that answered fast.'],
}
// a helper's jobs as saved, in today's names (picks from before the four: search, research → quick, review → code)
const WAS = { search: 'quick', research: 'quick', review: 'code' }
// none left (only names it doesn't know): not a helper
export const jobsOf = (jobs) => (Array.isArray(jobs) ? ((l) => (l.length ? l : undefined))([...new Set(jobs.map((j) => WAS[j] ?? j).filter((j) => HELPER_JOBS[j]))]) : undefined)
export const helpersOf = (map) => Object.fromEntries(Object.entries(map ?? {}).map(([k, jobs]) => [k, jobsOf(jobs)]).filter(([, jobs]) => jobs))
export const SPEED_LIMITS = { replyStart: [5, 600], replyIdle: [10, 1800] }

const LOCAL_NAMES = { 11434: 'ollama', 1234: 'lmstudio', 8080: 'llamacpp' }

export function readJson(file, fallback) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    // a file that parses but is not what's expected there (null, a number, a list for a map): the fallback, as for a broken one
    if (fallback && typeof fallback === 'object') return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(fallback) ? v : fallback
    return v ?? fallback
  } catch {
    return fallback
  }
}

// HeartCode's version, from package.json (npm version changes it there).
export const VERSION = readJson(fileURLToPath(new URL('../package.json', import.meta.url)), {}).version ?? '0.0.0'

// A config file the user writes (hooks.json, mcp.json): one that doesn't parse is skipped, but
// said (takeConfigErrors, shown before the next message), never silently ignored.
const configErrors = new Map() // file → { message, stamp, shown }
export function readConfig(file, fallback) {
  if (!file || !fs.existsSync(file)) return fallback
  const text = fs.readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch (e) {
    const stamp = fs.statSync(file).mtimeMs
    if (configErrors.get(file)?.stamp !== stamp) configErrors.set(file, { message: `${file} isn't valid JSON (${e.message}); it's skipped until it's fixed`, stamp, shown: false })
    return fallback
  }
}
export function takeConfigErrors() {
  const out = [...configErrors.values()].filter((e) => !e.shown)
  for (const e of out) e.shown = true
  return out.map((e) => e.message)
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
}

// A short name for a URL: https://api.groq.com/openai/v1 → groq, https://proxy.dev/groq → groq.
export function providerName(url) {
  const u = new URL(url)
  if (/^(localhost|127\.|0\.0\.0\.0)/.test(u.hostname)) return LOCAL_NAMES[u.port] ?? `local-${u.port || 80}`
  const seg = u.pathname.split('/').filter((s) => s && !/^(v\d+\w*|api|openai)$/i.test(s)).pop()
  if (seg) return seg.toLowerCase()
  const parts = u.hostname.split('.').filter((p) => !['api', 'www', 'integrate', 'generativelanguage'].includes(p))
  return (parts.length > 1 ? parts.at(-2) : parts[0]) || u.hostname
}

// The model list never holds a model twice (the #1 again further down, or one twice): the first
// stays. On what's read and what's written, whoever changed the #1 or the list.
function oneEach(c) {
  if (!Array.isArray(c?.rotation?.then)) return c
  const seen = new Set(c.model ? [`${c.provider}/${c.model}`] : [])
  const then = c.rotation.then.filter((t) => !seen.has(`${t?.provider}/${t?.model}`) && seen.add(`${t?.provider}/${t?.model}`))
  if (then.length !== c.rotation.then.length) c.rotation = { ...c.rotation, then }
  return c
}

// A helper's mark (config.json "helpers": 'provider/model' → what it's picked for) is kept only for a model in your
// list: a model taken off the list left its mark behind for good (3,300 marks for a list of 148 made the file
// 261 KB, read at every start and save). The marks of the models in the list stay as they are.
export function leanHelpers(c) {
  if (!c?.helpers || typeof c.helpers !== 'object' || Array.isArray(c.helpers)) return c
  const mine = new Set([`${c.provider}/${c.model}`, ...(Array.isArray(c.rotation?.then) ? c.rotation.then : []).map((t) => `${t?.provider}/${t?.model}`)])
  const kept = Object.entries(c.helpers).filter(([k]) => mine.has(k))
  if (kept.length !== Object.keys(c.helpers).length) kept.length ? (c.helpers = Object.fromEntries(kept)) : delete c.helpers
  return c
}
// The marks of models no longer in the list taken out of config.json as it is now (the cleanup after an update).
// Returns the bytes it got smaller by.
export function pruneHelpers() {
  const was = fs.statSync(CONFIG_FILE, { throwIfNoEntry: false })
  const disk = readJson(CONFIG_FILE, null)
  if (!was || !disk?.helpers) return 0
  const before = Object.keys(disk.helpers).length
  leanHelpers(disk)
  if (Object.keys(disk.helpers ?? {}).length === before) return 0
  // written whole (a temp file, renamed), and only if nobody wrote the settings since they were read here (then the
  // next save of the settings prunes them: saveConfig)
  const tmp = `${CONFIG_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(disk, null, 2) + '\n', { mode: 0o600 })
  const now = fs.statSync(CONFIG_FILE, { throwIfNoEntry: false })
  if (!now || now.mtimeMs !== was.mtimeMs || now.size !== was.size) return fs.rmSync(tmp, { force: true }), 0
  fs.renameSync(tmp, CONFIG_FILE)
  return Math.max(0, was.size - fs.statSync(CONFIG_FILE).size)
}
function fromFile() {
  const file = readJson(CONFIG_FILE, {})
  // written by hand or by an older version: a provider that isn't one, or a list entry that is nothing, is left out
  const cfg = { ...file, providers: Object.fromEntries(Object.entries(file.providers ?? {}).filter(([, p]) => p && typeof p === 'object')), adhoc: null }
  if (cfg.rotation?.then !== undefined) cfg.rotation = { ...cfg.rotation, then: [cfg.rotation.then ?? []].flat().filter((t) => t && typeof t === 'object') }
  if (file.baseUrl && !file.providers) {
    // config from before providers existed
    const name = providerName(file.baseUrl)
    cfg.providers[name] = { baseUrl: file.baseUrl, apiKey: file.apiKey }
    cfg.provider = name
  }
  delete cfg.baseUrl
  delete cfg.apiKey
  return cfg
}

// cfg: { providers: {name: {baseUrl, apiKey}}, provider, model, context, adhoc }
// flags > env > ~/.heart/config.json. A URL from flags or env becomes a provider for this run
// only (cfg.adhoc), unless saved.
// The model name that means your list: #1, then the next when one fails (also: no model given;
// "default" is its old name). Any other model given for a run (-m, HEART_MODEL, a URL of its own)
// is that model alone: fixed (--fallback-model adds others after it).
export const AUTO_MODEL = 'auto'
export const isAuto = (m) => m === AUTO_MODEL || m === 'default'

// A model as given (-m, --fallback-model, /model): "provider/model" (as opencode writes it; split at
// the first "/", provider names have none), the older "provider model", or a model of `current`.
export function parseModel(v, providers, current) {
  v = String(v).trim()
  const spaced = /^(\S+)\s+(.+)$/.exec(v)
  if (spaced && providers[spaced[1]]) return { provider: spaced[1], model: spaced[2] }
  const i = v.indexOf('/')
  if (i > 0 && providers[v.slice(0, i)]) return { provider: v.slice(0, i), model: v.slice(i + 1) }
  return { provider: current, model: v }
}

// providers by name, A to Z: every list of them (settings page, `heart providers`, pickers) follows
export const byName = (providers) => Object.fromEntries(Object.entries(providers ?? {}).sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' })))

export function loadConfig(flags = {}) {
  const file = fromFile()
  const cfg = { providers: byName(file.providers), provider: file.provider, model: file.model, adhoc: null }
  for (const k of SETTINGS) cfg[k] = flags[k] ?? file[k]
  oneEach(cfg)
  if (cfg.context) cfg.context = Number(cfg.context)

  const baseUrl = flags.baseUrl || process.env.HEART_BASE_URL || process.env.OPENAI_BASE_URL
  const apiKey = flags.apiKey || process.env.HEART_API_KEY || process.env.OPENAI_API_KEY
  if (baseUrl) {
    const name = providerName(baseUrl)
    cfg.providers[name] = { baseUrl, apiKey }
    if (cfg.provider !== name) cfg.model = undefined
    cfg.provider = name
    cfg.adhoc = name
  } else if (apiKey && cfg.providers[cfg.provider] && !cfg.providers[cfg.provider].apiKey) {
    cfg.providers[cfg.provider].apiKey = apiKey
  }
  const model = flags.model || process.env.HEART_MODEL
  if (model && !isAuto(model)) Object.assign(cfg, parseModel(model, cfg.providers, cfg.provider))
  // -m / an ad-hoc URL pins the chosen model for this run (a session of one): cfg.session, below
  if ((baseUrl || (model && !isAuto(model))) && cfg.providers[cfg.provider] && cfg.model) Object.assign(cfg, { session: [{ provider: cfg.provider, model: cfg.model }], pinned: true }) // pinned: asked for by name, so it runs even if its provider is switched off
  synced(cfg, readJson(CONFIG_FILE, {}))
  return cfg
}

// What a cfg stands for in config.json (the run-only provider and model left out).
function saved(cfg) {
  const providers = byName(cfg.providers)
  if (cfg.adhoc) delete providers[cfg.adhoc]
  // a run-only provider (-u URL) or a model given for this run (-m, cfg.pinned: it's put in
  // cfg.provider/model) isn't saved as the current model: it must not become everyone's #1 on disk.
  // A folder's /select_model set (cfg.session alone) leaves cfg.provider/model as the list's #1, so a
  // new #1 from the settings page is saved.
  const keep = (cfg.adhoc && cfg.provider === cfg.adhoc) || cfg.pinned ? fromFile() : null
  const out = { providers, provider: keep?.provider ?? cfg.provider, model: keep?.model ?? cfg.model }
  for (const k of SETTINGS) if (cfg[k] !== undefined) out[k] = cfg[k]

  return JSON.parse(JSON.stringify(out))
}

// Several HeartCodes (and the settings page in each) keep a copy of the settings. A save writes only
// what this one changed since it last read or wrote the file, onto the file as it is now, and
// takeIn brings in what the others changed: no copy undoes another's change with an old value.
// file: config.json as last read or written here; mine: what each cfg (a tab's own copy too) stood
// for then (a -m model for this run is no change of its own, so a save doesn't write it as #1).
let file = null
const mine = new WeakMap()
// A tab's copy of the settings: it starts from what the one it was copied from stood for, so its
// saves write only its own changes (not its old values over another tab's)
export const track = (copy, from) => (mine.set(copy, mine.get(from) ?? saved(copy)), copy)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const keysOf = (...objs) => [...new Set(objs.flatMap((o) => Object.keys(o ?? {})))]
// config.json's time and size when it was last read or written here: unchanged, it isn't read again (takeIn runs before every request)
let fileAt = ''
const statOf = () => ((st) => (st ? `${st.mtimeMs}:${st.size}` : ''))(fs.statSync(CONFIG_FILE, { throwIfNoEntry: false }))
const synced = (cfg, disk) => ((file = disk), (fileAt = statOf()), mine.set(cfg, saved(cfg)))

export function saveConfig(cfg) {
  const out = saved(cfg)
  const was = mine.get(cfg) ?? {}
  const disk = readJson(CONFIG_FILE, {})
  for (const k of keysOf(out, was)) {
    if (k === 'providers') {
      // provider by provider: a key changed here and a provider added elsewhere both stay
      const ps = { ...disk.providers }
      for (const n of keysOf(out.providers, was.providers)) if (!same(out.providers?.[n], was.providers?.[n])) out.providers?.[n] === undefined ? delete ps[n] : (ps[n] = out.providers[n])
      disk.providers = byName(ps)
    } else if (!same(out[k], was[k])) out[k] === undefined ? delete disk[k] : (disk[k] = out[k])
  }
  oneEach(disk)
  leanHelpers(disk)
  writeJson(CONFIG_FILE, disk)
  synced(cfg, disk)
}

// What others changed in config.json since this run last read or wrote it, into cfg (the run-only
// provider stays). The keys that changed: a running HeartCode applies them (the model list…).
// what a changed key of config.json means to a running HeartCode (applySettings)
export const whatOf = (k) => (['provider', 'model', 'providers'].includes(k) ? 'model' : k === 'rotation' ? 'setting:rotation' : `setting:${k}`)
export function takeIn(cfg) {
  const at = statOf()
  if (at && at === fileAt) return []
  const disk = readJson(CONFIG_FILE, null)
  if (disk && same(disk, file)) fileAt = at
  if (!disk || same(disk, file)) return []
  // doesn't move it (its provider/model stay); everything else is still taken in
  const takes = (k) => k === 'providers' || k === 'provider' || k === 'model' || SETTINGS.includes(k)
  const keys = keysOf(disk, file).filter((k) => takes(k) && !same(disk[k], file?.[k]))
  for (const k of keys) {
    const value = k === 'providers' ? { ...byName(disk.providers), ...(cfg.adhoc && { [cfg.adhoc]: cfg.providers[cfg.adhoc] }) } : disk[k]
    value === undefined ? delete cfg[k] : (cfg[k] = value)
  }
  oneEach(cfg)
  file = disk
  fileAt = at
  mine.set(cfg, saved(cfg))
  return keys
}

// A file's time and size, or a folder's (every file in it), to see that a settings file changed
export const stampOf = (p) => {
  try {
    const st = fs.statSync(p)
    if (!st.isDirectory()) return `${st.mtimeMs}:${st.size}`
    return fs.readdirSync(p, { recursive: true }).sort().map((f) => `${f}=${stampOf(path.join(p, f))}`).join('|')
  } catch {
    return ''
  }
}
// The models' profiles (~/.heart/models: a file per model, thousands of them) aren't looked through for a stamp: that
// was a stat of every one before each request and after each tool call (30 ms with 7,000 files). The model in use
// checks its own file before each request (app.js engine: client.refresh); a change to any of them comes from the
// watcher (app.js watchSettings).
export const UNWALKED = new Set(['models'])
export const settingsStamp = (name) => (UNWALKED.has(name) ? '' : stampOf(path.join(HOME, name)))
