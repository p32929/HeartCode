// The engine's side of the screen. HeartCode's engine (src/app.js: the App, the Session, the tools, the
// model requests, the settings page) runs in a worker thread; the terminal (src/ui.js, keys, the screen,
// signals) stays on the main thread (src/host.js). What the engine calls on its `ui` goes through here
// as messages: a RemoteUI is handed to the App exactly where a UI was. Calls that draw are sent and
// forgotten (in order); calls that need an answer (confirm, pick, ask, dictate, fullLog) are requests
// with an id, answered by the main thread. What the engine reads of the screen (the permission level,
// the switches, the screen's log for the session file, where the message starts) is mirrored here,
// pushed by the main thread as it changes; what the screen reads of the engine (the status bar, the
// plan, the header, helpers and jobs at work) is pushed from here (sync), never shared.
import { parentPort, workerData } from 'node:worker_threads'
import { AsyncLocalStorage } from 'node:async_hooks'
import { ownAsk, PERMISSIONS } from './ui.js'
import { voiceProblem } from './voice.js'
import { log, logContext, kindsChanged, ownError } from './log.js'

const post = (m) => parentPort.postMessage(m)
if (parentPort) kindsChanged.tell = (logKinds) => post({ logKinds }) // the screen's own lines and errors go in the same logs
export const inWorker = Boolean(parentPort)
export const color = Boolean(workerData?.color) // the terminal's colors, as the main thread sees them (ui.js)

// --- the port: tab-bound messages go to their RemoteUI, the rest to whoever listens ---
const uis = new Map() // tab id → RemoteUI
const handlers = new Map() // message kind → fn(m)
export const on = (kind, fn) => handlers.set(kind, fn)
// everything the main thread asks of the engine arrives here
parentPort?.on('message', (m) => {
  try {
    if ('res' in m) return answer(m)
    if (m.t !== undefined && uis.has(m.t) && !('open' in m)) return uis.get(m.t).handle(m)
    for (const [kind, fn] of handlers) if (kind in m) return fn(m)
  } catch (e) {
    const say = ownError(e, `message from the screen (${Object.keys(m ?? {}).join(',')})`)
    if (say) [...uis.values()][0]?.warn(say)
  }
})

// a request to the main thread, answered by id
let reqId = 0
const pending = new Map()
export const request = (t, m, a = []) => new Promise((resolve) => {
  const id = ++reqId
  pending.set(id, resolve)
  post({ t, req: id, m, a, own: Boolean(ownAsk.getStore()) })
})
const answer = (m) => {
  const r = pending.get(m.res)
  pending.delete(m.res)
  r?.(m)
}

// a pick's items as they can cross to the main thread: their data, not their functions (run(), dup()…)
const flat = (it) => Object.fromEntries(Object.entries(it ?? {}).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v)))

// What the engine knows of a tab's screen: every call the App, the Session and the tools make on `ui`.
export class RemoteUI {
  constructor(t, { full = false, keys = {} } = {}) {
    this.t = t
    this.canFull = full // the terminal can take the full screen (a TTY): fullscreen() turns it on
    this.full = false
    this.noUser = false
    this.beforePlan = undefined
    this.mirror = { permission: 'all', overrides: {}, keys, inCommand: false, queueMode: 'all', hideThinking: false, escArm: 0 }
    // the screen's own properties the engine sets (and reads back): each change goes over as it's made
    for (const k of Object.keys(this.mirror)) Object.defineProperty(this, k, { get: () => this.mirror[k], set: (v) => ((this.mirror[k] = k === 'overrides' ? v ?? {} : v), post({ t, set: { [k]: this.mirror[k] } })), enumerable: true })
    this.log = [''] // the screen's lines, as the main thread has them (pushed as they change: the session file keeps them)
    this.tail = ''
    this.inputMark = undefined
    this.helpers = new Map() // helpers at work (agent.js): label → { model, what it's doing now }
    this.jobs = new Map() // the orchestrator's jobs at work (orchestrator.js)
    this.busySince = null
    this.busyTask = true
    this.waited = 0 // time spent waiting for your answers (not the work's)
    this.asked = 0 // questions open
    this.askedAt = 0
    this.autoPicked = false
    this.ahead = { push: (...texts) => this.cb('ahead', texts) } // messages queued for the next prompt (/voice)
    this.dialogs = new Map()
    this.responses = 0
    this.marks = 0
    this.state = null // () → what the screen draws from (app.js uiState)
    this.lastState = ''
    this.voiceConfig = null // () → { voice, providers }
    this.onMessage = {} // from the main thread: escape(back), interrupt(hasLine), now(line), panel, jobs, closeTab, waiting(q), pref(name, value), menu(kind), ahead
    uis.set(t, this)
  }

