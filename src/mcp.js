// MCP servers (Model Context Protocol), JSON-RPC 2.0. Configured like Claude Code / Cursor, in
// ~/.heart/mcp.json and <project>/.heartcode/mcp.json:
//   { "mcpServers": { "name": { "command": "npx", "args": [...], "env": {...}, "description": "...", "disabled": false } } }
// or a remote one: { "url": "https://…/mcp", "headers": { … }, "type": "http" | "sse", "oauth": { "clientId": …, "scope": … } }
// A local server talks over its stdin/stdout, one message per line. A remote one over Streamable
// HTTP (or the older HTTP+SSE: "type": "sse", a URL ending in /sse, or when HTTP is refused), and
// signs in with OAuth when it asks (oauth.js). ${VAR} in a URL or header is the environment's VAR.
// A server's tools are offered to the model as tools of their own (mcp__server__tool), from the
// list it gave the last time it ran (kept in ~/.heart/mcp-tools.json, with its instructions): so a
// server starts the first time the model uses it, or once to say its tools; it stops when
// HeartCode exits.
import { trusted } from './trust.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { HOME, readJson, readConfig, writeJson, VERSION } from './config.js'
import { log } from './log.js'
import { spawnCmd, killTree } from './spawn.js'
import { rely } from './guard.js'
import { savedToken, signIn, hasToken } from './oauth.js'
import { fetch } from './http.js' // not the built-in one: see http.js

// Built in: none. HeartCode comes with no MCP servers; you add the ones you want (/settings → MCP
// servers, /mcp, or ~/.heart/mcp.json). Kept as a map so a server could be built in again by name.
export const DEFAULT_SERVERS = {}

// A server's name from how it's started, so nobody has to make one up: the package or program it
// runs, without its scope, version and "mcp"/"server" words (npx -y chrome-devtools-mcp@latest →
// chrome-devtools; uvx mcp-server-fetch → fetch; docker run -i mcp/github → github), or a URL's site
// (https://mcp.notion.com/mcp → notion). taken: names in use (then -2, -3…). The settings page has a copy.
const RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'pipx', 'node', 'python', 'python3', 'deno', 'bun', 'docker', 'pnpm', 'yarn', 'uv'])
const RUNNER_WORDS = new Set(['dlx', 'exec', 'run', 'x', 'tool'])
export function serverName(given, taken = []) {
  const s = String(given ?? '').trim()
  let base = ''
  if (/^https?:\/\//i.test(s)) {
    try {
      const parts = new URL(s).hostname.replace(/^(www|api|mcp)\./, '').split('.')
      base = parts.length > 1 ? parts.at(-2) : parts[0]
    } catch {}
  } else {
    const words = s.match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^(["'])(.*)\1$/, '$2')) ?? []
    const what = words.find((w, i) => !(i === 0 && RUNNERS.has(path.basename(w))) && !w.startsWith('-') && !RUNNER_WORDS.has(w)) ?? words[0] ?? ''
    const pkg = what.replace(/^(@?[^@]+)@.*$/, '$1')
    base = pkg.split(/[\\/]/).pop().replace(/\.(m?js|ts|py)$/, '')
    base = base.replace(/^(mcp[-_]server[-_]|server[-_]|mcp[-_])/, '').replace(/([-_]mcp[-_]server|[-_]mcp|[-_]server)$/, '')
    if (/^(mcp|server|mcp-server)?$/.test(base) && pkg.startsWith('@')) base = pkg.slice(1).split('/')[0] // @playwright/mcp → playwright
  }
  base = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server'
  let name = base
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`
  return name
}

// extra: more configs from the caller (--mcp-config: a file path or JSON text); strict: only those
// (no built-in or configured servers), like Claude Code's --strict-mcp-config.
export function loadServers(root, { extra = [], strict = false, includeDisabled = false } = {}) {
  const merged = strict ? {} : structuredClone(DEFAULT_SERVERS) // yours (below) win on a name
  const own = strict ? [] : [path.join(HOME, 'mcp.json'), root && trusted(root) && path.join(root, '.heartcode', 'mcp.json')].filter(Boolean).map((f) => readConfig(f, {})) // the folder's own: once you said yes to it (trust.js)
  const given = extra.map((c) => {
    const data = /^\s*\{/.test(c) ? JSON.parse(c) : readJson(path.resolve(c), null)
    if (!data) throw new Error(`can't read the MCP config ${c}`)
    return data
  })
  for (const data of [...own, ...given]) {
    for (const [name, cfg] of Object.entries(data.mcpServers ?? {})) merged[name] = { ...merged[name], ...cfg }
  }
  return Object.fromEntries(Object.entries(merged).filter(([, cfg]) => (cfg.command || cfg.url) && (includeDisabled || !cfg.disabled)))
}

