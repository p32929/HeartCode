// Coding CLIs on this machine as providers: Claude Code, CCode, Codex, opencode, the free ones run once
// per message (free-code, Neuron, Omi, Clixad) and the ones that speak the Agent Client Protocol (Kilo,
// SparrowCodes, Copilot, Cursor, Antigravity…). One is added on /settings like any provider, with the
// address cli://<its name> and no key: its models are the CLI's own (marked free or paid as it says),
// tested and put in your list the same way. A CLI is an agent itself, so a message answered by one is
// worked on by it, in this folder, with its own tools and your MCP servers, signed in its own way;
// HeartCode shows its thinking, its steps and its answer, and keeps its session for the next message
// (one it didn't see, from another of your models, is passed on to it first). Anything else asked of it
// (a summary, a test) is one plain question, in a scratch folder, with nothing it may change.
// Install routes, logins, invocations and parsing: from Nibedita (its internal/clis and internal/cli),
// checked against each CLI's --help and real runs.
// ponytail: no images and no effort levels passed to a CLI; Windows' argv limit (~32k) can cut a long
// first message to opencode, Kiro and the run-once ones (the others read it on stdin or over ACP); a
// remote MCP server isn't passed to a CLI that only starts programs (Omi, free-code).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { spawnCmd, onPath, killTree } from './spawn.js'
import { guarded, rely } from './guard.js'
import { log } from './log.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { savedToken } from './oauth.js'