  // --- sent and forgotten, in order ---
  send(m, ...a) {
    post({ t: this.t, ui: m, a, own: Boolean(ownAsk.getStore()) || undefined, think: this.thinkMark })
    this.sync()
  }
  print(s = '') { this.send('print', String(s)) }
  write(s) { this.send('write', String(s)) }
  gap() { this.send('gap') }
  step(name, detail = '', who = '', opts = {}) { this.send('step', name, detail, who, opts) }
  result(text = '', opts = {}) { this.send('result', text, opts) }
  liveOutput(lines) { this.send('liveOutput', lines) }
  finishSteps(key) { this.send('finishSteps', key) }
  handover(to, why) { log('warn', `${to} takes over: ${why}`), this.send('handover', to, why) }
  warn(text) { log('warn', text), this.send('warn', text) }
  notice(text, ms, mark) { this.send('notice', text, ms, mark) }
  spinner(label) { this.send('spinner', typeof label === 'function' ? label() : label) }
  stopSpin() { this.send('stopSpin') }
  showText(title, text, toggle) { this.send('showText', title, text, toggle) }
  showPlan() { this.send('showPlan') }
  clear() { this.log = [''], this.send('clear') }
  clearInput() { this.send('clearInput') }
  setMouse(on) { this.send('setMouse', on) }
  recolor(before, after, theme) { this.send('recolor', before, after, theme) }
  toggleThinking(hide) { this.send('toggleThinking', hide) }
  leaveFullscreen() { this.send('leaveFullscreen') }
  fullscreen(opts = {}) { this.full = this.canFull, this.send('fullscreen', opts) }
  submit(line) { this.send('submit', line) }
  dictateIn() { this.send('dictateIn') }
  cancelAsk() { this.send('cancelAsk') }
  osc(s) { this.send('osc', s) } // an escape sequence for the terminal itself (its title)
  render() {
    if (this.renderSoon) return
    this.renderSoon = true
    setImmediate(() => ((this.renderSoon = false), this.send('render')))
  }
  // the whole screen's log at once (a session resumed): the same array, kept (sessions.js knows its parts)
  setLog(lines, lazy) {
    this.log = lines?.length ? lines : ['']
    this.send('setLog', lines, lazy && { size: lazy.size, ph: lazy.ph, dir: lazy.dir, hashes: lazy.hashes })
  }
  busy(later = 0, { task = true } = {}) {
    this.send('busy', later, { task })
    if (!this.full) return
    this.busyTask = task
    this.busySince = Date.now()
    this.waited = 0
  }
  worked() {
    return Date.now() - this.busySince - this.waited - (this.asked ? Date.now() - this.askedAt : 0)
  }
  idle() { this.busySince = null, this.send('idle') }
  close() {
    this.busySince = null
    this.closed = true
    this.onClose?.() // the tabs mirror: this tab leaves the list (as the screen's own close does)
    this.send('close')
  }
  setPermission(mode) {
    log('permissions', mode)
    if (mode === 'plan' && this.permission !== 'plan') this.beforePlan = this.permission
    this.mirror.permission = mode
    this.send('setPermission', mode)
  }
  voiceReady() {
    const { voice = {}, providers = {} } = this.voiceConfig?.() ?? {}
    return !voiceProblem(voice, providers)
  }
  // Everything written inside fn is the model's thinking (the screen marks it, Alt+H folds it)
  thinkBlock(fn, head = true) {
    const was = this.thinkMark
    this.thinkMark = head ? 'TH' : 'TB'
    try {
      return fn()
    } finally {
      this.thinkMark = was
    }
  }
  // A /command's output is taken back out of the conversation once it's done
  mark() {
    const id = ++this.marks
    this.send('mark', id)
    return id
  }
  unmark(id, title) { this.send('unmark', id, title) }
  done() { post({ t: this.t, done: true }) } // this tab's App has ended
  menuLists(kind, lists) { post({ t: this.t, menu: kind, ...lists }) } // a list the menu asked for
  retrying(err, ms, attempt, next) { this.send('retrying', err && { name: err.name, message: err.message, status: err.status, code: err.code }, ms, attempt, next && { model: next.model, provider: next.provider }) }
  // a message with its paste labels swapped for the pasted text (the screen keeps the pastes: it came with the line)
  unpaste(line) { return line === this.lastLine && this.lastUnpasted != null ? this.lastUnpasted : line }

