// Guided mode, for models without (reliable) tool calls. HeartCode drives the
// task as a series of single questions; every answer has one trivial shape
// (a number, a path, or "the whole reply is code") and is checked against
// reality before use.
import fs from 'node:fs'
import { log } from './log.js'
import { prompt, userInstructions } from './prompts.js'
import path from 'node:path'
import { est } from './client.js'
import { applyEdit, parseBlocks, cleanCode, lostNames, reindent } from './edit.js'
import { listFilesAsync, namedFiles, readFileTool, searchFiles, numberLines, proposeWrite, runConfirmed, suggestCommands, resolveIn, writeResult, clip, allowed, ASK_WAIT } from './tools.js'
import { runHooks } from './hooks.js'
import { record } from './record.js'
import { foldersAsync } from './agent.js'
import { c } from './ui.js'

// The steps, as "name: description" lines in prompts/guided/actions.md (read each time: a project's
// own prompts and the settings page's edits apply at once)
const actions = () =>
  prompt('guided/actions')
    .split('\n')
    .map((l) => l.split(/:\s*/, 2))
    .filter(([n, d]) => n && d)
const TEST_FILE = /(^|[/._-])(tests?|spec|__tests__)([/._-]|$)/i

// Obvious next steps are taken without asking: a weak model's effort goes into
// writing code, not into navigating. Returns an action, or null to ask.
export function autoAction(st) {
  if (st.held) return null // a Stop hook said it isn't done: the model chooses from here
  if (st.delegated) return 'finish' // another model did the task: say what it did
  if (st.lastRun !== null && st.lastRun !== 0 && !st.editsSinceRun && st.wantsChange && st.fixes < 3) return 'edit'
  if (st.wantsChange && st.reads && !st.edits && !st.editTries) return 'edit' // once: a declined or failed edit leaves it to the model
  if (st.lastRun === 0 && st.edits && !st.editsSinceRun) return 'finish'
  return null
}

// When HeartCode does ask, small models still lean to the first option, so the
// likeliest step goes first.
export function nextActions(st) {
  let first
  if (!st.reads && st.hasFiles) first = ['read', 'search']
  else if (st.wantsChange && !st.edits) first = st.hasFiles ? ['edit', 'create', 'read'] : ['create']
  else if (st.missing === 'unchecked') first = ['run', 'edit', 'finish'] // "finish" was just held: what's missing goes first
  else if (st.missing === 'nothing') first = st.hasFiles ? ['edit', 'create', 'read'] : ['create']
  else first = ['finish', 'edit', 'run']
  return [...new Set([...first, ...actions().map(([n]) => n)])].filter((n) => (n !== 'delegate' || st.canDelegate) && (n !== 'ask' || !st.noAsk) && n !== st.avoid) // a step that just repeated with nothing new isn't offered again (a small model picks it over and over)
}

// A reply may be plain text or JSON like {"path": "a.js"}.
export function answerText(reply) {
  const t = String(reply).trim()
  if (t.startsWith('{')) {
    try {
      const v = Object.values(JSON.parse(t))[0]
      if (v !== undefined) return String(v)
    } catch {}
  }
  return t
}

export function parsePick(reply, names) {
  const t = answerText(reply).toLowerCase()
  const n = Number(/\d+/.exec(t)?.[0])
  if (n >= 1 && n <= names.length) return names[n - 1]
  const found = names.map((name) => [name, t.search(new RegExp(`\\b${name}\\b`))]).filter(([, i]) => i !== -1)
  return found.sort((a, b) => a[1] - b[1])[0]?.[0] ?? null
}

export function parseRange(reply, max) {
  const t = String(reply).trim()
  let a
  let b
  try {
    const o = JSON.parse(t)
    ;[a, b] = [Number(o.start), Number(o.end)]
  } catch {
    const m = /(\d+)\s*(?:-|–|to|,|:|\.\.)\s*(\d+)/i.exec(t) ?? /(\d+)/.exec(t)
    if (m) [a, b] = [Number(m[1]), Number(m[2] ?? m[1])]
  }
  if (!(a > 0)) return null
  if (!(b > 0)) b = a
  if (a > b) [a, b] = [b, a]
  return [Math.min(a, max), Math.min(b, max)]
}

const STOP = new Set('the and for with that this from into instead should would could file code function change make sure fix add use not but its it'.split(' '))