const WIN = process.platform === 'win32'
const ACP_MODE = 'https://agentclientprotocol.com/protocol/session-modes#' // Copilot names its modes so
const npm = (pkg) => ({ cmd: ['npm', 'install', '-g', pkg] })
const uv = (pkg) => [{ cmd: ['uv', 'tool', 'install', pkg] }, { cmd: ['pipx', 'install', pkg] }]
const script = (unix, win) => [unix && { os: 'unix', cmd: ['bash', '-c', `curl -fsSL '${unix}' | bash`], also: ['curl'] }, win && { os: 'win32', cmd: ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm '${win}' | iex`] }].filter(Boolean)

// id → { title, bin, kind, login (signs in, run in a terminal), page, install routes (npm or uv first,
// where it's published there), … }. ACP ones: args (run it as an ACP server), modes (HeartCode's
// permission mode → the session settings that make it ask where HeartCode would: [option or 'mode',
// value]; what it asks, you answer, plan mode only reads), modeEnv (the same in its environment), mcpFlag (takes MCP servers it starts on its command line:
// over ACP it refuses them),
// bypassArgs (no asking, on its command line), modelArgs (a model on the command line, for one whose
// sessions offer none to pick), models (lists them, for one whose sessions don't), extra (more of what
// it says of its models), locked (models its sessions leave out). Run-once ones (kind 'shot'): shot
// (its command and how to read what it prints), full (its headless mode always has full permission).
export const CLIS = {
  claude: { title: 'Claude Code', bin: 'claude', kind: 'claude', login: 'claude', page: 'https://docs.anthropic.com/en/docs/claude-code/setup', install: [npm('@anthropic-ai/claude-code'), ...script('https://claude.ai/install.sh', 'https://claude.ai/install.ps1')] },
  // Claude Code's stream-json, both ways; its plan is connected in it (ctrl+p, Connect provider)
  ccode: { title: 'CCode', bin: 'ccode', kind: 'claude', login: 'ccode', page: 'https://ccode.si/docs/headless', install: [npm('@ccode-si/cli')], models: ccodeModels },
  codex: { title: 'Codex', bin: 'codex', kind: 'codex', login: 'codex login', page: 'https://developers.openai.com/codex/cli', install: [npm('@openai/codex')] },
  // 2.x is @opencode/cli on npm (opencode-ai stopped at 1.x)
  opencode: { title: 'opencode', bin: 'opencode', kind: 'opencode', login: 'opencode auth login', page: 'https://opencode.ai/docs', install: [npm('@opencode/cli'), ...script('https://opencode.ai/v2/install')], models: opencodeModels },
  'free-code': { title: 'free-code', bin: 'free-code', kind: 'shot', login: 'free-code login', page: 'https://free.ai/code/cli/', install: uv('freeai-code'), models: freeCodeModels, shot: freeCodeShot() },
  neuron: { title: 'Neuron', bin: 'neuron', kind: 'shot', login: 'neuron login', page: 'https://zero-x.live/neuron-cli', install: [npm('@zero-x.live/neuron')], models: neuronModels, shot: neuronShot() },
  omi: { title: 'Omi', bin: 'omi', kind: 'shot', login: 'omi login', page: 'https://cli.builditomi.com/docs', install: [npm('@builditomi/cli')], models: omiModels, shot: omiShot() },
  // the p32929/Clixad-pow fork: headless -p with every tool, beside the npm clixad (its login shared)
  clixad: { title: 'Clixad', bin: 'clixad-pow', kind: 'shot', full: true, login: 'clixad-pow login', page: 'https://github.com/p32929/Clixad-pow', install: [npm('https://github.com/p32929/Clixad-pow/archive/refs/heads/main.tar.gz')], models: clixadModels, shot: clixadShot() },
  kilo: { title: 'Kilo Code', bin: 'kilo', kind: 'acp', args: ['acp'], login: 'kilo auth login', page: 'https://kilo.ai/docs/cli', install: [npm('@kilocode/cli')], modes: { all: [['mode', 'code']], commands: [['mode', 'code']], ask: [['mode', 'code']], plan: [['mode', 'plan']] }, modeEnv: askEnv('KILO_CONFIG_CONTENT'), extra: () => verboseModels('kilo') },
  // opencode underneath too, like Kilo
  sparrowcodes: { title: 'SparrowCodes', bin: 'sparrowcodes', kind: 'acp', args: ['acp'], login: 'sparrowcodes auth login', page: 'https://sparrowcodes.com/cli', install: [npm('sparrowcodes'), ...script('https://sparrowcodes.com/install', 'https://sparrowcodes.com/install.ps1')], modes: { all: [['mode', 'code']], commands: [['mode', 'code']], ask: [['mode', 'code']], plan: [['mode', 'plan']] }, modeEnv: askEnv('SPARROWCODES_CONFIG_CONTENT') },
  agy: { title: 'Antigravity', bin: 'agy', kind: 'acp', args: ['acp'], login: 'agy acp --login', page: 'https://antigravity.google/docs/cli/install', install: script('https://antigravity.google/cli/install.sh', 'https://antigravity.google/cli/install.ps1'), bypassArgs: ['--dangerously-skip-permissions'], modes: { all: [['mode', 'auto']], commands: [['mode', 'accept-edits']], ask: [['mode', 'default']], plan: [['mode', 'plan']] } },
  'kiro-cli': { title: 'Kiro', bin: 'kiro-cli', kind: 'acp', args: ['acp'], login: 'kiro-cli login', page: 'https://kiro.dev/docs/cli/installation/', install: script('https://cli.kiro.dev/install', 'https://cli.kiro.dev/install.ps1'), modes: { all: [['autopilot', 'on'], ['mode', 'vibe']], commands: [['autopilot', 'off'], ['mode', 'vibe']], ask: [['autopilot', 'off'], ['mode', 'vibe']], plan: [['autopilot', 'off'], ['mode', 'plan']] }, modelArgs: (m) => (m && m !== 'auto' ? ['--model', m] : []), models: kiroModels },
  copilot: { title: 'GitHub Copilot', bin: 'copilot', kind: 'acp', args: ['--acp', '--no-auto-update'], login: 'copilot login', page: 'https://docs.github.com/copilot/how-tos/copilot-cli', install: [npm('@github/copilot')], bypassArgs: ['--allow-all'], mcpFlag: '--additional-mcp-config', modes: { all: [['allow_all', 'on'], ['mode', `${ACP_MODE}autopilot`]], commands: [['mode', `${ACP_MODE}agent`]], ask: [['mode', `${ACP_MODE}agent`]], plan: [['mode', `${ACP_MODE}plan`]] }, modelArgs: (m) => (m ? ['--model', m] : []), models: copilotModels },
  // its own flags after acp: run every command, load every MCP server, trust the folder, without asking
  'cursor-agent': { title: 'Cursor', bin: 'cursor-agent', kind: 'acp', args: ['acp'], login: 'cursor-agent login', page: 'https://cursor.com/docs/cli/installation', install: script('https://cursor.com/install', 'https://cursor.com/install?win32=true'), bypassArgs: ['--yolo', '--approve-mcps', '--trust'], modes: { all: [['mode', 'agent']], commands: [['mode', 'agent']], ask: [['mode', 'agent']], plan: [['mode', 'plan']] } },
  codebuddy: { title: 'CodeBuddy', bin: 'codebuddy', kind: 'acp', args: ['--acp'], login: 'codebuddy', page: 'https://www.codebuddy.ai/cli', install: [npm('@tencent-ai/codebuddy-code')], modes: { all: [['mode', 'bypassPermissions']], commands: [['mode', 'acceptEdits']], ask: [['mode', 'default']], plan: [['mode', 'plan']] } },
  qodercli: { title: 'Qoder', bin: 'qodercli', kind: 'acp', args: ['--acp'], login: 'qodercli login', page: 'https://www.npmjs.com/package/@qoder-ai/qodercli', install: [npm('@qoder-ai/qodercli')], modes: { all: [['mode', 'yolo']], commands: [['mode', 'acceptEdits']], ask: [['mode', 'default']], plan: [['mode', 'default']] } },
  vibe: { title: 'Mistral Vibe', bin: 'vibe-acp', kind: 'acp', args: [], login: 'vibe-acp --setup', page: 'https://github.com/mistralai/mistral-vibe', install: uv('mistral-vibe'), modes: { all: [['mode', 'auto-approve']], commands: [['mode', 'accept-edits']], ask: [['mode', 'ask']], plan: [['mode', 'ask']] }, locked: vibeLocked },
}

// The CLI a provider's address names (cli://claude), or null
export const cliOf = (baseUrl) => {
  const m = /^cli:\/\/([^/]+)/i.exec(String(baseUrl ?? ''))
  return m && CLIS[m[1]] ? m[1] : null
}
export const cliUrl = (id) => `cli://${id}`

// --- installed? installing ---
const fits = (r) => !r.os || (r.os === 'unix' ? !WIN : r.os === process.platform)
const ready = (r) => [r.cmd[0], ...(r.also ?? [])].every((p) => onPath(p))
const shown = (r) => (r.cmd[0] === 'bash' || r.cmd[0] === 'powershell' ? r.cmd.at(-1) : r.cmd.join(' '))
const versions = new Map() // id → its --version, once asked
const installs = new Map() // id → { running, log, error }

const run = (bin, args, { cwd = os.tmpdir(), timeout = 60_000, input } = {}) =>
  new Promise((resolve) => {
    let out = ''
    let err = ''
    const p = spawnCmd(bin, args, { cwd, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: !WIN, env: { ...process.env, NO_COLOR: '1' } })
    const t = setTimeout(() => killTree(p.pid, 'SIGKILL'), timeout)
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    if (input !== undefined) p.stdin.end(input)
    p.on('error', (e) => (clearTimeout(t), resolve({ code: -1, out, err: err || e.message })))
    p.on('close', (code) => (clearTimeout(t), resolve({ code, out, err })))
  })

// its --version, asked once in the background: { v } once it answered (a slow one doesn't hold the list up)
function versionOf(id) {
  if (!versions.has(id)) {
    const got = {}
    versions.set(id, got)
    run(CLIS[id].bin, ['--version'], { timeout: 15_000 }).then(({ out, err }) => (got.v = (/\d+\.\d+[\w.+-]*/.exec(out || err)?.[0] ?? '').replace(/\.$/, '')))
  }
  return versions.get(id).v
}

// Every CLI, for the settings page: installed (its version, pending: not known yet), or how to install it
export function clisInfo() {
  return Object.entries(CLIS).map(([id, k]) => {
    const where = onPath(k.bin)
    const routes = k.install.filter(fits)
    const pick = routes.find(ready)
    const inst = installs.get(id)
    return {
      id, title: k.title, login: k.login, page: k.page, installed: Boolean(where), version: where ? (versionOf(id) ?? '') : '', ...(where && versionOf(id) === undefined && { pending: true }),
      ...(!where && { install: pick ? shown(pick) : '', commands: routes.map(shown), needs: pick ? '' : [...new Set(routes.map((r) => ({ npm: 'Node.js (npm)', bash: 'curl', uv: 'uv or pipx', pipx: 'uv or pipx' })[r.cmd[0]] ?? r.cmd[0]))].join(' or ') }),
      ...(inst && { installing: inst.running, log: inst.log.slice(-3000), error: inst.error }),
    }
  })
}

// Installs one in the background, by the first way that fits this machine; one at a time (npm's global
// folder doesn't take two at once). done(): finished, either way.
let queue = Promise.resolve()
export function installCli(id, done = () => {}) {
  const k = CLIS[id]
  if (!k) throw new Error(`no CLI "${id}"`)
  const r = k.install.filter(fits).find(ready)
  if (!r) throw new Error(`nothing here can install ${k.title}: see ${k.page}`)
  if (installs.get(id)?.running) return
  const st = { running: true, log: '', error: '' }
  installs.set(id, st)
  queue = queue.then(() => new Promise((resolve) => {
    const args = [...r.cmd.slice(1), ...(r.cmd[0] === 'npm' ? ['--loglevel=http'] : [])] // npm says nothing until it's done otherwise: looked stuck
    const p = spawnCmd(r.cmd[0], args, { cwd: os.homedir(), stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN, env: { ...process.env, CI: '1', NONINTERACTIVE: '1' } })
    const t = setTimeout(() => killTree(p.pid, 'SIGKILL'), 15 * 60_000) // an installer waiting for something that never comes
    const add = (d) => (st.log = (st.log + d).slice(-256_000))
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    const end = (code, e) => {
      clearTimeout(t)
      widenPath()
      versions.delete(id)
      st.running = false
      if (code !== 0) st.error = `${shown(r)} failed (${e ?? `exit ${code}`}): ${st.log.trim().slice(-600)}`
      else if (!onPath(k.bin)) st.error = `installed, but "${k.bin}" isn't on HeartCode's PATH yet: restart HeartCode`
      log('cli', `install ${id}: ${st.error || 'done'}`)
      resolve()
      done()
    }
    p.on('error', (e) => end(-1, e.message))
    p.on('close', (code) => end(code))
  }))
}

// Where installers leave programs, on PATH for this run: npm's global bin, ~/.local/bin, ~/.opencode/bin…
function widenPath() {
  const add = [path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.opencode', 'bin'), path.join(os.homedir(), '.claude', 'local')]
  const npmBin = onPath('npm')
  if (npmBin) add.push(path.dirname(npmBin))
  if (process.env.npm_config_prefix) add.push(WIN ? process.env.npm_config_prefix : path.join(process.env.npm_config_prefix, 'bin'))
  const have = new Set((process.env.PATH ?? '').split(path.delimiter))
  for (const d of add) if (!have.has(d) && fs.existsSync(d)) process.env.PATH += path.delimiter + d
}

// --- models ---
const json = (text) => JSON.parse(text.slice(text.indexOf('{'))) // some print a log line first
const obj = (l) => { try { return l.startsWith('{') ? JSON.parse(l) : null } catch { return null } }
const facts = (...xs) => xs.filter((x) => x || x === 0).map((x) => String(x).trim()).filter(Boolean).join(' · ')
const ctx = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M context` : n >= 1e3 ? `${Math.round(n / 1e3)}k context` : '')
// [{ id, name, description, is_free | paid }], asked of the CLI (a process start, no message sent)
export async function cliModels(id) {
  const k = CLIS[id]
  if (!onPath(k.bin)) throw new Error(`${k.title} isn't installed ("${k.bin}" isn't on PATH)`)
  let ms
  if (k.models) ms = await k.models()
  else if (k.kind === 'claude') ms = await claudeModels(k)
  else if (k.kind === 'acp') ms = await acpModels(id)
  else {
    const { code, out, err } = await run(k.bin, ['debug', 'models']) // codex
    if (code !== 0) throw new Error(signedIn(id, err || out || `${k.bin} exited ${code}`))
    ms = json(out).models.filter((m) => m.visibility !== 'hide').map((m) => ({ id: m.slug, name: m.display_name, description: m.description }))
  }
  const extra = (await k.extra?.().catch(() => null)) ?? {}
  ms = ms.map((m) => ({ ...m, ...extra[m.id], description: facts(m.description, extra[m.id]?.description) || undefined }))
  for (const m of (await Promise.resolve(k.locked?.()).catch(() => null)) ?? []) if (!ms.some((x) => x.id === m.id)) ms.push(m)
  return mark(id, ms)
}

// Which are free and which cost, as Nibedita says it: a name with the word auto or free is free (a
// router, or the CLI saying so); else what the CLI said of it (cost); else the CLI's plan (every
// model of these is free to you, or every one costs); else the credits it says a request costs (x0:
// free). Free: is_free (the settings page's "free"); paid: paid.
const FREE_NAME = /(^|[^a-z])(auto|free)([^a-z]|$)/i
const ALL_FREE = new Set(['codex', 'agy', 'copilot', 'omi', 'neuron'])
const ALL_PAID = new Set(['claude'])
const CREDITS = /(?:\bx\s*([\d.]+)|([\d.]+)\s*x)\b/i
export function mark(id, ms) {
  return ms.map(({ cost, ...m }) => {
    const c = CREDITS.exec(m.description ?? '')
    const n = c ? Number(c[1] ?? c[2]) : NaN
    const is = FREE_NAME.test(`${m.id} ${m.name ?? ''}`) ? 'free' : cost || (ALL_FREE.has(id) ? 'free' : ALL_PAID.has(id) ? 'paid' : n === 0 ? 'free' : n > 0 ? 'paid' : '')
    return { ...m, ...(is === 'free' && { is_free: true }), ...(is === 'paid' && { paid: true }) }
  })
}

// Claude Code's own model menu: the initialize control request, answered before anything is sent
async function claudeModels(k) {
  const p = spawnCmd(k.bin, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], detached: !WIN })
  try {
    p.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'heart-models', request: { subtype: 'initialize' } }) + '\n')
    return await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${k.title} didn't list its models in 45s`)), 45_000)
      lines(p.stdout, (l) => {
        const r = l.type === 'control_response' && l.response?.request_id === 'heart-models' && l.response
        if (!r) return
        clearTimeout(t)
        if (r.subtype === 'error') return reject(new Error(r.error))
        resolve((r.response?.models ?? []).filter((m) => m.value).map((m) => ({ id: m.value, name: m.displayName, description: m.description })))
      })
      p.on('close', () => reject(new Error(`${k.title} ended without listing its models`)))
      p.on('error', reject)
    })
  } finally {
    killTree(p.pid, 'SIGKILL')
  }
}