  // A model's reply as it streams: think/text/end on the screen's own response object, by id
  response(who, opts = {}) {
    const id = ++this.responses
    let started = false
    const call = (m, ...a) => post({ t: this.t, resp: id, who, opts, m, a, own: Boolean(ownAsk.getStore()) || undefined, think: this.thinkMark })
    return {
      think: (t) => {
        if (!t || (!started && !String(t).trim())) return // blank thinking before any (some servers send it): nothing to show
        started = true
        call('think', t)
      },
      text: (t) => t && ((started = true), call('text', t)),
      end: () => call('end'),
      // taken back off the screen (full screen only): true when there was something to take back
      discard: () => {
        if (!started) return false
        started = false
        call('discard')
        return true
      },
    }
  }

  // A dialog (the background commands' logs): drawn here, shown there. { title, draw(w, h), key?, click?, close?, toggle? }
  setDialog(d) {
    if (!d) return this.send('dialog', null)
    const id = `${this.t}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`
    const it = { d, size: null, timer: null }
    this.dialogs.set(id, it)
    const draw = () => {
      if (!this.dialogs.has(id) || !it.size) return
      try {
        post({ t: this.t, dialogLines: id, lines: d.draw(...it.size) })
      } catch (e) {
        log('crash', `dialog: ${e.stack}`)
      }
    }
    it.draw = draw
    it.timer = setInterval(draw, 500) // as the screen redraws an open dialog: twice a second
    it.timer.unref()
    this.send('dialog', id, { title: d.title, toggle: d.toggle })
  }

  // --- asked, answered by the main thread ---
  async req(m, ...a) {
    this.asked++
    this.askedAt ||= Date.now()
    try {
      return await request(this.t, m, a)
    } finally {
      if (--this.asked === 0) {
        if (this.busySince) this.waited += Date.now() - this.askedAt
        this.askedAt = 0
      }
    }
  }
  async ask(prompt, opts = {}) {
    const r = await this.req('ask', prompt, opts)
    if (r.inputMark !== undefined) this.inputMark = r.inputMark
    this.lastLine = r.v
    this.lastUnpasted = r.unpasted
    return r.v
  }
  async confirm(question, kind = 'edit') {
    return (await this.req('confirm', question, kind)).v
  }
  async pick(title, items, opts = {}) {
    const auto = opts.auto && { secs: opts.auto.secs, say: opts.auto.say, index: items.indexOf(opts.auto.item) }
    const r = await this.req('pick', title, items.map(flat), { ...opts, auto, fold: opts.fold && { open: opts.fold.open } })
    this.autoPicked = r.autoPicked ?? false
    for (const [i, text] of Object.entries(r.texts ?? {})) if (items[i]) items[i].text = text // their own answer, typed
    if (r.idx === null || r.idx === undefined) return null
    if (Array.isArray(r.idx)) {
      const out = r.idx.map((i) => items[i])
      if (r.cursor != null) out.cursor = items[r.cursor]
      return out
    }
    return items[r.idx] ?? null
  }
  // /select_model's one screen (ui.js selectModels): plain data there and back
  async selectModels(spec) {
    return (await this.req('selectModels', spec)).v
  }
  async dictate() {
    return (await this.req('dictate')).v
  }
  // all of the log, read (the screen reads the parts it hadn't yet)
  async fullLog() {
    const lines = (await this.req('fullLog')).v
    this.log.length = 0
    this.log.push(...lines)
    return this.log
  }
  // a line typed on the plain terminal, after the screen is gone (leaving a worktree)
  async question(prompt) {
    return (await this.req('question', prompt)).v
  }

