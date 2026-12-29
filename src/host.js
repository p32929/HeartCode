// The main thread: only the terminal. It draws the screen (src/ui.js), reads keys, the mouse and pastes,
// owns the alternate screen, the tabs (src/tabs.js), the signals and the process's exit. Everything
// else (the App, the Session, model requests, tools, compaction, the orchestrator's jobs, sessions on
// disk, the settings page: src/app.js) runs in one worker thread, the engine (src/engine.js), so a slow
// step there never stops a key, a frame or Esc here. The two talk in messages (src/remote-ui.js has the
// engine's side): the engine sends what to draw and asks its questions; the screen sends keys' meaning
// (Esc, Ctrl+C, a command typed while it works), answers, and what the engine reads of the screen (the
// permission level, the log of lines for the session file). Nothing is shared between the threads.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { Worker } from 'node:worker_threads'
import { spawn } from 'node:child_process'
import { UI, c, setTheme, width, ownAsk, rank, DEFAULT_KEYS } from './ui.js'
import { Tabs } from './tabs.js'
import { statusLine } from './statusbar.js'
import { RIGHT_AWAY, ARGS, isCommandLine, NEWLINE_KEY } from './commands.js'
import { readJson, CONFIG_FILE, VERSION, AUTO_MODEL, isAuto } from './config.js'
import { log, logKinds, ownError, useRequestLog, writeCrash, crashWhere } from './log.js'
import { readPart } from './parts.js'
import { ignoreSignal } from './guard.js'

const ENGINE = new URL('./engine.js', import.meta.url)