// `ccode models`: "  anthropic/claude-opus-5   1M ctx / 128k out  [builtin]  $5/$25 per Mtok". Its plan's
// models show once an account is connected in it. Built-in providers' models with no key for them ("No
// credentials configured for provider "anthropic"") are left out: a key in its credentials.json (what
// Connect provider saves), or CCODE_<PROVIDER>_API_KEY / <PROVIDER>_API_KEY; that file unread, all stay.
async function ccodeModels() {
  const { code, out, err } = await run('ccode', ['models'])
  if (code !== 0) throw new Error(signedIn('ccode', err || out))
  const saved = readJson(path.join(homeOf('CCODE_HOME', '.ccode'), 'credentials.json'))?.providers
  const env = (p) => `${p.toUpperCase().replace(/[-.]/g, '_')}_API_KEY`
  const has = (id) => { const p = id.split('/')[0]; return !saved || p in saved || Boolean(process.env[`CCODE_${env(p)}`] || process.env[env(p)]) }
  return out.split('\n').map((l) => /^\s+(\S+\/\S+)\s{2,}(.*)$/.exec(l)).filter((m) => m && has(m[1])).map(([, id, rest]) => ({ id, description: rest.replace(/\[builtin(, default)?\]/g, '').replace(/ ctx\b/g, ' context').replace(/\s+/g, ' ').trim() }))
}

// opencode's own list, by its server: every model it can run now, with its price ($0 in and out: free)
async function opencodeModels() {
  const { code, out, err } = await run('opencode', ['api', '--standalone', 'GET', '/api/model'])
  if (code !== 0) throw new Error(signedIn('opencode', err || out || `opencode exited ${code}`))
  return (json(out).data ?? []).filter((m) => m.id && m.enabled !== false && m.status !== 'deprecated').map((m) => ({
    id: `${m.providerID}/${m.id}`, name: m.name || m.id,
    description: facts(m.providerID, ctx(m.limit?.context), m.capabilities?.input?.includes('image') && 'reads images'),
    cost: m.cost?.length ? (m.cost.some((c) => c.input > 0 || c.output > 0) ? 'paid' : 'free') : '',
  }))
}

// `kilo models --verbose`: an id on a line of its own, then what it says of it as JSON. isFree: free; a
// price: paid ($0 it doesn't call free: a router, priced by what it picks). { id → { cost, description } }
async function verboseModels(bin) {
  const { out } = await run(bin, ['models', '--verbose'])
  const extra = {}
  let id = ''
  let block = ''
  const done = () => {
    let d
    try { d = id && JSON.parse(block) } catch {}
    if (!d) return
    const c = d.cost && (d.cost.input > 0 || d.cost.output > 0)
    extra[id] = { cost: d.isFree ? 'free' : c ? 'paid' : '', description: facts(ctx(d.limit?.context), d.capabilities?.reasoning && 'thinks', d.capabilities?.input?.image && 'reads images', d.mayTrainOnYourPrompts && 'may train on your prompts') }
  }
  for (const l of out.split('\n')) {
    const t = l.trim()
    if (t && !/[ {}"]/.test(t) && t.includes('/')) (done(), (id = t), (block = ''))
    else block += l + '\n'
  }
  done()
  return extra
}

// Vibe's models that need a higher Mistral plan, from the catalog it keeps: its sessions leave them out
function vibeLocked() {
  const cache = readJson(path.join(os.homedir(), '.vibe', 'model_catalog_cache.json'))
  return Object.values(cache ?? {}).flatMap((e) => e?.payload?.models ?? []).filter((m) => m?.id && m.requires).map((m) => ({ id: m.id, name: `${m.label || m.id} (higher plan)`, description: `Needs a higher Mistral plan. ${m.description ?? ''}`.trim(), cost: 'paid' }))
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }

async function kiroModels() {
  const { out } = await run('kiro-cli', ['chat', '--list-models', '--format', 'json'])
  return json(out).models.map((m) => ({ id: m.model_id, name: m.model_name, description: `${m.description ?? ''}${m.rate_multiplier ? ` (${m.rate_multiplier}x credits)` : ''}`.trim() }))
}
// the choices for "model" in `copilot help config`, and auto
async function copilotModels() {
  const { out } = await run('copilot', ['help', 'config'])
  const ms = [{ id: 'auto', name: 'Auto', description: 'Copilot picks the model' }]
  let inside = false
  for (const l of out.split('\n').map((x) => x.trim())) {
    if (l.startsWith('`model`:')) inside = true
    else if (inside && l.startsWith('- "')) ms.push({ id: l.slice(3, -1) })
    else if (inside && l) break
  }
  return ms
}

// free-code's list as it keeps it (~/.free-code/models.json; `models` refreshes it when old): chat and
// code models; $0 in and out is free. Its self-hosted ids share one name: named by id then.
async function freeCodeModels() {
  await run('free-code', ['models', '--free'])
  const r = readJson(path.join(os.homedir(), '.free-code', 'models.json'))
  if (!r) throw new Error(signedIn('free-code', "free-code didn't list its models"))
  const chat = (r.models ?? []).filter((m) => m.type === 'chat' || m.type === 'code')
  const shared = (n) => chat.filter((m) => m.name === n).length > 1
  const zero = (x) => !String(x ?? '').replace(/[0.]/g, '').trim()
  return chat.map((m) => ({ id: m.id, name: shared(m.name) ? m.id : m.name || m.id, description: facts(shared(m.name) ? `runs ${m.name}` : m.id, m.self_hosted && 'self-hosted'), cost: m.pricing && zero(m.pricing.prompt) && zero(m.pricing.completion) ? 'free' : 'paid' }))
}

// Zero-X's public catalogue (Neuron has no command for it); not reached: auto alone
async function neuronModels() {
  const auto = [{ id: 'auto', name: 'Auto', description: 'Zero-X picks the model for each turn' }]
  try {
    const r = await (await fetch('https://zero-x.live/v1/models', { signal: AbortSignal.timeout(15_000) })).json()
    if (!r.data?.length) return auto
    return r.data.map((m) => ({ id: m.id, name: m.display_name || m.id, description: facts(m.id, ctx(m.context_window), m.unavailable_reason === 'upgrade_required' && 'needs a paid plan'), cost: m.tiers?.includes('free') ? 'free' : 'paid' }))
  } catch {
    return auto
  }
}

// `omi models`: "    deepseek    DeepSeek V4.1 Flash    1× $0.098/$0.29 per 1M in/out (default)"
async function omiModels() {
  const { code, out, err } = await run('omi', ['models'])
  if (code !== 0) throw new Error(signedIn('omi', err || out))
  return out.split('\n').map((l) => /^\s{4}(\S+)\s+(.+?)\s{2,}([\d.]+×)\s*(.*)$/.exec(l)).filter(Boolean).map(([, id, name, x, rest]) => ({ id, name: name.trim(), description: facts(`${x} of your limits`, rest.replace('(default)', '')) }))
}

// `clixad-pow models`: "  deepseek-v4.1-flash  budget  in 22500 out 90000  task ≈ 213–2.7k [free: ~205 turns left today]"
async function clixadModels() {
  const { code, out, err } = await run('clixad-pow', ['models'])
  if (code !== 0) throw new Error(signedIn('clixad', err || out))
  return out.split('\n').map((l) => /^\s{2}(\S+)\s+(\S+)\s+in\s+\d+\s+out\s+\d+\s+(.*)$/.exec(l)).filter(Boolean).map(([, id, tier, rest]) => ({ id, description: facts(tier, rest.replace(/[[\]]/g, '').replace(/\s+/g, ' ')), cost: rest.includes('[free:') ? 'free' : 'paid' }))
}
// the model Clixad runs: its config's (it takes none per run)
const clixadModel = () => readJson(path.join(os.homedir(), '.clixad', 'config.json'))?.model ?? ''

// the ask-first modes, in an opencode-made CLI's inline config
function askEnv(v) {
  return { commands: { [v]: JSON.stringify({ permission: { bash: 'ask' } }) }, ask: { [v]: JSON.stringify({ permission: { edit: 'ask', bash: 'ask', webfetch: 'ask' } }) } }
}

// One JSON object per line from a stream: each(obj); raw: each line as printed (its indent kept)
function lines(stream, each, raw = false) {
  let buf = ''
  stream.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).replace(/\r$/, '')
      buf = buf.slice(i + 1)
      if (raw) {
        if (l.trim()) each(l)
        continue
      }
      if (!l.trim().startsWith('{')) continue
      try {
        each(JSON.parse(l.trim()))
      } catch {}
    }
  })
}