const expand = (v) => String(v).replace(/\$\{(\w+)\}/g, (m, k) => process.env[k] ?? '')

// A server's sign-in status, for listings: 'local' (a command, no sign-in), 'in' (remote, a token is
// saved), or 'out' (remote, not signed in — may need it). A server with its own headers/token in the
// config counts as 'in' (it authenticates itself).
export function mcpAuth(cfg) {
  if (!cfg?.url) return 'local'
  if (cfg.headers && Object.keys(cfg.headers).length) return 'in'
  return hasToken(expand(cfg.url)) ? 'in' : 'out'
}

// A server's server-sent events: { event, data }.
async function* sseEvents(body) {
  const dec = new TextDecoder()
  let buf = ''
  let ev = { event: 'message', data: [] }
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, '')
      buf = buf.slice(nl + 1)
      if (!line) {
        if (ev.data.length) yield { event: ev.event, data: ev.data.join('\n') }
        ev = { event: 'message', data: [] }
      } else if (!line.startsWith(':')) {
        const i = line.indexOf(':')
        const [field, value] = i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 1).replace(/^ /, '')]
        if (field === 'event') ev.event = value
        else if (field === 'data') ev.data.push(value)
      }
    }
  }
}

class Server {
  constructor(name, cfg, root, hub) {
    Object.assign(this, { name, cfg, root, hub, next: 1, pending: new Map(), child: null, ready: null, tools: null })
  }

  get url() {
    return this.cfg.url && expand(this.cfg.url)
  }

  start(signal) {
    this.ready ??= (async () => {
      const init = () => this.request('initialize', { protocolVersion: '2025-06-18', capabilities: { roots: {} }, clientInfo: { name: 'heartcode', version: VERSION } }, this.url ? 600_000 : 120_000, signal) // remote: time to sign in
      let r
      if (this.url) {
        const type = this.cfg.type ?? this.cfg.transport
        log('mcp', `connecting to ${this.name}: ${this.url}`)
        this.sse = type === 'sse' || (!type && /\/sse\/?$/.test(new URL(this.url).pathname))
        if (this.sse) {
          try {
            await this.#openSse(signal)
          } catch (e) {
            if (type || !(e.status >= 400 && e.status < 500)) throw e
            log('mcp', `${this.name}: no HTTP+SSE (${e.status}); trying Streamable HTTP`)
            this.sse = false // only guessed from the URL
            this.noSse = true
          }
        }
        try {
          r = await init()
        } catch (e) {
          if (type || this.sse || this.noSse || ![400, 404, 405].includes(e.status)) throw e
          log('mcp', `${this.name}: no Streamable HTTP (${e.status}); trying HTTP+SSE`)
          this.sse = true
          await this.#openSse(signal)
          r = await init()
        }
      } else r = await this.#spawn(init)
      this.protocol = r?.protocolVersion
      this.instructions = typeof r?.instructions === 'string' ? r.instructions.trim() : ''
      this.#send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    })().catch((e) => {
      this.stop() // failed to start: the next use tries again
      throw e
    })
    return this.ready
  }

