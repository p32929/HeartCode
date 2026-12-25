import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { c, width } from './ui.js'
import { logContext } from './log.js'

// Several HeartCodes on one screen. Each tab has its own UI (on its own input and output) and its
// own conversation; the terminal's keys go to the tab on screen, and only that tab draws. Tabs in
// the background keep working; the bar on top says which work (●), wait for you (?) or are done (✓).
export class Tabs {
  // open(tab, opts): makes tab.ui (on tab.input/tab.output, with tab.hooks: the bar, the tab keys)
  // and tab.app right away, then runs the tab until it's closed (a promise).
  constructor(open, { input = process.stdin, output = process.stdout } = {}) {
    Object.assign(this, { open, input, output })
    this.list = []
    this.at = null // the tab on screen
    this.onShow = null // (tab) → after a tab comes on screen
    this.onChange = null // () → after a tab is opened, closed or shown
    this.quitting = false // all of HeartCode is quitting: closing a tab doesn't take it off the list
    this.done = new Promise((resolve) => (this.empty = resolve)) // the last tab closed
    input.on('data', (d) => this.at?.input.write(d))
    output.on('resize', () => this.at?.output.emit('resize'))
    // the bar shows what tabs in the background do: redrawn when that changes
    this.timer = setInterval(() => {
      if (this.list.length < 2) return // no bar
      const now = this.list.map((t) => this.state(t)).join()
      if (now === this.seen) return
      this.seen = now
      this.at?.ui.render()
    }, 300)
    this.timer.unref()
  }

  add(opts = {}) {
    const real = { input: this.input, output: this.output }
    const tab = { name: opts.name ?? '', root: opts.root }
    const on = () => this.at === tab
    tab.input = new PassThrough()
    tab.input.isTTY = true
    tab.input.setRawMode = (raw) => on() && real.input.setRawMode?.(raw)
    tab.input.on('pause', () => on() && real.input.pause())
    tab.input.on('resume', () => on() && real.input.resume())
    tab.output = Object.assign(new EventEmitter(), { isTTY: true, write: (s) => (on() ? real.output.write(s) : true) })
    for (const k of ['columns', 'rows']) Object.defineProperty(tab.output, k, { get: () => real.output[k] })
    Object.defineProperty(tab.output, 'hidden', { get: () => !on() })
    tab.hooks = { tabBar: (cols) => this.bar(cols), onTab: (what) => this.key(what), onTabClick: (col) => this.click(col) }
    this.list.push(tab)
    this.at = tab
    tab.id = this.made = (this.made ?? 0) + 1 // for its log file: tab-1.log… (its place in the bar can change)
    const run = logContext.run({ tab: tab.id }, () => this.open(tab, opts))
    // Closing a tab while others are open: off the screen first, so it doesn't take the terminal
    // (raw mode, the full screen) with it.
    const close = tab.ui.close.bind(tab.ui)
    tab.ui.close = () => {
      if (this.list.length > 1 && this.list.includes(tab) && !this.quitting) this.remove(tab)
      close()
    }
    this.onShow?.(tab) // on screen already: it drew its first prompt, with the bar
    this.onChange?.()
    Promise.resolve(run).finally(() => {
      if (this.list.includes(tab)) tab.ui.close()
      if (!this.list.includes(tab)) return
      this.list.splice(this.list.indexOf(tab), 1)
      this.empty()
    })
    return tab
  }

  show(tab) {
    if (!tab) return
    this.at = tab
    tab.unseen = false
    this.input.setRawMode?.(true)
    this.input.resume()
    this.onShow?.(tab)
    this.onChange?.()
    tab.ui.wrapped = []
    tab.ui.resumeAuto()
    tab.ui.render()
  }

  remove(tab) {
    const i = this.list.indexOf(tab)
    this.list.splice(i, 1)
    if (this.at === tab) this.show(this.list[Math.min(i, this.list.length - 1)])
    else this.onChange?.()
  }

  // new_tab, close_tab, next_tab, prev_tab, tab_1…tab_9 (keys, from the UI); none while locked
  // (the settings page is on: its dialog holds the screen)
  key(what) {
    if (this.locked) return
    const i = this.list.indexOf(this.at)
    if (what === 'close_tab') return this.at?.ui.onCloseTab?.()
    if (what === 'new_tab') return this.add({ root: this.at?.root ?? this.at?.app?.root })
    if (what === 'next_tab' || what === 'prev_tab') return this.show(this.list[(i + (what === 'next_tab' ? 1 : this.list.length - 1)) % this.list.length])
    const n = /^tab_(\d)$/.exec(what)?.[1]
    if (n) this.show(this.list[Number(n) - 1])
  }