// --- your MCP servers, for a CLI ---
// The agent's servers (mcp.js), as [{ name, url, headers } | { name, command, args, env }]: ${VAR}
// filled in, and a remote one you signed in to with its token
async function mcpList(mcp) {
  const fill = (v) => String(v).replace(/\$\{(\w+)\}/g, (m, k) => process.env[k] ?? '')
  const out = []
  for (const sv of mcp?.servers?.values() ?? []) {
    const c = sv.cfg ?? {}
    if (c.url) {
      const headers = Object.fromEntries(Object.entries(c.headers ?? {}).map(([k, v]) => [k, fill(v)]))
      const url = fill(c.url)
      if (!Object.keys(headers).some((h) => /^authorization$/i.test(h))) {
        const tok = await savedToken(url).catch(() => null)
        if (tok) headers.Authorization = `Bearer ${tok}`
      }
      out.push({ name: sv.name, url, headers, sse: c.type === 'sse' || /\/sse\/?$/.test(url) })
    } else if (c.command) out.push({ name: sv.name, command: c.command, args: (c.args ?? []).map(String), env: c.env ?? {} })
  }
  return out
}
// as a settings file's mcpServers ({ type: 'http', url, headers } or { command, args, env }); stdio:
// only the ones it can start (a CLI that takes no remote server)
const mcpMap = (list, { stdio = false } = {}) => Object.fromEntries(list.filter((x) => !(stdio && x.url)).map((x) => [x.name, x.url ? { type: x.sse ? 'sse' : 'http', url: x.url, ...(Object.keys(x.headers).length && { headers: x.headers }) } : { command: x.command, args: x.args, ...(Object.keys(x.env).length && { env: x.env }) }]))
// A config folder for one run of a CLI that takes MCP servers only from its own (real): everything in it
// linked in (sign-in and sessions the same), except file, a copy with the servers added. Real isn't changed.
function ownHome(real, dir, file, servers) {
  fs.mkdirSync(dir, { recursive: true })
  for (const e of fs.existsSync(real) ? fs.readdirSync(real) : []) if (e !== file) try { fs.symlinkSync(path.join(real, e), path.join(dir, e)) } catch {}
  const doc = readJson(path.join(real, file)) ?? {}
  doc.mcpServers = { ...doc.mcpServers, ...servers }
  fs.writeFileSync(path.join(dir, file), JSON.stringify(doc, null, 2), { mode: 0o600 })
  return dir
}
const homeOf = (v, name) => process.env[v] || path.join(os.homedir(), name)

// A step's name as mcp__server__tool when it's a call to one of your servers' tools under the CLI's own
// name for it: "nibedita/done", "mcp_x.done", "@x/done", "x__done", "Ran MCP: x/done", "Run mcp_x_done",
// "done (x MCP Server)"; '' when it isn't one
export function mcpName(name, servers) {
  let t = String(name ?? '').trim().replace(/^Ran MCP: /, '').replace(/^Run /, '')
  const sp = t.indexOf(' (')
  if (sp > 0) for (const s of servers) if (t.slice(sp + 2).startsWith(`${s} MCP`) && !t.slice(0, sp).includes(' ')) return `mcp__${s}__${t.slice(0, sp)}`
  t = t.replace(/^@/, '').replace(/^mcp__/, '').replace(/^mcp_/, '')
  for (const s of [...servers].sort((a, b) => b.length - a.length)) {
    if (!t.startsWith(s)) continue
    const rest = t.slice(s.length)
    const tool = rest.replace(/^[_/:.\- ]+/, '')
    if (tool !== rest && tool && !tool.includes(' ')) return `mcp__${s}__${tool}`
  }
  return ''
}

// "not signed in" said as how to sign in
function signedIn(id, said) {
  const k = CLIS[id]
  said = String(said).trim().slice(-500)
  return /auth|log ?in|sign ?in|credential|api key|unauthori[sz]ed|not logged/i.test(said) ? `${k.title} isn't signed in: run \`${k.login}\` in a terminal (${said})` : said
}

// --- a message ---
// HeartCode's step names for what the CLIs call their tools (and ACP's kinds), so their steps read like
// HeartCode's own
const STEP_OF = { bash: 'run_command', shell: 'run_command', execute: 'run_command', commandexecution: 'run_command', runshellcommand: 'run_command', read: 'read_file', readfile: 'read_file', view: 'read_file', write: 'write_file', writefile: 'write_file', create: 'write_file', edit: 'edit_file', multiedit: 'edit_file', strreplace: 'edit_file', applypatch: 'edit_file', patch: 'edit_file', delete: 'edit_file', move: 'edit_file', grep: 'search', glob: 'search', search: 'search', find: 'search', ls: 'list_files', list: 'list_files', webfetch: 'web_fetch', fetch: 'web_fetch', websearch: 'web_search', todowrite: 'todo', task: 'agent', agent: 'agent', subagent: 'agent' }
const KEYS = ['command', 'file_path', 'filePath', 'path', 'pattern', 'url', 'query', 'prompt', 'description']
function stepOf(name, input, cwd) {
  const n = String(name ?? '').toLowerCase().replace(/[^a-z]/g, '')
  let detail = ''
  for (const k of KEYS) if (typeof input?.[k] === 'string' && input[k]) (detail ||= input[k])
  if (detail && path.isAbsolute(detail) && detail.startsWith(cwd + path.sep)) detail = path.relative(cwd, detail)
  return [STEP_OF[n] ?? (String(name ?? 'tool').replace(/^mcp__/, '') || 'tool'), detail.replace(/\s+/g, ' ').slice(0, 200)]
}