  async #spawn(init) {
    const { command, args = [], env = {} } = this.cfg
    log('mcp', `starting ${this.name}: ${command} ${args.join(' ')}`)
    const cwd = this.cfg.scratchCwd ? scratchDir(this.root, this.name) : (this.root ?? undefined) // in the project, so a relative path in its config works; a browser gets a scratch dir instead
    const child = (this.child = rely(spawnCmd(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' })))
    let buf = ''
    child.stdout.setEncoding('utf8') // a character split between two chunks stays whole
    child.stdout.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) this.#receive(line)
      }
    })
    child.stderr.on('data', (d) => log('mcp', `${this.name} stderr: ${String(d).trim()}`))
    child.stdin.on('error', (e) => log('mcp', `${this.name} stdin: ${e.message}`)) // it quit while being written to (EPIPE): its exit says so, not a crash
    const gone = new Promise((_, reject) => {
      child.on('error', (e) => reject(new Error(`${this.name} could not start: ${e.message}`)))
      child.on('exit', (code) => {
        // a server started again since: this old one's exit is nothing to the new one
        if (this.child === child) {
          this.ready = null
          this.#failAll(new Error(`${this.name} stopped (exit ${code})`))
        }
        reject(new Error(`${this.name} stopped (exit ${code})`))
      })
    })
    gone.catch(() => {})
    return Promise.race([init(), gone])
  }

  #failAll(err) {
    for (const { reject } of this.pending.values()) reject(err)
    this.pending.clear()
  }

  // An HTTP request to the server, signed in: a saved token goes with it; a 401 refreshes it, or
  // signs in (the browser opens) once.
  async #http(url, init, signal) {
    this.token ??= await savedToken(this.url)
    for (let attempt = 0; ; attempt++) {
      const headers = { ...Object.fromEntries(Object.entries(this.cfg.headers ?? {}).map(([k, v]) => [k, expand(v)])), ...init.headers, ...(this.token && { authorization: `Bearer ${this.token}` }) }
      const res = await fetch(url, { ...init, headers, signal: init.signal ?? signal })
      if (res.status === 401 && attempt === 0) {
        const how = res.headers.get('www-authenticate') ?? ''
        await res.body?.cancel()
        this.token = (this.token && (await savedToken(this.url, { force: true }))) || (await this.#signIn(how, signal))
        continue
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw Object.assign(new Error(`${this.name}: ${res.status} from ${url}${text ? `: ${text.slice(0, 200)}` : ''}`), { status: res.status })
      }
      return res
    }
  }

  #signIn(how, signal) {
    const open = this.hub.onSignIn
    if (!open) throw new Error(`${this.name} needs a sign-in first: start heartcode and run /login_mcp ${this.name}`)
    return signIn(this.url, how, (link) => open(this.name, link), { signal, oauth: this.cfg.oauth })
  }

  // HTTP+SSE (the older transport): a stream of events from the server; the first names where
  // to POST messages, the rest are its messages.
  async #openSse(signal) {
    this.abort?.abort()
    this.abort = new AbortController()
    const res = await this.#http(this.url, { method: 'GET', headers: { accept: 'text/event-stream' }, signal: this.abort.signal }, signal)
    const events = sseEvents(res.body)
    for (;;) {
      const { value, done } = await events.next()
      if (done) throw new Error(`${this.name} closed its event stream before saying where to send messages`)
      if (value.event === 'endpoint') {
        this.endpoint = new URL(value.data, this.url).href
        break
      }
    }
    ;(async () => {
      for await (const ev of events) if (ev.event === 'message') this.#receive(ev.data)
    })()
      .catch((e) => log('mcp', `${this.name} event stream: ${e.message}`))
      .finally(() => {
        if (this.abort?.signal.aborted) return
        this.ready = null
        this.#failAll(new Error(`${this.name} closed the connection`))
      })
  }

  // Streamable HTTP: each message is a POST; the answer is JSON or a stream of events.
  // (HTTP+SSE: answers come on the event stream instead.)
  async #post(msg) {
    const headers = { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...(this.session && { 'mcp-session-id': this.session }), ...(this.protocol && { 'mcp-protocol-version': this.protocol }) }
    const res = await this.#http(this.sse ? this.endpoint : this.url, { method: 'POST', headers, body: JSON.stringify(msg) })
    this.session = res.headers.get('mcp-session-id') ?? this.session
    const type = res.headers.get('content-type') ?? ''
    if (this.sse || res.status === 202 || !res.body) return void (await res.body?.cancel())
    if (type.includes('text/event-stream')) {
      for await (const ev of sseEvents(res.body)) if (ev.event === 'message') this.#receive(ev.data)
    } else {
      const text = await res.text()
      if (text.trim()) for (const m of [JSON.parse(text)].flat()) this.#receive(m)
    }
  }

  #send(msg) {
    if (!this.url) {
      if (!this.child?.stdin.writable) {
        log('mcp', `${this.name}: not running, ${msg.method ?? 'reply'} not sent`) // stopped, or gone
        const p = this.pending.get(msg.id)
        if (p) this.pending.delete(msg.id), p.reject(new Error(`${this.name} isn't running`)) // not left waiting
        return
      }
      return this.child.stdin.write(JSON.stringify(msg) + '\n')
    }
    this.#post(msg).catch((e) => {
      const p = this.pending.get(msg.id)
      if (!p) return log('mcp', `${this.name}: ${e.message}`)
      this.pending.delete(msg.id)
      p.reject(e)
    })
  }

  #receive(line) {
    let msg = line
    if (typeof line === 'string') {
      try {
        msg = JSON.parse(line)
      } catch {
        return log('mcp', `${this.name} sent a non-JSON line: ${line.slice(0, 200)}`)
      }
    }
    if (!msg || typeof msg !== 'object') return
    // a long call saying it's still at work: its time to answer starts again
    if (msg.method === 'notifications/progress') return this.pending.get(msg.params?.progressToken)?.alive?.()
    if (msg.id !== undefined && (msg.result !== undefined || msg.error) && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id)
      this.pending.delete(msg.id)
      return msg.error ? reject(new Error(`${this.name}: ${msg.error.message ?? JSON.stringify(msg.error)}`)) : resolve(msg.result)
    }
    // requests from the server: answer the common ones, decline the rest
    if (msg.id !== undefined && msg.method) {
      if (msg.method === 'ping') return this.#send({ jsonrpc: '2.0', id: msg.id, result: {} })
      // the project folder: servers that read or write files (screenshots, traces) may use it
      if (msg.method === 'roots/list') return this.#send({ jsonrpc: '2.0', id: msg.id, result: { roots: this.root ? [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }] : [] } })
      return this.#send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `HeartCode does not support ${msg.method}` } })
    }
  }

  // timeout: how long it may go without answering, or saying it's still at work (a tool call asks
  // for progress notifications; each one gives it the time again)
  request(method, params, timeout = 120_000, signal) {
    return new Promise((resolve, reject) => {
      const id = this.next++
      let timer
      const alive = () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`${this.name} did not answer ${method} within ${timeout / 1000}s`))
        }, timeout)
      }
      alive()
      if (method === 'tools/call') params = { ...params, _meta: { ...params?._meta, progressToken: id } }
      const done = (fn) => (v) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        fn(v)
      }
      const onAbort = () => {
        this.pending.delete(id)
        done(reject)(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, { resolve: done(resolve), reject: done(reject), alive })
      this.#send({ jsonrpc: '2.0', id, method, params })
    })
  }

  async listTools(signal) {
    await this.start(signal)
    if (!this.tools) {
      this.tools = []
      let cursor
      do {
        const r = await this.request('tools/list', cursor ? { cursor } : {}, 120_000, signal)
        this.tools.push(...[r?.tools ?? []].flat().filter((t) => typeof t?.name === 'string'))
        cursor = r.nextCursor
      } while (cursor)
      this.hub.remember(this)
    }
    return this.tools
  }

  async call(tool, args, signal) {
    await this.start(signal)
    if (!this.tools) this.listTools().catch(() => {}) // started from the saved list: what it has now, for next time
    return this.request('tools/call', { name: tool, arguments: args ?? {} }, 300_000, signal)
  }

  stop() {
    if (this.url) {
      this.abort?.abort()
      Object.assign(this, { ready: null, session: null, endpoint: null })
      this.#failAll(new Error(`${this.name} was stopped`))
      return
    }
    if (!this.child) return
    if (!killTree(this.child.pid)) try { this.child.kill() } catch {}
    this.child = null
    this.ready = null
    this.#failAll(new Error(`${this.name} was stopped`)) // calls waiting on it fail now (its exit comes later, ignored)
  }
}