  // --- from the main thread ---
  cb(name, ...a) { post({ t: this.t, cb: name, a }) }
  handle(m) {
    if ('log' in m) {
      // the screen's lines from `from` on (the open line is written to until its end: it comes again)
      const { from, lines, tail } = m.log
      this.log.length = Math.min(from, this.log.length)
      this.log.push(...lines)
      this.tail = tail
      return
    }
    if (m.set) {
      for (const [k, v] of Object.entries(m.set)) k in this.mirror ? (this.mirror[k] = v) : (this[k] = v)
      return
    }
    if (m.dialog !== undefined) {
      const it = this.dialogs.get(m.dialog)
      if (!it) return
      if (m.close) {
        clearInterval(it.timer)
        this.dialogs.delete(m.dialog)
        it.d.close?.()
        return
      }
      if (m.size) it.size = m.size
      if (m.key) it.d.key?.(m.key)
      if (m.click) it.d.click?.(...m.click)
      it.draw()
      return
    }
    if (m.cb) return this.onMessage[m.cb]?.(...(m.a ?? []))
  }

  // What the screen draws from, pushed when it changes (a few hundred bytes to a few KB): the status bar's
  // items, the header, the plan, helpers and jobs at work, the request in flight, the command names.
  sync() {
    if (this.syncSoon || !this.state) return
    this.syncSoon = setTimeout(() => {
      this.syncSoon = null
      let st
      try {
        st = this.state()
      } catch (e) {
        const say = ownError(e, 'screen state')
        return say && this.warn(say)
      }
      const text = JSON.stringify(st)
      if (text === this.lastState) return
      this.lastState = text
      post({ t: this.t, state: st })
    }, 40)
    this.syncSoon.unref?.()
  }
  // kept fresh while anything can change (the request's time, tokens, background jobs): a few times a second
  // A tab with nothing going on (no task, no helper or job, no background command: this.quiet, app.js) has nothing
  // that changes by itself: looked at every few seconds only (whatever does change it is sent, and sync runs then)
  watch() {
    let last = 0
    this.ticker ??= setInterval(() => {
      if (this.quiet?.() && Date.now() - last < QUIET_MS) return
      last = Date.now()
      this.sync()
    }, 300)
    this.ticker.unref()
  }
}

const QUIET_MS = 5000

// The tabs as the engine sees them: the real ones (src/tabs.js) are the main thread's. list and at follow
// what the main thread says; add() and show() ask it; each tab carries its App once the engine opens it.
export class RemoteTabs {
  constructor() {
    this.list = []
    this.byId = new Map()
    this.at = null
    this.onChange = null
    this.root = ''
    this._locked = false
    this._quitting = false
    this.made = 0
    on('tabs', (m) => this.fromMain(m))
  }
  get locked() { return this._locked }
  set locked(v) { this._locked = v, post({ tabs: 'locked', v }) }
  get quitting() { return this._quitting }
  set quitting(v) { this._quitting = v, post({ tabs: 'quitting', v }) }
  ensure(id, opts = {}) {
    let tab = this.byId.get(id)
    if (!tab) {
      tab = { id, name: opts.name ?? '', app: null, ui: null }
      this.byId.set(id, tab)
      if (!this.list.includes(tab)) this.list.push(tab)
      this.at = tab
    }
    return tab
  }
  // a new tab: made here at once (the caller holds it), opened by the main thread, which asks the engine for its App
  add(opts = {}) {
    const id = `w${++this.made}`
    const tab = this.ensure(id, opts)
    post({ tabs: 'add', id, opts })
    return tab
  }
  show(tab) { if (tab) post({ tabs: 'show', id: tab.id }) }
  // a tab's screen closed while others stay: off the list at once (its own close does the same there)
  closing(tab) {
    if (this.list.length > 1 && this.list.includes(tab) && !this._quitting) this.list.splice(this.list.indexOf(tab), 1)
  }
  fromMain(m) {
    if (m.tabs === 'list') {
      this.list = m.ids.map((id) => this.ensure(id))
      this.at = this.byId.get(m.at) ?? this.at
      this.onChange?.()
    } else if (m.tabs === 'at') this.at = this.byId.get(m.id) ?? this.at
  }
}

// The engine ends (the last tab closed, a quit, a headless run's end): the main thread ends with it,
// with this code. Its exit hooks run first (MCP and language servers, background commands stop).
export const exit = (code = 0) => process.exit(code)
export const restart = (args) => post({ restart: args }) // into a newer HeartCode: the main thread starts it and waits
export const title = (text) => post({ title: text })
export const running = (n) => post({ running: n }) // commands being waited on (a signal while one runs came from it: guard.js)
export const themeIs = (name) => post({ theme: name })
export const tellFatal = (line) => post({ fatal: line }) // why the engine ends, for the main thread to say once the terminal is back
export { logContext, AsyncLocalStorage }