// The words of a message (images left out: see the top)
const words = (c) => (Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('') : String(c ?? ''))
// Messages as one text, for a CLI that didn't see them
function transcript(msgs) {
  return msgs.map((m) => {
    if (m.role === 'tool') return `[a tool's result]: ${words(m.content).slice(0, 2000)}`
    const calls = (m.tool_calls ?? []).map((t) => `[called ${t.function?.name}(${String(t.function?.arguments ?? '').slice(0, 300)})]`).join('\n')
    return `[${m.role}]: ${[words(m.content), calls].filter(Boolean).join('\n')}`
  }).join('\n\n')
}

// A request to a CLI provider (client.js sends it here): { content, reasoning, toolCalls: [], cli: true }.
// opts.agent: a message of the conversation (worked on by the CLI, in opts.cwd: steps through
// opts.onStep(name, detail) / opts.onStepFailed(), asked through opts.confirm(question, kind), allowed
// what opts.permission says); else one plain question.
export async function cliChat(client, body, opts = {}) {
  const id = cliOf(client.baseUrl)
  const k = CLIS[id]
  if (!onPath(k.bin)) throw Object.assign(new Error(`${k.title} isn't installed ("${k.bin}" isn't on PATH): install it on /settings → Providers`), { status: 404 })
  const msgs = body.messages.filter((m) => m.role !== 'system')
  const agent = Boolean(opts.agent)
  const runs = (client.cliRuns ??= new Map()) // provider → { session, last: the last message it saw }
  const key = `${client.provider}/${client.model}`
  const was = agent ? runs.get(key) : null
  const at = was ? msgs.indexOf(was.last) : -1
  let session = at >= 0 ? was.session : null // a rewind (Esc Esc) or another conversation: a new session, told all of it
  let delta = session ? msgs.slice(at + 1) : msgs
  if (session && delta[0]?.role === 'assistant') delta = delta.slice(1) // its own answer
  // the message: the latest of yours; what came before it that it didn't see, as background
  const at2 = delta.findLastIndex((m) => m.role === 'user')
  const latest = delta[at2] ?? delta.at(-1)
  const earlier = delta.slice(0, Math.max(0, at2))
  const text = !agent
    ? (body.messages[0]?.role === 'system' ? `${words(body.messages[0].content)}\n\n---\n\n` : '') + (msgs.length === 1 ? words(msgs[0].content) : transcript(msgs))
    : earlier.length ? `Background: ${session ? 'what was said in this conversation since your last answer, while another assistant answered' : 'this conversation so far, from before you joined it'} (HeartCode, the app you run in, kept it):\n\n${transcript(earlier)}\n\n---\n\nMy message now:\n\n${words(latest?.content)}` : words(latest?.content)
  const said = { text: '', last: '', think: '' }
  const mcp = agent ? await mcpList(opts.mcp) : [] // your MCP servers, for a message (not a plain question)
  const names = mcp.map((x) => x.name)
  let stepped = false
  const on = {
    text: (t) => t && ((said.text += t), (said.last += t), opts.onToken?.(t)),
    think: (t) => t && ((said.think += t), opts.onReasoning?.(t)),
    step: (name, input, detail) => {
      stepped = true
      said.last = '' // the answer is what it says after its last step
      if (!agent) return
      const [n, d] = stepOf(mcpName(name, names) || name, input, opts.cwd ?? process.cwd())
      opts.onStep?.(n, detail ?? d)
    },
    fail: () => agent && opts.onStepFailed?.(),
  }
  const mode = agent ? (opts.permission ?? 'all') : 'plan'
  const cwd = agent ? (opts.cwd ?? process.cwd()) : os.tmpdir()
  const t0 = Date.now()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'heartcode-cli-')) // the run's own files (its MCP config…)
  let r
  try {
    r = await DRIVERS[k.kind]({ id, k, model: client.model, text, session, mode, cwd, signal: opts.signal, on, confirm: opts.confirm, fresh: !agent, mcp, tmp })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  log('cli', `${id} · ${client.model}: ${agent ? 'a message' : 'a question'} in ${Date.now() - t0}ms${r.session ? ` (session ${r.session})` : ''}`)
  if (agent && r.session) runs.set(key, { session: r.session, last: latest })
  const content = (said.last.trim() ? said.last : r.answer || said.last || said.text).trim()
  // a CLI saying it couldn't run as its answer (Copilot: "Error: … Model "x" is not available."; Cursor:
  // "Upgrade your plan to continue", with nothing done): a failure, so your list moves on to one that works
  if (((content.length <= 600 && /^error/i.test(content)) || (content.length <= 200 && !stepped)) && fixable(content)) throw failure(id, content)
  return { content, reasoning: said.think.trim(), toolCalls: [], usage: null, finishReason: 'stop', cli: true }
}

// Stops a CLI and everything under it: some start their commands in groups of their own (opencode),
// which stopping its group leaves running (Windows: taskkill /T takes the tree)
function stopAll(pid) {
  if (!pid) return
  if (!WIN) {
    try {
      const kids = new Map()
      for (const l of execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).split('\n')) {
        const [c, p] = l.trim().split(/\s+/).map(Number)
        if (c) kids.set(p, [...(kids.get(p) ?? []), c])
      }
      const all = []
      for (let q = [pid]; q.length; ) for (const c of kids.get(q.shift()) ?? []) all.push(c), q.push(c)
      for (const c of all) killTree(c, 'SIGTERM', false)
    } catch {}
  }
  killTree(pid, 'SIGTERM')
}

// A CLI run for one message: started in its own process group (Esc stops all of it), its output read
// line by line (each(obj)), its environment guarded (guard.js: its commands can't stop HeartCode).
// { code, err } at the end.
function start(k, args, { cwd, signal, input, env = {}, raw = false }, each) {
  return new Promise((resolve, reject) => {
    const p = rely(spawnCmd(k.bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: !WIN, env: { ...guarded('', process.env).env, ...env } }))
    let err = ''
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)))
    lines(p.stdout, each, raw)
    if (input !== undefined) p.stdin.end(input)
    else p.stdin.end()
    const stop = () => stopAll(p.pid)
    signal?.addEventListener('abort', stop, { once: true })
    p.on('error', (e) => reject(Object.assign(new Error(`couldn't start ${k.bin}: ${e.message}`), { status: 404 })))
    p.on('close', (code) => {
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      resolve({ code, err: err.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim() })
    })
  })
}