export class Host {
  // kind: 'tui' (the full screen, tabs), 'task' (one task on a plain terminal), 'own' (the engine owns
  // the terminal's input and output: headless, an editor, `heart models`…)
  constructor({ argv, kind, color, worker = null }) {
    Object.assign(this, { argv, kind, color })
    this.tabs = null // the Tabs (full screen)
    this.byKey = new Map() // tab key → tab (its ui, its state)
    this.running = 0 // commands the engine waits on (a signal while one runs came from it: guard.js)
    this.made = 0
    this.generation = 0
    if (worker) this.adopt(worker) // started by bin/heartcode.js before this code loaded
    else this.start()
    for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
      process.removeAllListeners(sig) // bin/heart.js's own (--temp: exit at once) would skip the engine's clean end; its exit hook still runs
      process.on(sig, () => {
        if (ignoreSignal(sig, this.running)) return log('exit', `got ${sig} while a command runs: ignored (a second one within 5 seconds ends HeartCode)`)
        log('exit', `got ${sig}`)
        this.shutdown(128 + { SIGTERM: 15, SIGHUP: 1, SIGINT: 2 }[sig])
      })
    }
    // A bug in HeartCode's screen itself: logged and said, and it goes on; only before the screen is up does it stop.
    process.on('uncaughtException', (e) => {
      if (this.active()?.full) return this.caught(e, 'screen error')
      this.die('screen crash', e)
    })
    process.on('unhandledRejection', (e) => (e?.name === 'AbortError' ? log('crash', 'unhandled rejection:', e.stack) : this.caught(e, 'unhandled rejection')))
  }

  // An error of HeartCode's own on this thread: said once, on the screen (without one, on stderr)
  caught(e, what) {
    const say = ownError(e, what)
    if (!say) return
    const ui = this.active()
    if (!ui?.full) return void console.error(say)
    try {
      ui.warn(say)
    } catch {}
  }
  // The end: the terminal put back first, then what happened and where the whole of it is
  die(what, e) {
    const file = writeCrash(what, e)
    log('crash', e?.stack ?? e)
    this.restore()
    console.error(`${c.red('crash:')} HeartCode stopped: ${e?.message ?? e} (${crashWhere(file)})`)
    process.exit(1)
  }
  restore() {
    for (const t of this.byKey.values()) {
      try {
        t.ui?.close()
      } catch {}
    }
  }

  active() {
    return this.tabs ? this.tabs.at?.ui : this.byKey.get('m1')?.ui
  }

  // The engine: one worker thread for every tab. Its stdin is the terminal's when it owns the terminal.
  start() {
    this.generation++
    this.attach_(new Worker(ENGINE, { argv: this.argv, execArgv: [], stdin: this.kind === 'own', workerData: { color: this.color, kind: this.kind, generation: this.generation } }))
  }
  // the engine bin/heartcode.js started: what it said meanwhile (early) is taken in now
  adopt({ worker, early, keep, died = {} }) {
    this.generation = 1
    worker.off('message', keep)
    this.attach_(worker)
    for (const m of early) this.onMessage(m)
    if (died.code !== undefined) setImmediate(() => ((this.crashed = died.error ?? null), this.onExit(died.code)))
  }
  attach_(worker) {
    this.worker = worker
    this.crashed = null
    worker.on('message', (m) => this.onMessage(m))
    worker.on('error', (e) => (this.crashed = e))
    worker.on('exit', (code) => this.onExit(code))
    if (this.kind === 'own') process.stdin.isTTY ? worker.stdin.end() : process.stdin.pipe(worker.stdin) // the prompt on stdin, stream-json messages, an editor's protocol
  }
  post(m) {
    this.worker.postMessage(m)
  }

  // The engine ended: a quit, the last tab closed, a headless run's end: this process ends with it. A
  // crash (not an exit it chose): the screen stays, a new engine takes over, each tab's conversation
  // is opened again where its last save left it.
  onExit(code) {
    if (this.stopping) return this.stopping(code)
    if (this.crashed && this.kind !== 'own') return this.recover(this.crashed)
    if (this.crashed) return this.die('engine crash', this.crashed)
    this.restore()
    if (this.fatal) console.error(this.fatal) // the engine's last words, on the terminal as it was
    setImmediate(() => process.exit(code)) // after what it wrote last has gone out
  }
  recover(e) {
    log('error', `the engine crashed and is started again: ${e.stack ?? e}`)
    // one that dies as it starts, again and again, is not started for ever
    this.restarts = (this.restarts ?? []).filter((at) => Date.now() - at < 30_000).concat(Date.now())
    if (this.restarts.length > 3) return this.die('engine crashes again and again', e)
    const where = crashWhere(writeCrash('engine crash (started again)', e))
    this.start()
    for (const t of this.byKey.values()) {
      if (!t.ui || t.ui.closed) continue
      try {
        t.ui.idle()
        t.ui.cancelAsk()
        t.ui.setDialog(null)
        t.ui.warn(`HeartCode's engine hit an error and was started again: ${e.message} (the conversation goes on from its last save · ${where})`)
      } catch {}
      Object.assign(t, { marks: new Map(), responses: new Map(), dialog: null })
      this.post({ t: t.key, open: { ...t.opts, recover: true, root: t.state?.root ?? t.opts.root, chat: t.state?.started && t.state?.chatId ? { id: t.state.chatId } : null } })
    }
  }
  // Ends the engine (its exit hooks stop MCP and language servers and background commands), then this process.
  shutdown(code = 0) {
    if (this.stopping) return
    for (const t of this.byKey.values()) t.ui?.close()
    const done = (c) => {
      clearTimeout(timer)
      setImmediate(() => process.exit(c ?? code))
    }
    const timer = setTimeout(() => this.worker.terminate().then(() => done(code), () => done(code)), 3000) // stuck: ended the hard way
    timer.unref()
    this.stopping = () => done(code)
    this.post({ shutdown: code })
  }

  // ---- a tab's screen (full screen: one per tab; a plain terminal: one) ----
  // Tabs (src/tabs.js) makes the tab's input and output and calls this: its UI is made here, at once,
  // and the engine is asked for its App; the promise ends with the tab.
  open(tab, o = {}) {
    tab.key = o.key ?? `m${++this.made}`
    const ui = new UI(tab.input ? { input: tab.input, output: tab.output } : {})
    if (tab.hooks) Object.assign(ui, tab.hooks)
    const opts = { ...o, key: undefined, n: tab.id ?? 1, full: Boolean(ui.input.isTTY && ui.out.isTTY && process.env.TERM !== 'dumb') }
    Object.assign(tab, { ui, opts, root: o.root ?? this.cwd, marks: new Map(), responses: new Map(), dialog: null, state: null })
    this.byKey.set(tab.key, tab)
    this.attach(tab)
    this.post({ t: tab.key, open: opts })
    this.post({ t: tab.key, set: { keys: ui.keys } })
    return new Promise((resolve) => (tab.done = resolve))
  }

  // What the screen asks the engine, and what it draws from (the engine's state, pushed)
  attach(tab) {
    const { ui } = tab
    const st = () => tab.state ?? {}
    const cb = (name, ...a) => this.post({ t: tab.key, cb: name, a })
    ui.onEscape = () => {
      ui.notice('') // "Press Esc again to stop" is done with
      // stopped by you: the queue isn't sent, it's back in the input (with what's typed there), to edit or drop
      const back = !ui.sendNow && ui.ahead.length ? [...ui.ahead.splice(0), ui.rl?.line].filter(Boolean).join('\n') : null
      cb('escape', back)
    }
    ui.onInterrupt = () => cb('interrupt', Boolean(ui.rl?.line))
    ui.onPanel = () => cb('panel')
    ui.onJobs = () => cb('jobs')
    ui.onWaiting = (q) => cb('waiting', q)
    ui.onThinking = (show) => cb('pref', 'showThinking', show)
    ui.onQueueMode = (mode) => cb('pref', 'queue', mode)
    ui.onPermission = (mode) => (this.post({ t: tab.key, set: { permission: ui.permission, beforePlan: ui.beforePlan } }), cb('pref', 'permissions', mode))
    ui.onDoubleEscape = () => '/rewind'
    ui.onCloseTab = () => {
      if (!ui.asking) return cb('closeTab', true) // working: asked over the work
      if (!ui.histOn || ui.menu.pick) return ui.notice('Answer this first, then Alt+W', 2000)
      ui.submit('/close_tab') // at the prompt: asked in its turn, like a typed /close_tab
    }
    // a command typed while it works: run now, beside the task, if it leaves the conversation alone
    ui.onNow = (line) => {
      if (!RIGHT_AWAY.has(/^\/([\w-]+)/.exec(line)?.[1]) || !isCommandLine(line, st().skills)) return false
      cb('now', line)
      return true
    }
    ui.isCommand = (l) => isCommandLine(l, st().skills)
    ui.suggest = (line, cursor) => this.suggest(tab, line, cursor)
    ui.status = (cols) => statusLine(cols, st().status)
    ui.header = (cols) => this.header(tab, cols)
    ui.todos = () => st().todos ?? []
    ui.requestSince = () => st().inFlight ?? null
    ui.waitingFor = () => st().model ?? null
    ui.sessionNumber = () => st().num
    ui.jobNumbers = (j) => j.nums ?? ''
    ui.voiceConfig = () => (({ voice, providers }) => ({ voice, providers }))(readJson(CONFIG_FILE, {}))
    ui.onLog = () => this.syncLog(tab) // the screen's lines, over to the engine as they change (the session file keeps them)
    ui.folder = tab.root
  }

  // Pinned to the top of the screen; /clear_chat and scrolling leave it alone.
  header(tab, cols = 100) {
    const s = tab.state ?? {}
    const { ui } = tab
    const home = process.env.HOME
    const root = s.root ?? tab.root ?? ''
    const where = home && root.startsWith(home) ? '~' + root.slice(home.length) : root
    const room = cols - 2 - width(`♥ HeartCode ${VERSION}  `) // the folder's own name (its end) stays in sight
    // the keys only until the first message: after that the room is the conversation's (/help has them all)
    const keys = s.started ? [] : [['/', 'commands'], ['@', 'attach a file'], ...(ui.voiceReady?.() ? [['Space', 'talk']] : []), [NEWLINE_KEY, 'new line'], ['Esc Esc', 'go back to a message'], ['Shift+Tab', 'permissions'], ...(ui.keyFor('new_tab') ? [[ui.keyFor('new_tab'), 'new tab']] : [])]
    // the keys: on a second line when they don't fit one, broken between keys (never inside one)
    const rows = []
    for (const kd of keys) {
      const row = rows.at(-1)
      if (row && width([...row, kd].map((x) => x.join(' ')).join(' · ')) <= cols - 2) row.push(kd)
      else rows.push([kd])
    }
    return [
      `${c.brand('♥')} ${c.bright(c.bold('HeartCode'))} ${c.faint(VERSION)}  ${c.muted(width(where) > room - 12 ? '…' + where.slice(-(room - 13)) : where)}${s.num ? c.faint(`  · session #${s.num}`) : ''}`,
      ...rows.map((row) => row.map(([k, d]) => `${c.muted(k)} ${c.faint(d)}`).join(c.ghost(' · '))),
      ...(rows.length ? [''] : []),
    ]
  }

  // What the menu under the prompt offers for the text before the cursor: commands, a command's choices,
  // the models (asked of the engine, kept 5 s), @files (the same)
  suggest(tab, line, cursor) {
    const { ui } = tab
    const s = tab.state ?? {}
    const before = line.slice(0, cursor)
    const end = cursor + (/^\S*/.exec(line.slice(cursor))?.[0].length ?? 0)
    let m = /^\/(\S*)$/.exec(before)
    if (m) {
      // the menu says each in a few words (/help says all of it); just "/": the ones you used last first
      let items = (s.commands ?? []).map(([value, desc, args]) => ({ value, desc: desc?.split(/ · |: |; | \(/)[0], space: args, start: 0, end }))
      if (!m[1]) {
        const used = [...new Set([...(ui.history?.() ?? [])].reverse().map((l) => /^\/\S+/.exec(l)?.[0]).filter(Boolean))]
        const at = (x) => (used.includes(x.value) ? used.indexOf(x.value) : Infinity)
        items = [...items].sort((a, b) => at(a) - at(b))
      }
      const hits = m[1] ? rank(items, '/' + m[1]) : items
      return hits.length === 1 && hits[0].value === before ? [] : hits
    }
    m = /^\/(\w+)\s+(?:(\S+)\s+)?(\S*)$/.exec(before)
    if (m) {
      const [, cmd, first, typed] = m
      const start = cursor - typed.length
      const opts = (list) => rank(list.map(([value, desc]) => ({ value, desc, start, end })), typed)
      if (ARGS[cmd] && !first) return opts(ARGS[cmd])
      if ((cmd === 'select_model' || cmd === 'workers') && !first) {
        const mm = this.menuOf(tab, 'models')
        if (!mm) return []
        const items = mm.models.map((x) => ({ ...x, start, end }))
        if (cmd === 'workers') return rank([...mm.workers.map((x) => ({ ...x, start, end })), ...items], typed).slice(0, 200)
        return rank([{ value: AUTO_MODEL, desc: mm.auto, start, end }, ...items], typed).slice(0, 200)
      }
      return []
    }
    m = /(?:^|\s)@(\S*)$/.exec(before)
    if (m) {
      const start = cursor - m[1].length
      const files = this.menuOf(tab, 'files')?.files ?? []
      return rank(files.map((f) => ({ value: f, start, end, space: true, insertOnly: true })), m[1]).slice(0, 50)
    }
    return []
  }
  // a list the engine builds (the models and what each can do, the project's files): asked for, kept 5 s;
  // the menu is drawn again when it comes
  menuOf(tab, kind) {
    const have = tab.menus?.[kind]
    if ((!have || Date.now() - have.at > 5000) && !tab.menuBusy?.[kind]) {
      ;(tab.menuBusy ??= {})[kind] = true
      this.post({ t: tab.key, menu: kind })
    }
    return have
  }

  // The screen's lines, to the engine: what's new since the last time (the open line again: it's
  // written to until its end), or from where the screen changed earlier lines (a step's result, a
  // command's output taken back, a part read in)
  syncLog(tab) {
    const { ui } = tab
    const L = ui.log
    const p = (tab.logPush ??= { log: null, len: 0, last: undefined })
    let from = ui.logDirty ?? Infinity
    ui.logDirty = undefined
    if (p.log !== L) from = 0
    else if (L.length !== p.len || L.at(-1) !== p.last) from = Math.min(from, Math.max(0, p.len - 1))
    if (from === Infinity) return
    from = Math.min(from, L.length)
    this.post({ t: tab.key, log: { from, lines: L.slice(from), tail: ui.tail } })
    Object.assign(p, { log: L, len: L.length, last: L.at(-1) })
  }

  // ---- from the engine ----
  onMessage(m) {
    try {
      if ('fatal' in m) return void (this.fatal = m.fatal)
      if (m.t !== undefined) return this.onTab(m)
      if (m.tabs) return this.onTabs(m)
      if ('exit' in m) return this.shutdown(m.exit)
      if ('theme' in m) return setTheme(m.theme)
      if ('logKinds' in m) return void Object.assign(logKinds, m.logKinds)
      if ('running' in m) return void (this.running = m.running)
      if ('title' in m) return void (process.stdout.isTTY && process.stdout.write(m.title))
      if ('restart' in m) return this.restart(m.restart)
    } catch (e) {
      this.caught(e, `message from the engine (${Object.keys(m ?? {}).join(',')})`)
    }
  }
  onTabs(m) {
    const tabs = this.tabs
    if (!tabs) return
    const tab = tabs.list.find((t) => t.key === m.id)
    if (m.tabs === 'add') tabs.add({ ...m.opts, key: m.id })
    else if (m.tabs === 'show') tabs.show(tab)
    else if (m.tabs === 'locked') tabs.locked = m.v
    else if (m.tabs === 'quitting') tabs.quitting = m.v
  }
  onTab(m) {
    const tab = this.byKey.get(m.t)
    if (!tab) return
    const { ui } = tab
    const inOwn = (fn) => (m.own ? ownAsk.run(true, fn) : fn())
    const think = (fn) => (m.think ? ui.thinkBlock(fn, m.think === 'TH') : fn())
    if ('done' in m) return tab.done?.()
    if (m.state) return this.onState(tab, m.state)
    if (m.menu) {
      ;(tab.menus ??= {})[m.menu] = { ...m, at: Date.now() }
      if (tab.menuBusy) tab.menuBusy[m.menu] = false
      return ui.refreshMenu?.()
    }
    if (m.req) return this.onRequest(tab, m, inOwn)
    if (m.resp) {
      let r = tab.responses.get(m.resp)
      if (!r) tab.responses.set(m.resp, (r = inOwn(() => ui.response(m.who, m.opts))))
      inOwn(() => think(() => r[m.m]?.(...m.a)))
      if (m.m === 'end' || m.m === 'discard') tab.responses.delete(m.resp)
      return
    }
    if (m.dialogLines !== undefined) {
      if (tab.dialog?.id !== m.dialogLines) return
      tab.dialog.lines = m.lines
      return ui.render()
    }
    if (m.set) {
      for (const [k, v] of Object.entries(m.set)) ui[k] = k === 'keys' ? { ...DEFAULT_KEYS, ...v } : v
      return ui.render()
    }
    if (m.ui) return inOwn(() => think(() => this.call(tab, m.ui, m.a)))
  }
  call(tab, name, a) {
    const { ui } = tab
    switch (name) {
      case 'setLog': {
        const [lines, lazy] = a
        const loader = lazy && {
          size: lazy.size,
          ph: lazy.ph,
          load: (n) => {
            let got = []
            try {
              got = readPart(lazy.dir, lazy.hashes[n], []).slice(0, lazy.size) // plain or compressed (parts.js)
            } catch {}
            while (got.length < lazy.size) got.push('')
            return got
          },
        }
        return ui.setLog(lines, loader)
      }
      case 'recolor': {
        const [before, after, theme] = a
        if (theme) setTheme(theme)
        return ui.recolor(before, after)
      }
      case 'osc':
        return void (process.stdout.isTTY && process.stdout.write(a[0]))
      case 'mark':
        return tab.marks.set(a[0], ui.mark())
      case 'unmark': {
        const mk = tab.marks.get(a[0])
        tab.marks.delete(a[0])
        return mk && ui.unmark(mk, a[1])
      }
      case 'dialog': {
        const [id, d] = a
        if (!id) return ui.setDialog(null)
        tab.dialog = { id, lines: [''], size: null }
        return ui.setDialog({
          title: d.title,
          toggle: d.toggle,
          draw: (w, h) => {
            const dl = tab.dialog
            if (dl?.id !== id) return ['']
            if (!dl.size || dl.size[0] !== w || dl.size[1] !== h) (dl.size = [w, h]), this.post({ t: tab.key, dialog: id, size: dl.size })
            return dl.lines
          },
          key: (key) => this.post({ t: tab.key, dialog: id, key: { name: key.name, ctrl: key.ctrl, meta: key.meta, shift: key.shift, wheel: key.wheel } }),
          click: (col, row) => this.post({ t: tab.key, dialog: id, click: [col, row] }),
          close: () => {
            this.post({ t: tab.key, dialog: id, close: true })
            if (tab.dialog?.id === id) tab.dialog = null
          },
        })
      }
      default:
        return ui[name]?.(...a)
    }
  }
  async onRequest(tab, m, inOwn) {
    const { ui } = tab
    const asked = this.worker // the engine that asked: an answer never goes to the one started after it crashed
    const reply = (r) => this.worker === asked && this.post({ t: tab.key, res: m.req, ...r })
    try {
      switch (m.m) {
        case 'ask': {
          const v = await inOwn(() => ui.ask(...m.a))
          return reply({ v, inputMark: ui.inputMark, unpasted: v === null ? null : ui.unpaste(v) })
        }
        case 'confirm':
          return reply({ v: await inOwn(() => ui.confirm(...m.a)) })
        case 'pick': {
          const [title, items, opts = {}] = m.a
          const auto = opts.auto && opts.auto.index >= 0 ? { ...opts.auto, item: items[opts.auto.index] } : null
          const got = await inOwn(() => ui.pick(title, items, { ...opts, auto }))
          const texts = Object.fromEntries(items.map((it, i) => [i, it.text]).filter(([, t]) => t !== undefined))
          const idx = got === null || got === undefined ? null : Array.isArray(got) ? got.map((x) => items.indexOf(x)) : items.indexOf(got)
          return reply({ idx, cursor: got?.cursor ? items.indexOf(got.cursor) : null, texts, autoPicked: ui.autoPicked })
        }
        case 'selectModels':
          return reply({ v: await inOwn(() => ui.selectModels(m.a[0])) })
        case 'dictate':
          return reply({ v: await ui.dictate() })
        case 'fullLog':
          return reply({ v: ui.fullLog() })
        case 'question': {
          // on the plain terminal, after the screen is gone (leaving a worktree)
          if (!process.stdin.isTTY) return reply({ v: '' })
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
          try {
            return reply({ v: await rl.question(m.a[0]) })
          } finally {
            rl.close()
          }
        }
        default:
          return reply({ v: null })
      }
    } catch (e) {
      this.caught(e, `answering ${m.m}`)
      reply({ v: null })
    }
  }
  onState(tab, s) {
    const { ui } = tab
    tab.state = s
    tab.root = s.root ?? tab.root
    tab.title = s.title
    ui.folder = tab.root
    ui.helpers = new Map(s.helpers ?? [])
    ui.jobs = new Map((s.jobs ?? []).map((j) => [j.n, j]))
    ui.render()
  }

  // Restart into the HeartCode installed now (after /update): the engine saved its tabs; this process
  // gives the terminal to the new one, waits for it to end and ends with it.
  restart(args) {
    for (const t of this.byKey.values()) t.ui?.leaveFullscreen() // only the screen: closing the tabs would end them
    process.stdin.setRawMode?.(false)
    process.stdin.removeAllListeners('data').removeAllListeners('keypress').pause()
    const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, HEART_RESTARTED: '1' } })
    process.stdout.write = process.stderr.write = () => true // nothing more from this one: the screen is the new one's
    process.removeAllListeners('SIGINT').on('SIGINT', () => {}) // Ctrl+C reaches the new one itself
    for (const sig of ['SIGTERM', 'SIGHUP']) process.removeAllListeners(sig).on(sig, () => child.kill(sig))
    const exit = process.exit.bind(process)
    process.exit = () => {} // nothing in this one ends it now: only the new one ending does
    this.worker.terminate().catch(() => {})
    child.on('exit', (code) => exit(code ?? 1))
    child.on('error', () => exit(1))
  }
}