  // a click on the tab bar (a 0-based column): that tab
  click(col) {
    if (this.locked) return
    const hit = this.spans?.find((s) => col >= s.from && col < s.to)
    if (hit && hit.tab !== this.at) this.show(hit.tab)
  }

  // working, waiting for an answer, or done since you last looked at it
  state(t) {
    const ui = t.ui
    const working = Boolean(ui.busySince || ui.timer) && !ui.asking
    if (t.working && !working && t !== this.at) t.unseen = true
    t.working = working
    return ui.asking && !ui.histOn ? '?' : working ? '●' : t.unseen ? '✓' : ''
  }

  // The tab bar, three rows: tabs drawn as tabs, the one on screen open onto it (its bottom
  // edge missing), the others closed off. Number, name, and what it's doing.
  //  ╭─────────────╮ ╭──────────────╮
  //  │ 1 heart_cli │ │ 2 fix tests ●│  Alt+T open a new tab
  // ─╯             ╰─┴──────────────┴──────────────────
  bar(cols = 100) {
    if (this.list.length < 2) return [] // one tab: no bar (the header says how to open another)
    const mark = { '?': c.warn('?'), '●': c.brand('●'), '✓': c.ok('✓') }
    const room = Math.max(6, Math.floor((cols - 24) / this.list.length) - 7) // a name's cells, so they all fit
    let [top, mid, bottom] = [' ', ' ', c.ghost('─')]
    let col = 1
    this.spans = [] // the columns each tab takes, for a click (click)
    this.list.forEach((t, i) => {
      const on = t === this.at
      const s = this.state(t)
      const name = cut(t.name || t.title || t.app?.chat?.title || pathTail(t.root ?? t.app?.root), Math.min(NAME_MAX, room))
      const text = ` ${i + 1} ${name}${s ? ' ' + s : ''} `
      const w = width(text)
      const line = on ? c.brand : c.ghost
      const label = ` ${on ? c.bright(c.bold(`${i + 1} ${name}`)) : c.muted(`${i + 1} ${name}`)}${s ? ' ' + mark[s] : ''} `
      this.spans.push({ from: col, to: col + w + 2, tab: t })
      col += w + 3
      top += line(`╭${'─'.repeat(w)}╮`) + ' '
      mid += line('│') + label + line('│') + ' '
      bottom += (on ? c.brand(`╯${' '.repeat(w)}╰`) : c.ghost(`┴${'─'.repeat(w)}┴`)) + c.ghost('─')
    })
    // the keys that fit whole, the rest left out (never one cut in the middle)
    // as keybindings.json has them now (one moved or turned off: said so, or left out)
    const k = (a) => this.at?.ui.keyFor?.(a)
    const sw = [k('next_tab'), k('prev_tab')].filter(Boolean).join('/')
    const hints = (this.list.length > 1 ? [k('new_tab') && `${k('new_tab')} open a tab`, k('close_tab') && `${k('close_tab')} close this one`, sw && `${sw} switch tabs`] : [k('new_tab') && `${k('new_tab')} open a new tab`]).filter(Boolean)
    let hint = ''
    for (const h of hints) if (width(mid.replace(/\x1b\[[0-9;]*m/g, '')) + 1 + width(hint ? `${hint} · ${h}` : h) <= cols - 1) hint = hint ? `${hint} · ${h}` : h
    if (hint) mid += ` ${c.faint(hint)}`
    bottom += c.ghost('─'.repeat(Math.max(0, cols - width(bottom.replace(/\x1b\[[0-9;]*m/g, '')))))
    return [top, mid, bottom]
  }
}

// A tab's name: at most 20 cells, "..." included (fewer when many tabs share a narrow screen).
const NAME_MAX = 20

// At most n cells, ending in "..." when cut.
function cut(s, n) {
  s = String(s ?? '').replace(/\s+/g, ' ').trim()
  if (width(s) <= n) return s
  let out = ''
  for (const ch of s) {
    if (width(out + ch) > n - 3) break
    out += ch
  }
  return out.trimEnd() + '...'
}

const pathTail = (p = '') => p.split(/[\\/]/).filter(Boolean).pop() ?? p