// Another model of the same CLI may not have it: this one refused, wants payment, hit a limit or is full
export const fixable = (msg) => /selected model|model_not_found/i.test(msg) || (/model/i.test(msg) && /not found|does not exist|not exist|invalid model|unknown model|not available|unavailable|not_found_error/i.test(msg)) || /payment required|requires payment|billing|credit balance|insufficient (credit|balance|funds)|add credits|out of credits|no credits|paid plan|requires a paid|upgrade your plan|upgrade to|not (available|included) (on|in) your|subscription required|status 402|402 payment|error 402|no tokens remaining/i.test(msg) || /session limit|usage limit|weekly limit|you've hit your|rate limit|too many requests|quota exceeded|status code 429/i.test(msg) || /capacity_exhausted|capacity (is )?exhausted|no capacity|out of capacity|at capacity/i.test(msg)
// A failed run as an error: a sign-in its words name (401), a limit (429), anything else (400: not
// waited out; your list moves on, if you have one)
const failure = (id, said) => {
  if (fixable(said ?? '') && !/rate.?limit|429|quota|usage limit|too many requests|you've hit your/i.test(said)) return Object.assign(new Error(`${CLIS[id].title}: ${String(said).trim().slice(-500)}`), { status: 400 }) // out of credits, a paid plan, a model it won't run: not a sign-in ("…then run: free-code login")
  const why = signedIn(id, said || 'it ended with an error')
  return Object.assign(new Error(`${CLIS[id].title}: ${why}`), { status: /isn't signed in/.test(why) ? 401 : /rate.?limit|429|quota|usage limit|too many requests/i.test(why) ? 429 : 400 })
}

const DRIVERS = {
  // claude -p (or ccode -p), its stream-json; the message on stdin
  async claude({ id, k, model, text, session, mode, cwd, signal, on, fresh, mcp, tmp }) {
    const cc = id === 'ccode'
    const args = ['-p', '--output-format', 'stream-json', '--include-partial-messages', ...(cc ? [] : ['--verbose'])]
    const env = cc ? { CCODE_NO_UPDATE_CHECK: '1' } : { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
    if (model && model !== 'default') args.push('--model', model)
    if (cc) args.push(...(fresh || mode === 'plan' ? ['--mode', 'plan'] : { all: ['--mode', 'bypassPermissions', '-y'], commands: ['--mode', 'acceptEdits'] }[mode] ?? ['--mode', 'default']))
    else if (fresh) args.push('--no-session-persistence', '--tools', '')
    else args.push(...({ all: ['--dangerously-skip-permissions'], commands: ['--permission-mode', 'acceptEdits'], plan: ['--permission-mode', 'plan'] }[mode] ?? []))
    // your MCP servers: Claude Code's --mcp-config; CCode takes them only from its config folder
    if (mcp.length && cc) env.CCODE_HOME = ownHome(homeOf('CCODE_HOME', '.ccode'), path.join(tmp, 'ccode'), 'settings.json', mcpMap(mcp))
    else if (mcp.length) args.push('--mcp-config', JSON.stringify({ mcpServers: mcpMap(mcp) }))
    if (session) args.push(cc ? '-r' : '--resume', session)
    let sid = null
    let result = null
    let streamed = false
    const { code, err } = await start(k, args, { cwd, signal, input: text, env }, (l) => {
      if (l.session_id) sid = l.session_id
      if (l.parent_tool_use_id) return // a subagent's: its work is its parent's step
      if (l.type === 'stream_event') {
        const d = l.event?.delta
        if (d?.type === 'text_delta') (streamed = true), on.text(d.text)
        if (d?.type === 'thinking_delta') on.think(d.thinking)
      } else if (l.type === 'assistant') {
        for (const c of l.message?.content ?? []) {
          if (c.type === 'tool_use') on.step(c.name, c.input)
          if (c.type === 'text' && !streamed) on.text(c.text)
        }
        streamed = false
      } else if (l.type === 'user') {
        for (const c of l.message?.content ?? []) if (c.type === 'tool_result' && c.is_error) on.fail()
      } else if (l.type === 'result') result = l
    })
    if (result?.is_error || (!result && code !== 0)) throw failure(id, result?.result || result?.error || err)
    return { session: sid, answer: result?.result }
  },
  // codex exec --json (exec resume <id> after the first); the message on stdin
  async codex({ id, k, model, text, session, mode, cwd, signal, on, fresh, mcp }) {
    const args = ['exec', ...(session ? ['resume'] : []), '--json', '--skip-git-repo-check']
    if (mode === 'all') args.push('--dangerously-bypass-approvals-and-sandbox')
    else args.push('-c', `sandbox_mode="${mode === 'commands' ? 'workspace-write' : 'read-only'}"`)
    if (fresh) args.push('--ephemeral')
    if (model) args.push('-m', model)
    // your MCP servers, as -c mcp_servers.<name>…; a header by the name of a variable holding it (not on
    // the command line). A name -c can't take (a dot, a quote, a space) is left out.
    const env = {}
    const q = (x) => JSON.stringify(x) // JSON's string escapes are TOML's
    mcp.filter((x) => !/[."' ]/.test(x.name)).forEach((x, n) => {
      const key = `mcp_servers.${x.name}`
      if (x.url) {
        args.push('-c', `${key}.url=${q(x.url)}`)
        const h = Object.entries(x.headers).map(([name, v], m) => ((env[`HEART_MCP_${n}_${m}`] = v), `${q(name)}=${q(`HEART_MCP_${n}_${m}`)}`))
        if (h.length) args.push('-c', `${key}.env_http_headers={${h.join(',')}}`)
      } else {
        args.push('-c', `${key}.command=${q(x.command)}`, '-c', `${key}.args=${q(x.args)}`)
        const e = Object.entries(x.env).map(([a, b]) => `${q(a)}=${q(String(b))}`)
        if (e.length) args.push('-c', `${key}.env={${e.join(',')}}`)
      }
    })
    if (session) args.push(session)
    args.push('-')
    let sid = null
    let error = ''
    const { code, err } = await start(k, args, { cwd, signal, input: text, env }, (l) => {
      const it = l.item ?? {}
      if (l.type === 'thread.started') sid = l.thread_id
      else if (l.type === 'item.started') {
        if (it.type === 'command_execution') on.step('bash', { command: it.command })
        else if (it.type === 'mcp_tool_call') on.step(`mcp__${it.server}__${it.tool}`, typeof it.arguments === 'object' ? it.arguments : {})
        else if (it.type === 'web_search') on.step('websearch', { query: it.query })
      } else if (l.type === 'item.completed') {
        if (it.type === 'agent_message') on.text(it.text)
        else if (it.type === 'reasoning') on.think(it.text)
        else if (it.type === 'file_change') for (const c of it.changes ?? []) on.step('edit', { path: c.path })
        else if ((it.type === 'command_execution' && it.exit_code) || (it.type === 'mcp_tool_call' && it.status === 'failed')) on.fail()
      } else if (l.type === 'turn.failed') error = l.error?.message ?? 'the turn failed'
      else if (l.type === 'error') error = l.message // said on the way, a retry among them ("Reconnecting… 2/5")…
      else if (l.type === 'turn.completed') error = '' // …so a turn that then completes didn't fail
    })
    if (error || code !== 0) throw failure(id, error || err)
    return { session: sid }
  },
  // opencode run --format json; the message as its argument (a leading dash would read as a flag).
  // --standalone: its own server, under this run (the background service would go on with the work
  // after Esc, and its commands wouldn't be guarded). Your MCP servers in its inline config.
  async opencode({ id, k, model, text, session, mode, cwd, signal, on, mcp }) {
    const args = ['run', '--standalone', '--format', 'json', '--thinking']
    if (model) args.push('-m', model)
    if (session) args.push('-s', session)
    if (mode === 'all') args.push('--auto')
    else args.push('--agent', 'plan') // its read-only agent: it can't ask here
    args.push(text.startsWith('-') ? ` ${text}` : text)
    const env = { OPENCODE_DISABLE_AUTOUPDATE: '1', PWD: cwd }
    // codemode off: on, every MCP tool is behind a JavaScript "execute" tool
    if (mcp.length) env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ mcp: { servers: Object.fromEntries(mcp.map((x) => [x.name, x.url ? { type: 'remote', url: x.url, codemode: false, oauth: false, ...(Object.keys(x.headers).length && { headers: x.headers }) } : { type: 'local', command: [x.command, ...x.args], codemode: false, ...(Object.keys(x.env).length && { environment: x.env }) }])) } })
    let sid = null
    let error = ''
    const { code, err } = await start(k, args, { cwd, signal, env }, (l) => {
      sid ??= l.sessionID
      const p = l.part ?? {}
      if (l.type === 'text') on.text(p.text)
      else if (l.type === 'reasoning') on.think(p.text)
      else if (l.type === 'tool_use') {
        on.step(p.tool, p.state?.input)
        if (p.state?.status === 'error') on.fail()
      } else if (l.type === 'error') error = l.error?.data?.message ?? l.error?.message ?? 'opencode reported an error'
    })
    if (error || (code !== 0 && !sid)) throw failure(id, error || err)
    return { session: sid }
  },
  // A CLI run once per message (free-code, Neuron, Omi, Clixad): k.shot.run gives its command, k.shot.line
  // reads what it prints. One that can't be held back (k.full) works only with "do everything".
  async shot({ id, k, model, text, session, mode, cwd, signal, on, fresh, mcp, tmp }) {
    const all = mode === 'all' || (fresh && k.full) // a plain question: in a scratch folder
    if (k.full && !all) throw Object.assign(new Error(`${k.title} can't be limited to asking first or reading: its headless mode always has full permission, so it works only with "do everything without asking" (Shift+Tab)`), { status: 400, cantRun: true })
    const t = { session: null, error: '', answer: '', said: false }
    const h = { say: (x) => x && ((t.said = true), on.text(x)), step: on.step, fail: on.fail, think: on.think }
    const { args, env, input } = await k.shot.run({ model, text: text.startsWith('-') ? ` ${text}` : text, session, all, mcp, tmp })
    const { code, err } = await start(k, args, { cwd, signal, input, env, raw: true }, (l) => k.shot.line(l, t, h))
    if (t.error || (code !== 0 && !t.said)) throw failure(id, t.error || err)
    return { session: t.session, answer: t.answer }
  },
  acp: acpRun,
}

// --- the run-once CLIs ---
// a tool's input as an object, whether it came as one or as a JSON string of one
const inputOf = (x) => (x && typeof x === 'object' ? x : typeof x === 'string' ? (obj(x) ?? {}) : {})

// free-code -p … --json: one JSON object at the end; --resume carries a session on. Your MCP servers:
// it reads them only from ~/.free-code/mcp.json, but it's Python, so a sitecustomize.py on PYTHONPATH
// adds the run's file to what it loads (programs only: it takes a URL only on localhost or https).
const FREE_CODE_SITE = `import os
_f = os.environ.get("HEART_MCP_FILE")
if _f:
    try:
        from pathlib import Path
        import free_code.mcp as _m
        _load = _m.load_servers
        def load_servers(*a, **k):
            servers, notes = _load(*a, **k)
            servers.update(_m._load_file(Path(_f)))
            return servers, notes
        _m.load_servers = load_servers
    except Exception:
        pass
`
function freeCodeShot() {
  return {
    run: ({ model, text, session, all, mcp, tmp }) => {
      const args = ['-p', text, '--json', ...(all ? ['--yes'] : []), ...(model ? ['--model', model] : []), ...(session ? ['--resume', session] : [])]
      const env = {}
      const servers = mcpMap(mcp, { stdio: true })
      if (Object.keys(servers).length) {
        const file = path.join(tmp, 'mcp.json')
        fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }), { mode: 0o600 })
        fs.writeFileSync(path.join(tmp, 'sitecustomize.py'), FREE_CODE_SITE, { mode: 0o600 })
        Object.assign(env, { HEART_MCP_FILE: file, PYTHONPATH: [tmp, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) })
      }
      return { args, env }
    },
    line: (l, t, h) => {
      const r = obj(l.trim())
      if (!r) return
      t.session = r.session || t.session
      for (const x of r.tools ?? []) (h.step(x.tool, {}), x.ok || h.fail())
      if (!r.ok && r.error) return void (t.error = r.error)
      h.say(r.response)
    },
  }
}