const TOOLS_FILE = path.join(HOME, 'mcp-tools.json')
const keyOf = (cfg) => crypto.createHash('sha256').update(JSON.stringify(cfg)).digest('hex').slice(0, 16)

// A throwaway working directory for a server (the browser), so files it writes by a relative path
// don't land in the project. One per project, under the OS temp dir.
function scratchDir(root, name) {
  const dir = path.join(os.tmpdir(), 'heartcode', name, crypto.createHash('sha256').update(root ?? '').digest('hex').slice(0, 12))
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch {}
  return dir
}

// All configured servers for a project; nothing runs until a server is first used.
// onSignIn(name, url): set by the screen, to show a remote server's sign-in page (none headless).
export class Mcp {
  constructor(root, opts) {
    this.servers = new Map(Object.entries(loadServers(root, opts)).map(([name, cfg]) => [name, new Server(name, cfg, root, this)]))
    this.onExit = () => this.stopAll()
    process.on('exit', this.onExit)
  }

  // Done with it (replaced after the config changed): servers stop, the exit hook goes.
  dispose() {
    this.stopAll()
    process.off('exit', this.onExit)
  }

  get names() {
    return [...this.servers.keys()]
  }

  get(name) {
    return this.servers.get(name)
  }

  // Each server's { tools, instructions }, for the model: the list saved the last time it ran
  // (with the same config), else asked for now, waiting at most `wait` ms; a server that hasn't
  // answered by then (it may still be starting: npx downloads it the first time) or failed to
  // start isn't in the result. It's tried again next time, and its list is saved once it answers.
  async catalog(signal, wait = 15_000) {
    const saved = readJson(TOOLS_FILE, {})
    const out = new Map()
    const asks = []
    for (const [name, sv] of this.servers) {
      const hit = sv.tools ? { tools: sv.tools, instructions: sv.instructions ?? '' } : saved[name]?.key === keyOf(sv.cfg) ? saved[name] : null
      if (hit) out.set(name, { tools: hit.tools, instructions: hit.instructions ?? '' })
      else if (!sv.failed) asks.push(sv.listTools(signal).then((tools) => out.set(name, { tools, instructions: sv.instructions ?? '' }), (e) => {
        if (e.name === 'AbortError') return
        sv.failed = true // not waited for again in this run; still usable through the mcp tool
        log('mcp', `${name}: could not list its tools: ${e.message}`)
      }))
    }
    if (asks.length) {
      let timer
      await Promise.race([Promise.all(asks), new Promise((r) => (timer = setTimeout(r, wait)))])
      clearTimeout(timer)
    }
    return out
  }

  // A server's tools, saved for the next run (the config's hash, not the config: it may hold keys).
  remember(sv) {
    const saved = readJson(TOOLS_FILE, {})
    saved[sv.name] = { key: keyOf(sv.cfg), tools: sv.tools, instructions: sv.instructions ?? '', at: new Date().toISOString() }
    try {
      writeJson(TOOLS_FILE, saved)
    } catch (e) {
      log('mcp', `could not save ${sv.name}'s tools: ${e.message}`)
    }
  }

  stopAll() {
    for (const s of this.servers.values()) s.stop()
  }
}