// The project's files worth showing a model for this task, instead of all of them: a small project
// whole (40 files or fewer); else the files already read, then those whose path has the task's words
// (most matches first), up to 30; with nothing related, the top level of the project, to start from.
export function relevantFiles(task, files, read = [], max = 30) {
  if (files.length <= 40) return files
  const words = [...new Set(String(task).toLowerCase().match(/[a-z0-9_]{3,}/g) ?? [])].filter((w) => !STOP.has(w))
  const score = (f) => words.reduce((n, w) => n + (f.toLowerCase().includes(w) ? 1 : 0), 0)
  const hits = files.map((f) => [f, score(f)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([f]) => f)
  const picked = [...new Set([...read.filter((f) => files.includes(f)), ...hits])].slice(0, max)
  if (picked.length) return picked
  return [...new Set(files.map((f) => f.split('/')[0] + (f.includes('/') ? '/' : '')))].slice(0, max) // the top level
}

// For files too big to show whole: the window of lines most related to `hint`.
export function focusWindow(lines, hint, maxChars) {
  const words = [...new Set(String(hint).toLowerCase().match(/[a-z_$][\w$]{2,}/g) ?? [])].filter((w) => !STOP.has(w))
  let best = -1
  let score = 0
  lines.forEach((l, i) => {
    const low = l.toLowerCase()
    const sc = words.filter((w) => low.includes(w)).length
    if (sc > score) [best, score] = [i, sc]
  })
  if (best < 0) return null
  let a = best
  let b = best + 1
  let size = lines[best].length
  while ((a > 0 || b < lines.length) && size < maxChars) {
    if (a > 0) size += lines[--a].length + 8
    if (b < lines.length && size < maxChars) size += lines[b++].length + 8
  }
  return [a, b] // 0-based, end exclusive
}

const unquote = (s) => s.replace(/^[`'"*(]+|[`'"*).,:;]+$/g, '').replace(/^\.\//, '').replace(/\\/g, '/')
const shortest = (list) => list.sort((a, b) => a.length - b.length)[0]

// Map whatever the model said onto a real file.
export function matchFile(files, answer) {
  const line = String(answer).split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  const tokens = [unquote(line), ...line.split(/\s+/).map(unquote)].filter(Boolean)
  for (const t of tokens) {
    if (files.includes(t)) return t
    const tailHits = files.filter((f) => f.endsWith('/' + t))
    if (tailHits.length) return shortest(tailHits)
    const baseHits = files.filter((f) => path.basename(f).toLowerCase() === t.toLowerCase())
    if (baseHits.length) return shortest(baseHits)
  }
  return null
}

function closest(files, answer, n) {
  const parts = String(answer).toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length > 1)
  const score = (f) => parts.filter((p) => f.toLowerCase().includes(p)).length
  return [...files].sort((a, b) => score(b) - score(a) || a.length - b.length).slice(0, n)
}

const fence = (t) => {
  const f = '`'.repeat(Math.max(3, ...[...t.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)))
  return `${f}\n${t}\n${f}`
}

// Project files a file imports by relative path ('./num.js', '../lib/x').
export function localImports(file, text, files) {
  const out = []
  for (const m of text.matchAll(/(?:from|import|require\(|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]))
    const hit = ['', '.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx', '/index.js', '/index.ts'].map((x) => base + x).find((x) => files.includes(x))
    if (hit && !out.includes(hit)) out.push(hit)
  }
  return out
}

export function cleanCommand(reply) {
  const line = String(reply).split('\n').map((l) => l.trim()).find((l) => l && !/^(`{3,}|~{3,})/.test(l)) ?? ''
  return line.replace(/^\$\s+/, '').replace(/^`+|`+$/g, '').trim()
}

export async function runGuided(s, task, images, signal) {
  const files = await listFilesAsync(s.root, 2000, signal) // the project's files, listed in a worker
  return new Guided(s, task, signal, files).start(images)
}

class Guided {
  constructor(s, task, signal, files) {
    this.s = s
    this.task = task
    this.signal = signal
    this.notes = []
    this.changed = new Set()
    this.files = files
    this.st = { reads: 0, edits: 0, editsSinceRun: 0, runs: 0, fixes: 0, lastRun: null, hasFiles: this.files.length > 0, editTries: 0, noAsk: Boolean(s.ui.noUser || s.isSub) } // ask: not headless, nor a helper (it reports to the main agent, which asks)
    this.calls = 0
    this.stops = 0
  }

  async yesNo(question, fallback) {
    const res = await this.query(question, { room: 20, oneLine: true })
    const m = /\b(yes|no)\b/i.exec(answerText(res.content))
    return m ? m[1].toLowerCase() === 'yes' : fallback
  }

  get ui() {
    return this.s.ui
  }

  note(key, title, body) {
    if (key) this.notes = this.notes.filter((n) => n.key !== key)
    this.notes.push({ key, title, body })
  }

  // Everything the model needs to know, fitted into the context window.
  context(reserve, skipKey) {
    const budget = Math.max(1500, (this.s.strat.context - reserve - 200) * 3.5)
    const history = this.s.history
      .slice(-3)
      .map((h) => `User: ${clip(h.task, 300)}\nYou: ${clip(h.answer, 500)}`)
      .join('\n')
    // the files that matter for this task (not the whole project): see relevantFiles
    const picked = relevantFiles(this.task, this.files, this.notes.filter((n) => n.key?.startsWith('read:')).map((n) => n.key.slice(5)))
    let list = ''
    for (const f of picked) {
      if (list.length + f.length > budget * 0.2) break
      list += f + '\n'
    }
    const more = this.files.length - list.split('\n').filter(Boolean).length
    const files = this.files.length ? `\n${list}${more ? `(${this.files.length} files in all: the ones related to the task are shown; use search to find others)` : ''}`.trimEnd() : ' (none, the project is empty)'
    const vars = { task: this.task, history, files }
    let left = budget - prompt('guided/context', { ...vars, done: '' }).length
    const parts = []
    const notes = this.notes.filter((n) => !skipKey || n.key !== skipKey)
    for (let i = notes.length - 1; i >= 0; i--) {
      const full = `--- ${notes[i].title} ---\n${notes[i].body}`.trimEnd()
      if (full.length <= left) {
        parts.unshift(full)
        left -= full.length
      } else if (left > 400) {
        parts.unshift(full.slice(0, left - 40) + '\n[… cut to fit]')
        left = 0
      } else {
        parts.unshift(`(${i + 1} earlier step(s) not shown)`)
        break
      }
    }
    return prompt('guided/context', { ...vars, done: parts.join('\n\n') }).trimEnd()
  }

  // `answer: true` streams the reply to the user as the answer; otherwise only thinking is shown.
  // room: tokens of context to keep free for the reply (only for fitting the context; never sent).
  query(question, opts = {}) {
    return this.ask1(question, opts)
  }

  async ask1(question, { room = 32, oneLine, onToken, answer, skipKey } = {}, tries = 0) {
    const { client, strat } = this.s
    const think = strat.thinking ? 4096 : 0
    const user = `${this.context(est(question) + room + think + tries * 600, skipKey)}\n\n${question}`
    this.instructions ??= userInstructions(this.s.root)
    // --system-prompt: the program's after the step format only (that format is how this mode works at all)
    const system = (this.s.ownSystem ? [prompt('guided/system', { lean: !this.s.workflow }), this.s.ownSystem, prompt('agent/through')] : [prompt('guided/system', { lean: !this.s.workflow }), this.instructions && prompt('agent/instructions', { instructions: this.instructions }), this.s.appendSystem]).filter(Boolean).join('\n\n')
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]
    const out = this.ui.response()
    if (answer) onToken = out.text
    const stream = Boolean(strat.stream && (onToken || strat.thinking))
    const body = { messages, temperature: 0, stream } // no max_tokens: the model decides how long
    if (oneLine && strat.stop) body.stop = ['\n\n']
    const res = await client.chat(body, { signal: this.signal, onToken, onReasoning: out.think })
    if (!stream) out.think(res.reasoning)
    if (answer && !stream) out.text(res.content)
    out.end()
    log('guided', `asked: ${question}\n  replied: ${JSON.stringify(res.content)}`)
    return res
  }

  progress(label) {
    let n = 0
    this.ui.spinner(label)
    return (t) => this.ui.spinner(`${label} · ${(n += t.length)} chars`)
  }

  async start(images) {
    this.images = images.length > 0
    const team = this.s.team?.() ?? []
    this.st.canDelegate = Boolean((team.some((t) => t.jobs) ? team.filter((t) => t.jobs) : team).some((t) => t.tools && (!this.images || t.images))) // one that sees them, with images; your helpers when you ticked some
    if (!this.s.isSub) Object.assign(this.s, { research: [], ran: [], dirsBefore: foldersAsync(this.s.root), dirsAt: Date.now() }) // this message's, for the wrap-up (a helper adds to its main agent's)
    if (images.length) await this.describeImages(images)
    this.autoRead()
    this.ui.spinner('reading the task')
    this.st.wantsChange = await this.yesNo(prompt('guided/intent'), false) // the model says, not words in the task
    let last = ''
    let repeats = 0
    const done = new Map() // each step's signature (and the edits made by then) → how many times this message
    // No step limit (Esc stops it); a model doing the same thing three times in a row is stopped.
    let step = 0
    for (; !this.s.maxTurns || step < this.s.maxTurns; step++) {
      this.ui.spinner('deciding next step')
      const auto = autoAction(this.st)
      const action = auto ?? (await this.pickAction())
      log('guided', `step ${step + 1}: ${action}${auto ? ' (autopilot)' : ''}`, this.st)
      if (auto === 'edit' && this.st.runs) this.st.fixes++
      if (action === 'finish') {
        // not done, as native mode's checks: it said the task needs a change (or tried one) and changed nothing, or it
        // changed files and ran nothing since. Told twice; then the next of your models; with none
        // left, the answer says what's missing (it isn't claimed done)
        const missing = !this.s.workflow ? null : (this.st.wantsChange || this.st.editTries) && !this.st.edits ? 'nothing' : this.st.edits && this.st.editsSinceRun ? 'unchecked' : null
        if (missing && (this.held = (this.held ?? 0) + 1) <= 3) {
          if (this.held === 3) {
            const was = this.s.client.model
            const gone = { provider: this.s.client.provider, model: was } // before moveOn changes them
            if (this.s.client.moveOn?.(`${was} said it was done, but ${missing === 'nothing' ? 'changed nothing' : "didn't run its change"}`)) {
              record(gone, 'handover') // its track record (record.js)
              this.ui.handover(this.s.client.model, `${was} said it was done, but ${missing === 'nothing' ? 'changed nothing' : "didn't run its change"}`)
              this.held = 0
            }
          }
          log('guided', `finish held: ${missing}`)
          this.note('not-done', 'not done yet', prompt(`guided/not-done-${missing}`))
          this.st.held = true
          this.st.missing = missing
          continue
        }
        this.unproven = missing
        // the Stop hooks, as in native mode (the main conversation's, not a helper's): one that blocks has it carry on
        const hook = this.s.isSub ? {} : await runHooks(this.s, 'Stop', { stop_hook_active: this.stops++ > 0 }, this.signal)
        if (!hook.block) break
        this.note(null, 'not done yet', prompt('agent/hook', { reason: hook.block, stop: true }))
        this.st.held = true
        continue
      }
      let sig
      try {
        sig = await this[action]()
      } catch (e) {
        if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.status || /cannot reach/.test(e.message)) throw e
        this.ui.result(e.message, { ok: false })
        this.note(null, `${action} failed`, e.message)
        sig = `${action}:error`
      }
      repeats = sig === last ? repeats + 1 : 0
      last = sig
      this.st.avoid = repeats ? action : null
      // the same step again and again, in a row or with others between (search X, something else,
      // search X…: a small model going round): the third time, the next of your models carries on;
      // with none, it goes on being told (only Esc stops it)
      const key = `${sig}#${this.st.edits}` // a step again with nothing changed since (editing a file again, or reading it after an edit, is progress)
      const times = (done.get(key) ?? 0) + 1
      done.set(key, times)
      if (repeats >= 2 || times >= 3) {
        const was = this.s.client.model
        const gone = { provider: this.s.client.provider, model: was } // before moveOn changes them
        const why = repeats >= 2 ? 'did the same thing three times in a row' : 'kept doing the same thing (three times)'
        record(gone, 'handover') // its track record (record.js)
        if (this.s.client.moveOn?.(`${was} ${why}`)) this.ui.handover(this.s.client.model, `${was} ${why}`)
        else this.ui.warn(`${was} ${why} — it carries on, told so; Esc stops it`)
        this.note(null, 'warning', prompt('guided/note-repeated'))
        repeats = 0
        done.clear()
        continue
      }
      if (repeats === 1) this.note(null, 'warning', prompt('guided/note-repeated'))
    }
    if (this.s.maxTurns && step >= this.s.maxTurns) {
      if (!this.s.isSub) this.ui.warn(`stopped after ${this.s.maxTurns} steps (--max-turns); say "continue" to go on`)
      throw Object.assign(new Error(`stopped after ${this.s.maxTurns} steps (--max-turns)`), { maxTurns: true })
    }
    const answer = await this.finish()
    this.s.wrapUpLater?.(this.task, answer) // after the answer, beside what comes next (skipped for helpers and without memory)
    return answer
  }

  // A step as native mode's tool call: the same allowed tools (--allowedTools), hooks, a helper's own
  // files, and events (headless stream-json, editors). run(id) does it and returns its result.
  async tool(name, args, run) {
    const { s } = this
    const id = `guided_${++this.calls}`
    s.onEvent?.({ type: 'assistant', model: `${s.client.provider}/${s.client.model}`, content: '', toolCalls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }], stop: 'tool_calls' })
    let out
    const pre = allowed(s, name) && (await runHooks(s, 'PreToolUse', { tool_name: name, tool_input: args }, this.signal))
    const notMine = name === 'write_file' && s.ownFiles && !s.ownFiles.includes(path.resolve(s.root, args.path))
    if (!pre) out = `error: the tool ${name} is not allowed here`
    else if (pre.block) out = prompt('agent/hook', { reason: pre.block, blocked: true })
    else if (notMine) out = prompt('agent/part-files', { file: args.path, files: s.ownFiles.map((f) => path.relative(s.root, f)).join(', ') })
    else {
      out = await run(id)
      const post = await runHooks(s, 'PostToolUse', { tool_name: name, tool_input: args, tool_response: out }, this.signal)
      if (post.block) out += `\n\n${prompt('agent/hook', { reason: post.block, after: true })}`
    }
    if (!pre || pre.block || notMine) this.ui.result(clip(out, 120), { ok: false })
    s.onEvent?.({ type: 'tool', id, name, output: out, model: `${s.client.provider}/${s.client.model}` })
    return out
  }

  async describeImages(images) {
    for (const [i, url] of images.entries()) {
      this.ui.spinner(`looking at image ${i + 1}`)
      const text = prompt('guided/describe-image', { task: this.task })
      const res = await this.s.client.chat(
        { messages: [{ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] }] },
        { signal: this.signal },
      )
      this.note(`image:${i}`, `attached image ${i + 1}`, res.content)
      this.ui.step('image', `described image ${i + 1}`)
    }
  }

  // Files named in the task are read up front: one less decision for a weak model.
  autoRead() {
    for (const f of namedFiles(this.task, this.files).slice(0, 3)) this.readNote(f)
  }

  readNote(f, quiet = false) {
    const body = readFileTool(this.s.root, f, 1, undefined, 2000)
    this.note(`read:${f}`, `contents of ${f}`, clip(body, Math.floor(this.s.strat.context * 3.5 * 0.4)))
    if (!quiet) this.ui.step('read', f, this.s.client.model)
    this.st.reads++
    return body
  }

  async pickAction() {
    const names = nextActions(this.st)
    const desc = Object.fromEntries(actions())
    const menu = names.map((n, i) => `${i + 1}. ${n} - ${desc[n]}`).join('\n')
    let q = prompt('guided/next-action', { menu, reply: '', count: names.length })
    for (let i = 0; i < 2; i++) {
      const res = await this.query(q, { room: 16, oneLine: true })
      const a = parsePick(res.content, names)
      if (a) return a
      q = prompt('guided/next-action', { menu, reply: clip(res.content, 40) || '(nothing)', count: names.length })
    }
    return 'finish'
  }

  // edit: the file to change (else the file to read)
  async pickFile(edit, candidates) {
    if (!candidates.length) {
      this.note(null, 'note', prompt('guided/note-no-files'))
      return null
    }
    let q = prompt('guided/pick-file', { edit, said: '', choices: '' })
    for (let i = 0; i < 2; i++) {
      const res = await this.query(q, { room: 60, oneLine: true })
      const said = answerText(res.content)
      const f = matchFile(candidates, said)
      if (f) return f
      q = prompt('guided/pick-file', { edit, said: clip(said, 60) || '(nothing)', choices: closest(candidates, said, 15).join('\n') })
    }
    this.note(null, 'note', prompt('guided/note-unknown-file'))
    return null
  }

  async read() {
    const f = await this.pickFile(false, this.files)
    if (f) {
      let done = false
      const out = await this.tool('read_file', { path: f }, () => ((done = true), this.readNote(f)))
      if (!done) this.note(null, `reading ${f}`, out) // refused (--disallowedTools, a hook)
    }
    return `read:${f}`
  }

  async search() {
    const res = await this.query(prompt('guided/search'), { room: 40, oneLine: true })
    const q = unquote(answerText(res.content).split('\n')[0].trim())
    if (!q) return 'search:'
    this.ui.step('search', q, this.s.client.model)
    const out = await this.tool('search', { query: q }, () => searchFiles(this.s.root, q, '', 50, 2, this.signal))
    this.ui.result(out.startsWith('no matches') ? 'no matches' : `${out.split('\n').length} matches`)
    this.note(`search:${q}`, `search results for "${q}"`, out)
    return `search:${q}`
  }

  async edit() {
    const seen = this.notes.filter((n) => n.key?.startsWith('read:')).map((n) => n.key.slice(5)).reverse()
    // Weak models pick the first option: offer the code under test before the tests themselves.
    let files = [...new Set([...seen, ...this.files])]
    files = [...files.filter((x) => !TEST_FILE.test(x)), ...files.filter((x) => TEST_FILE.test(x))]
    this.st.editTries++
    let f = await this.pickFile(true, files)
    if (!f) return 'edit:'
    const old = fs.readFileSync(resolveIn(this.s.root, f), 'utf8')
    this.ui.step('edit', f, this.s.client.model)
    let next = null
    next = await this.editBlocks(f, old)
    if (next === null) next = await this.editRewrite(f, old)
    if (next === null) return `edit:${f}`
    const lost = lostNames(old, next, this.task)
    if (lost.length) {
      this.ui.result(`that edit deleted ${lost.join(', ')}; retrying`, { refused: true })
      const again = await this.editRewrite(f, old, prompt('guided/keep-names', { names: lost.join(', '), them: lost.length > 1 ? 'them' : 'it' }))
      const still = again === null ? lost : lostNames(old, again, this.task)
      if (again !== null && !still.length) next = again
      // still gone: written only if the model says the task asks for that (not from words in it)
      else if (await this.yesNo(prompt('guided/meant-to-remove', { names: still.join(', ') }), false)) next = again ?? next
      else return (this.failed(f, `the edit removed ${still.join(', ')}, which the task doesn't ask for`), `edit:${f}`)
    }
    await this.apply(f, old, next)
    return `edit:${f}`
  }

  async editBlocks(f, old) {
    const q = prompt('guided/edit-blocks', { file: f, content: fence(old) })
    const res = await this.query(q, { room: Math.min(est(old) + 800, 4096), onToken: this.progress(`editing ${f}`), skipKey: `read:${f}` })
    if (this.unfinished(f, res)) return null
    const blocks = parseBlocks(res.content)
    let text = old
    for (const b of blocks) {
      const r = applyEdit(text, b.search, b.replace)
      if (r.error) {
        this.ui.result(`edit block did not apply (${clip(r.error, 80)}); rewriting instead`)
        return null
      }
      text = r.text
    }
    return blocks.length ? text : null
  }

  async editRewrite(f, old, extra = '') {
    const skipKey = `read:${f}`
    if (est(old) * 2.3 + 1000 < this.s.strat.context) {
      const q = prompt('guided/rewrite', { file: f, content: fence(old), extra })
      const res = await this.query(q, { room: Math.ceil(est(old) * 1.5) + 600, onToken: this.progress(`rewriting ${f}`), skipKey })
      if (this.unfinished(f, res)) return null
      return cleanCode(res.content, old)
    }

    // Too big to rewrite whole: find the right area, pick a line range, rewrite just that.
    const lines = old.split('\n')
    const room = Math.floor(this.s.strat.context * 3.5 * 0.4)
    let win = focusWindow(lines, this.task, room)
    if (!win) {
      const res = await this.query(prompt('guided/find-place', { file: f }), {
        room: 30,
        oneLine: true,
        skipKey,
      })
      win = focusWindow(lines, answerText(res.content), room) ?? [0, lines.length]
    }
    const view = clip(numberLines(lines.slice(win[0], win[1]), win[0] + 1), room)
    const part = win[0] > 0 || win[1] < lines.length ? ` (lines ${win[0] + 1}-${win[1]} of ${lines.length})` : ''
    const rres = await this.query(prompt('guided/pick-range', { file: f, part, view: fence(view) }), {
      room: 20,
      oneLine: true,
      skipKey,
    })
    const range = parseRange(rres.content, lines.length)
    if (!range) return this.failed(f, `could not understand the line range "${clip(rres.content, 40)}"`)
    const [a, b] = range
    const chunk = lines.slice(a - 1, b).join('\n')
    const q = prompt('guided/rewrite-range', {
      file: f,
      a,
      b,
      chunk: fence(chunk),
      before: fence(lines.slice(Math.max(0, a - 6), a - 1).join('\n')),
      after: fence(lines.slice(b, b + 4).join('\n')),
      extra,
    })
    const res = await this.query(q, { room: est(chunk) * 2 + 500, onToken: this.progress(`rewriting ${f}:${a}-${b}`), skipKey })
    if (this.unfinished(f, res)) return null
    const repl = reindent(lines.slice(a - 1, b), cleanCode(res.content, chunk).split('\n'))
    return [...lines.slice(0, a - 1), ...repl, ...lines.slice(b)].join('\n')
  }

  // A reply that can't be a whole file or edit: cut off (a length limit), stopped by a filter, or
  // empty (all of it in the thinking). Nothing is written from it.
  unfinished(f, res) {
    if (res.finishReason === 'length') return this.failed(f, 'the reply was cut off') ?? true
    if (res.finishReason === 'content_filter') return this.failed(f, 'the reply was stopped by the provider\'s filter') ?? true
    if (!String(res.content ?? '').trim()) return this.failed(f, 'the reply was empty') ?? true
    return false
  }

  failed(f, why) {
    this.ui.result(`edit failed: ${why}`, { ok: false })
    this.note(null, `editing ${f} failed`, why)
    return null
  }

  async apply(f, old, next) {
    this.ui.stopSpin()
    let r
    const out = await this.tool('write_file', { path: f, content: next }, async () => {
      r = await proposeWrite(this.s, f, old, next)
      return writeResult(f, r)
    })
    this.note(null, `${old ? 'edit' : 'create'} ${f}`, out + (r?.diff ? '\n' + r.diff : ''))
    if (r?.status === 'applied') {
      this.st.edits++
      if (this.st.missing === 'nothing') this.st.missing = null // what finish was held for is done (a change still to be run: still missing)
      this.changed.add(f)
      this.st.editsSinceRun++
      this.st.hasFiles = true
      if (!this.files.includes(f)) this.files.push(f)
      if (this.notes.some((n) => n.key === `read:${f}`)) this.readNote(f, true)
    }
  }

  async create() {
    const res = await this.query(prompt('guided/new-file-path'), { room: 40, oneLine: true })
    const rel = unquote(answerText(res.content).split('\n')[0].trim())
    if (!rel) return 'create:'
    const abs = resolveIn(this.s.root, rel)
    const f = path.relative(this.s.root, abs)
    this.ui.step('create', f, this.s.client.model)
    if (fs.existsSync(abs)) {
      const old = fs.readFileSync(abs, 'utf8')
      const next = await this.editRewrite(f, old)
      if (next !== null) await this.apply(f, old, next)
      return `create:${f}`
    }
    const r = await this.query(prompt('guided/new-file', { file: f }), {
      room: Math.min(4096, Math.floor(this.s.strat.context / 2)),
      onToken: this.progress(`writing ${f}`),
    })
    if (!this.unfinished(f, r)) await this.apply(f, '', cleanCode(r.content))
    return `create:${f}`
  }

  async run() {
    const sugg = suggestCommands(this.s.root)
    const commands = sugg.map((x, i) => `${i + 1}. ${x}`).join('\n')
    const res = await this.query(prompt('guided/run', { commands }), { room: 60, oneLine: true })
    const t = answerText(res.content).trim()
    const n = sugg[Number(/^(\d+)[.):]?(\s|$)/.exec(t)?.[1]) - 1] // "2", "2.", "2. npm test"
    const cmd = n ?? cleanCommand(t)
    if (!cmd) return 'run:'
    const out = await this.tool('run_command', { command: cmd }, () => runConfirmed(this.s, cmd, this.signal))
    this.s.ran?.push({ command: cmd, result: clip(out.split('\n').filter((l) => l.trim()).slice(0, 2).join(' · '), 160) }) // for the wrap-up, as native mode's
    const code = /^exit code (\S+)/.exec(out)?.[1]
    this.st.runs++
    this.st.missing = null // what finish was held for is done
    this.st.editsSinceRun = 0
    this.st.lastRun = code === undefined ? null : code === '0' ? 0 : code
    this.note(null, `ran: ${cmd}`, out)
    if (this.st.lastRun) this.readFailing(out)
    return `run:${cmd}`
  }

  // A failure usually names a test file; the bug tends to be in what it imports. Show both.
  readFailing(out) {
    const seen = new Set(this.notes.filter((n) => n.key?.startsWith('read:')).map((n) => n.key.slice(5)))
    const esc = (f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const named = this.files.filter((f) => new RegExp(`(^|[\\s/('"])${esc(f)}($|[\\s:)'"])`, 'm').test(out)).slice(0, 2)
    const want = [...named, ...named.flatMap((f) => localImports(f, fs.readFileSync(resolveIn(this.s.root, f), 'utf8'), this.files))]
    for (const f of [...new Set(want)].filter((f) => !seen.has(f)).slice(0, 3)) this.readNote(f)
  }

  async ask() {
    const res = await this.query(prompt('guided/ask-user'), { room: 120 })
    const q = res.content.trim()
    // as the other mode's questions: an answer typed in its row, or after ASK_WAIT seconds unanswered
    // the model decides (nobody may be watching: it doesn't wait for good)
    const own = { label: 'Something else', desc: 'type an answer', own: true }
    const decide = { label: 'Decide yourself', desc: 'it picks what seems best and says what it assumed' }
    const out = await this.tool('ask_user', { question: q }, async () => {
      const got = await this.ui.pick(q, [decide, own], { auto: { item: decide, secs: ASK_WAIT, say: 'it decides itself' } })
      const said = got === own ? own.text?.trim() : ''
      return said ? `The user answered: ${said}` : `The user ${got ? 'left it to you' : "didn't answer"}: decide yourself, and say in your answer what you assumed.`
    })
    this.note(null, `you asked the user: ${q}`, out)
    return `ask:${q}`
  }

  // Another of your models, one with tool calls, does the whole task; what it did goes in the notes.
  async delegate() {
    // the first of yours with tool calls (that sees images, if the task came with some)
    const all = this.s.team()
    const team = (all.some((t) => t.jobs) ? all.filter((t) => t.jobs) : all).filter((t) => t.tools && (!this.images || t.images)) // your helpers, when you ticked some
    const t = team[0]
    const args = { description: 'the task', prompt: this.task, model: `${t.provider} ${t.model}` }
    const done = await this.tool('agent', args, (id) => this.s.subagent(args, this.signal, id))
    this.note('delegate', `what ${t.model} did for the task`, done)
    this.st.delegated = true
    return 'delegate'
  }

  async finish() {
    this.ui.spinner('writing answer')
    let res
    try {
      res = await this.query(prompt('guided/finish'), {
        room: 1024,
        answer: true,
      })
    } catch (e) {
      // The work is done; a failed summary shouldn't fail the task.
      if (e.name === 'AbortError' || !this.st.edits) throw e
      this.ui.stopSpin()
      this.ui.warn(`could not get a summary from the model (${clip(e.message, 100)})`)
      const run = this.st.lastRun === null ? '' : ` Last command: exit ${this.st.lastRun}.`
      const text = `Changed ${[...this.changed].join(', ')}.${run}`
      this.ui.print(`${c.bold('●')} ${text}`)
      return text
    }
    this.ui.stopSpin()
    // said done without doing it, and no model left to: said so, not left looking done
    if (this.unproven) return `${res.content}\n\n${prompt(`guided/unproven-${this.unproven}`)}`
    return res.content
  }
}