// neuron --output-format json … -p TEXT (every flag before -p): one JSON object at the end, with the
// tools it used (an input may come as a JSON string). Your MCP servers through a config folder of the
// run's own (NEURON_CONFIG_HOME).
function neuronShot() {
  return {
    run: ({ model, text, session, all, mcp, tmp }) => {
      const args = ['--output-format', 'json', ...(all ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'read-only']), ...(model ? ['--model', model] : []), ...(session ? ['--resume', session] : []), '-p', text]
      const env = { NEURON_NO_TUI: '1' }
      if (mcp.length) env.NEURON_CONFIG_HOME = ownHome(homeOf('NEURON_CONFIG_HOME', '.neuron'), path.join(tmp, 'neuron'), 'settings.json', mcpMap(mcp))
      return { args, env }
    },
    line: (l, t, h) => {
      const r = obj(l.trim())
      if (!r) return
      t.session = r.session_id || t.session
      if (r.tool_uses?.length) for (const u of r.tool_uses) h.step(u.name, inputOf(u.input))
      else for (const x of r.tool_results ?? []) (h.step(x.tool_name, {}), x.is_error && h.fail())
      if (r.error || (r.outcome && r.outcome !== 'completed' && !r.message)) return void (t.error = r.error || `Neuron ended: ${r.outcome}`)
      h.say(r.message)
    },
  }
}

// omi -p --output-format json: one JSON object at the end; -r carries a session on. Your MCP servers
// through a config folder of the run's own (OMI_HOME; programs only).
function omiShot() {
  return {
    run: ({ model, text, session, all, mcp, tmp }) => {
      const args = ['-p', '--output-format', 'json', all ? '--yes' : '--plan', ...(model ? ['-m', model] : []), ...(session ? ['-r', session] : []), text]
      const servers = mcpMap(mcp, { stdio: true })
      return { args, env: Object.keys(servers).length ? { OMI_HOME: ownHome(homeOf('OMI_HOME', '.omi'), path.join(tmp, 'omi'), 'mcp.json', servers) } : {} }
    },
    line: (l, t, h) => {
      const r = obj(l.trim())
      if (!r) return
      t.session = r.sessionId || t.session
      for (const f of r.filesChanged ?? []) h.step('edit', { file_path: f })
      if (!r.ok) return void (t.error = r.error || r.result || 'Omi did not finish')
      h.say(r.result)
    },
  }
}

// clixad-pow -p TEXT: its answer as plain text, then a credits line. A tool is "→ name {json}", what it
// printed indented under it ("exit N" or "error…": failed). It keeps no session (each message is a fresh
// run told the conversation) and takes no model per run: one picked is set first with `clixad-pow
// model`, as typing it would. Your MCP servers: --mcp-config, a file of the run's.
function clixadShot() {
  return {
    run: async ({ model, text, mcp, tmp }) => {
      if (model && model !== clixadModel()) {
        const { code, out, err } = await run('clixad-pow', ['model', model])
        if (code !== 0) throw Object.assign(new Error(`clixad-pow model ${model}: ${(err || out).trim()}`), { status: 400 })
      }
      const args = ['-p', text]
      if (mcp.length) {
        const file = path.join(tmp, 'mcp.json')
        fs.writeFileSync(file, JSON.stringify({ mcpServers: mcpMap(mcp) }), { mode: 0o600 })
        args.push('--mcp-config', file)
      }
      return { args, env: {} }
    },
    line: (raw, t, h) => {
      const line = raw.trim()
      if (!t.said && line.startsWith('Out of credits')) return void (t.error = `${line} Run \`clixad-pow earn\` for more, or buy them in clixad with /buy.`)
      if (/^\[.*credits.*\]$/.test(line)) return // "[free · 51 credits waived · balance 0 · 1 step(s)]"
      if (line.startsWith('→ ')) {
        const [name, ...rest] = line.slice(2).split(' ')
        const a = rest.join(' ')
        return h.step(name, obj(a) ?? (a ? { args: a } : {}))
      }
      if (/^\s/.test(raw)) return void ((line.startsWith('error') || (line.startsWith('exit ') && line !== 'exit 0')) && h.fail())
      h.say((t.said ? '\n' : '') + line)
    },
  }
}

// --- ACP: JSON-RPC over the CLI's stdin and stdout ---
function acpConnect(id, { cwd, args = [], env = {}, onNote = () => {}, onAsk = async () => null }) {
  const k = CLIS[id]
  const p = rely(spawnCmd(k.bin, [...k.args, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: !WIN, env: { ...guarded('', process.env).env, ...env } }))
  let next = 0
  const waiting = new Map()
  let err = ''
  let dead = null
  p.stderr.on('data', (d) => (err = (err + d).slice(-4000)))
  const send = (m) => !dead && p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  lines(p.stdout, async (m) => {
    if (m.method && m.id !== undefined) {
      try {
        send({ id: m.id, result: await onAsk(m.method, m.params ?? {}) })
      } catch (e) {
        send({ id: m.id, error: { code: -32601, message: e.message } })
      }
    } else if (m.method) onNote(m.method, m.params ?? {})
    else if (waiting.has(m.id)) {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      m.error ? w.reject(Object.assign(new Error(m.error.message + (m.error.data ? ` (${JSON.stringify(m.error.data).slice(0, 300)})` : '')), { rpc: true })) : w.resolve(m.result ?? {})
    }
  })
  const gone = new Promise((resolve) => p.on('close', resolve))
  p.on('error', (e) => (err ||= e.message))
  gone.then(() => {
    dead = new Error(`${k.title} stopped${err ? `: ${err.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim().slice(-500)}` : ''}`)
    for (const w of waiting.values()) w.reject(dead)
    waiting.clear()
  })
  const call = (method, params) => (dead ? Promise.reject(dead) : new Promise((resolve, reject) => {
    const id = ++next
    waiting.set(id, { resolve, reject })
    send({ id, method, params })
  }))
  const hello = () => call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'heartcode', title: 'HeartCode', version: '1' } })
  return { call, notify: (method, params) => send({ method, params }), hello, close: () => (p.stdin.end(), stopAll(p.pid)), pid: p.pid }
}
// a session's choices for one kind of setting ("model", "mode"), from its configOptions
const optionOf = (s, category) => s.configOptions?.find((o) => o.category === category || o.id === category)
const valuesOf = (o) => (o?.options ?? []).flatMap((c) => c.options ?? [c])