// `heart` on a terminal: the full screen in tabs (kind 'tui'), or one task on the plain terminal
// ('task'). The engine decides the folder, the session to continue and the rest; here only the screen.
export async function runHost({ argv, kind, color, worker }) {
  // HEART_LOOP_STATS=<file> (the tests): how long this thread's event loop ever stalled, written at exit
  if (process.env.HEART_LOOP_STATS) {
    const { monitorEventLoopDelay } = await import('node:perf_hooks')
    const h = monitorEventLoopDelay({ resolution: 5 })
    h.enable()
    process.on('exit', () => {
      try {
        fs.writeFileSync(process.env.HEART_LOOP_STATS, JSON.stringify({ max: h.max / 1e6, p99: h.percentile(99) / 1e6, mean: h.mean / 1e6, n: h.count }))
      } catch {}
    })
  }
  delete process.env.HEART_RESTARTED // not passed on to the commands it runs (the engine reads it from its own copy first)
  const cfg = readJson(CONFIG_FILE, {})
  setTheme(cfg.theme) // the engine says again once it has read the settings
  useRequestLog(cfg) // which logs are on (the screen writes its own lines too); the engine says again, --logs included
  const host = new Host({ argv, kind, color, worker })
  host.cwd = cwdOf(argv)
  if (kind === 'own') return // the engine has the terminal; this process only ends when it does
  if (kind === 'task') {
    host.open({}, { first: true, single: true })
    return
  }
  const tabs = new Tabs((tab, o) => host.open(tab, o))
  host.tabs = tabs
  tabs.onShow = () => host.post({ tabs: 'at', id: tabs.at?.key })
  tabs.onChange = () => host.post({ tabs: 'list', ids: tabs.list.map((t) => t.key), at: tabs.at?.key })
  const first = tabs.add({ first: true })
  // the screen at once (the header, before the engine has loaded): the engine's own fullscreen() finds it on
  first.ui.fullscreen({ mouse: readJson(CONFIG_FILE, {}).mouse !== false })
  first.ui.render()
  await tabs.done
  host.shutdown(process.exitCode ?? 0) // the last tab closed: the engine ends (its servers with it), then this
}

// -C/--cwd, else the folder HeartCode was started in (for the header's first frame: the engine says for sure)
const cwdOf = (argv) => {
  const i = argv.findIndex((a) => a === '-C' || a === '--cwd')
  const given = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith('--cwd='))?.slice(6)
  return path.resolve(given ?? process.cwd())
}