async function acpModels(id) {
  const dir = path.join(os.tmpdir(), 'heartcode-models')
  fs.mkdirSync(dir, { recursive: true })
  const c = acpConnect(id, { cwd: dir })
  try {
    const caps = (await c.hello()).agentCapabilities ?? {}
    const s = await c.call('session/new', { cwd: dir, mcpServers: [] }).catch((e) => Promise.reject(new Error(signedIn(id, e.message))))
    if (caps.sessionCapabilities?.delete) await c.call('session/delete', { sessionId: s.sessionId }).catch(() => {})
    else if (caps.sessionCapabilities?.close) await c.call('session/close', { sessionId: s.sessionId }).catch(() => {})
    const o = optionOf(s, 'model')
    if (o) return valuesOf(o).map((v) => ({ id: v.value, name: v.name, description: v.description }))
    return (s.models?.availableModels ?? []).map((m) => ({ id: m.modelId, name: m.name, description: m.description }))
  } finally {
    c.close()
  }
}

async function acpRun({ id, k, model, text, session, mode, cwd, signal, on, confirm, fresh, mcp }) {
  const all = mode === 'all'
  const calls = new Map() // its tool calls, shown once they say what they do
  const show = (u, c) => {
    if (c.shown || !(c.input || u.status === 'completed' || u.status === 'failed')) return
    c.shown = true
    const t = String(c.tool || c.title || '').trim()
    const name = mcpName(t, mcp.map((x) => x.name)) || (t && !t.includes(' ') ? t : c.kind && c.kind !== 'other' ? c.kind : t.slice(0, 40) || 'tool')
    on.step(name, c.input ?? {}, c.input ? undefined : c.path || (c.title && c.title !== name && !name.startsWith('mcp__') ? c.title : ''))
  }
  let loading = false // a session reopened replays itself: not news
  const conn = acpConnect(id, {
    cwd,
    args: [...(all ? (k.bypassArgs ?? []) : []), ...(k.modelArgs?.(model) ?? []), ...(k.mcpFlag && mcp.some((x) => !x.url) ? [k.mcpFlag, JSON.stringify({ mcpServers: Object.fromEntries(mcp.filter((x) => !x.url).map((x) => [x.name, { type: 'local', command: x.command, args: x.args, env: x.env, tools: ['*'] }])) })] : [])],
    env: k.modeEnv?.[mode],
    onNote: (method, { update: u }) => {
      if (method !== 'session/update' || !u || loading) return
      if (u.sessionUpdate === 'agent_message_chunk') on.text(u.content?.text)
      else if (u.sessionUpdate === 'agent_thought_chunk') on.think(u.content?.text)
      else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
        const c = calls.get(u.toolCallId) ?? {}
        calls.set(u.toolCallId, c)
        c.title = u.title || c.title
        c.kind = u.kind || c.kind
        c.tool = u._meta?.toolName || u._meta?.claudeCode?.toolName || c.tool
        if (u.rawInput && typeof u.rawInput === 'object' && Object.keys(u.rawInput).length) c.input = u.rawInput
        c.path = u.locations?.[0]?.path || c.path
        show(u, c)
        if (u.status === 'failed') on.fail()
      }
    },
    // its permission questions: yours to answer, as HeartCode's own (the mode you're in decides)
    onAsk: async (method, r) => {
      if (method !== 'session/request_permission') throw new Error(`${method} isn't something HeartCode does`)
      const kind = r.toolCall?.kind
      const reading = ['read', 'search', 'fetch', 'think'].includes(kind)
      const title = String(r.toolCall?.title ?? kind ?? 'a step').split(cwd + path.sep).join('')
      const verb = { edit: 'change', delete: 'delete', move: 'move', execute: 'run', fetch: 'fetch', read: 'read', search: 'search' }[kind]
      const question = !title.includes(' ') && verb ? `${k.title} wants to ${verb} ${title}` : `${k.title}: ${title}?`
      const yes = fresh ? reading : all || (mode === 'plan' && reading) || (mode !== 'plan' && (await confirm?.(question, kind === 'execute' ? 'command' : reading ? 'read' : 'edit')) === true)
      const want = yes ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always']
      const pick = want.map((w) => r.options?.find((o) => o.kind === w)).find(Boolean)
      return pick ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } }
    },
  })
  const stop = () => sid && conn.notify('session/cancel', { sessionId: sid })
  let sid = null
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const caps = (await conn.hello()).agentCapabilities ?? {}
    // your MCP servers: a remote one where it takes that kind, else only the ones it starts
    const pairs = (o) => Object.entries(o).map(([name, value]) => ({ name, value: String(value) }))
    const mcpServers = mcp.flatMap((x) => (!x.url ? (k.mcpFlag ? [] : [{ name: x.name, command: x.command, args: x.args, env: pairs(x.env) }]) : caps.mcpCapabilities?.[x.sse ? 'sse' : 'http'] ? [{ type: x.sse ? 'sse' : 'http', name: x.name, url: x.url, headers: pairs(x.headers) }] : []))
    let s = null
    if (session && (caps.sessionCapabilities?.resume || caps.loadSession)) {
      loading = true
      s = await conn.call(caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load', { sessionId: session, cwd, mcpServers }).catch(() => null)
      loading = false
      if (s) s.sessionId ??= session
    }
    if (!s && session) text = `(You don't remember this conversation's start: ${k.title} couldn't reopen its session.)\n\n${text}`
    s ??= await conn.call('session/new', { cwd, mcpServers })
    sid = s.sessionId
    for (const [opt, value] of k.modes?.[mode] ?? []) await acpSet(conn, s, opt, value)
    if (model && !k.modelArgs) {
      const o = optionOf(s, 'model')
      await (o ? conn.call('session/set_config_option', { sessionId: sid, configId: o.id, value: model }) : conn.call('session/set_model', { sessionId: sid, modelId: model })).catch((e) => log('cli', `${id}: model ${model}: ${e.message}`))
    }
    const res = await conn.call('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text }] })
    if (res.stopReason === 'cancelled' || signal?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' })
    for (const [, c] of calls) show({ status: 'completed' }, c)
    if (fresh && (caps.sessionCapabilities?.delete || caps.sessionCapabilities?.close)) await conn.call(caps.sessionCapabilities.delete ? 'session/delete' : 'session/close', { sessionId: sid }).catch(() => {})
    return { session: caps.loadSession || caps.sessionCapabilities?.resume ? sid : null }
  } catch (e) {
    if (e.name === 'AbortError' || signal?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' })
    throw failure(id, e.message)
  } finally {
    signal?.removeEventListener('abort', stop)
    conn.close()
  }
}
// one of a session's settings, or its mode; only what it offers
async function acpSet(conn, s, opt, value) {
  try {
    if (opt === 'mode') {
      const o = optionOf(s, 'mode')
      if (o) await conn.call('session/set_config_option', { sessionId: s.sessionId, configId: o.id, value })
      else if (s.modes) await conn.call('session/set_mode', { sessionId: s.sessionId, modeId: value })
    } else {
      const o = s.configOptions?.find((x) => x.id === opt)
      if (o) await conn.call('session/set_config_option', { sessionId: s.sessionId, configId: opt, value: o.type === 'boolean' ? value === 'true' : value })
    }
  } catch (e) {
    log('cli', `set ${opt}=${value}: ${e.message}`)
  }
}
