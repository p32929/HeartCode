import fs from 'node:fs'
import os from 'node:os'
import { log } from './log.js'
import { prompt, userInstructions } from './prompts.js'
import { newChat, shelve } from './sessions.js'
import { pointImages, imageBytes } from './images.js'
import { skillFiles, readSkillFile } from './skills.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { est, estMessages, estLater, Client, tokensOf, COMPACT_SHARE, family, inputLimit } from './client.js'
import { scoreOf, rankIn, loadRankings, bestFirst, speedOf } from './rankings.js'
import { record, byRecord, recordOf, unreliable, failedTest, records, fumble, fumbled } from './record.js'
import { repairCall, exampleCall } from './repair.js'
import { pageCheck } from './check.js'
import { resultBlock, FIND, MAX_PUSHES } from './result.js'
import { runGuided } from './guided.js'
import { markUsed, removeResearch, findResearch } from './research.js'
import { asPurpose, TOOL_DEFS, PLAN_HIDDEN, folderView, readOnlyCommand, extraTools, toolsFor, runTool, namedFiles, readFileTool, clip, allowed, loadMcpTools, saveOutput, outputsOf, runningCall, imageUrl, MAX_IMAGE, failed, refusal, runCommand, copyProject, listFilesAsync, sendTodos, stuckSaid, pagesOf, shrunkNote, checkCommands, resolveIn, ABILITIES, handoffAbilities } from './tools.js'
import { serversNote, warmUp, lspLate } from './lsp.js'
import { newlyEnded, jobLine } from './background.js'
import { loadHooks, runHooks } from './hooks.js'
import { takeConfigErrors, HELPER_JOBS, readJson, writeJson } from './config.js'
import { c, Block, Markdown, color, diffLines, renderDiff, STEP_NAMES } from './ui.js'
import { onPath } from './spawn.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { detect, guideText, guideVars } from './guides.js'
import { runJob } from './orchestrator.js'
import { addUsage, limitsOf } from './usage.js'
import { repoMapLater } from './repomap.js'
import { mayRunOwn, asks as asksFirst } from './permissions.js'
import { work } from './work.js'
import { typeLate, cleanupFindings, newFunctions, isTestFile, hasTests, looksLikeBugFix } from './checks.js'
import { importsOf, lookUp } from './docs.js'
import { snapshot } from './snapshots.js'
import { closeBrowser } from './browser.js'
import { startServer, stopServer, look, UI_FILE } from './uilook.js'
import { readAhead } from './readahead.js'
import { designTheme, UI_TASK } from './design.js'
import { tookFiguring, saveHowTo } from './howto.js'
import { conventionsText, learnConventions } from './conventions.js'
import { fileState, filesChanged, renderFiles } from './summary.js'

// A file to send to another model: anywhere on this computer but HeartCode's own folder; the absolute path, or an error.
function sendable(s, x) {
  return resolveIn(s.root, x)
}

// Images for a helper (the agent tool's "images"), as data: URLs: image URLs (fetched), data: URLs,
// or files: in the project, saved screenshots (OUTPUTS), or a path the user gave in a message.
async function loadImages(list, s, signal) {
  // a list written as text (some models send it so): JSON, or "[a.png, b.png]", or one per line
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      list = list.replace(/^\s*\[|\]\s*$/g, '').split(/[,\n]/).map((x) => x.trim().replace(/^["'`]|["'`]$/g, ''))
    }
  }
  const out = []
  for (const x of [].concat(list ?? []).filter((v) => v != null).map((v) => String(v).trim()).filter(Boolean)) {
    if (x.startsWith('data:image/')) {
      out.push(x)
    } else if (/^https?:\/\//i.test(x)) {
      const res = await fetch(x, { signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) })
      const type = res.headers.get('content-type')?.split(';')[0].trim() ?? ''
      if (!res.ok || !type.startsWith('image/')) throw new Error(`${x} is not an image (${res.status}${type ? `, ${type}` : ''})`)
      const data = Buffer.from(await res.arrayBuffer())
      if (data.length > MAX_IMAGE) throw new Error(`${x} is too big to send (${Math.round(data.length / 1e6)} MB; at most ${MAX_IMAGE / 1e6} MB)`)
      out.push(`data:${type};base64,${data.toString('base64')}`)
    } else {
      out.push(imageUrl(sendable(s, x, 'images'), x))
    }
  }
  return out
}

// An image the message gives is attached: "@shot.png", or a full path (/Users/me/Downloads/a.png,
// ~/a.png; dragged in: quoted, or with "\ " for spaces), when the file is there. A file only named
// ("rename logo.png") isn't: the model reads it if it needs to. The path stays in the text. Too big
// to send: left out, and the message says so.
const IMAGE_PATH = /(^|\s)(@)?(?:(["'])([^"'\n]+?\.(?:png|jpe?g|gif|webp))\3|((?:\\ |[^\s"'])+?\.(?:png|jpe?g|gif|webp)))(?=$|[\s,;:!?).])/gi
export function extractImages(task, root) {
  const images = []
  const text = task.replace(IMAGE_PATH, (m, pre, at, q, quoted, bare) => {
    const file = (quoted ?? bare.replace(/\\ /g, ' ')).replace(/^~(?=\/)/, os.homedir())
    if (!at && !path.isAbsolute(file)) return m
    const abs = path.resolve(root, file)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return m
    try {
      images.push(imageUrl(abs, file))
    } catch (e) {
      return `${pre}${file} (${e.message})`
    }
    return `${pre}${file}`
  })
  return { text, images }
}

// One model working on one chat. The chat (sessions.js) outlives it: switching models keeps it.
export class Session {
  constructor({ client, profile, strat, root, ui, chat }) {
    Object.assign(this, { client, profile, strat, root, ui, chat: chat ?? newChat(root), workflow: true }) // workflow: HeartCode's own extras (reviews, nudges, notes, checks…); a program driving it (-p, --acp) turns them off unless --workflow
    // the system prompt's parts are built (and the project map started) a moment after the start, while the user is
    // still typing, so the first message doesn't wait for them
    setTimeout(() => { try { if (!this.mapAt) SYSTEM(this) } catch {} }, 100).unref()
    setTimeout(() => { if (this.workflow && this.root) warmUp(this.root) }, 200).unref() // the language servers used here before, started now: ready by the first edit
    // the project's conventions are learned beside the work, a few seconds after the session starts, with the first message (a person's session; not a program's run, a helper's or a one-off folder's)
    setTimeout(() => { if (!this.isSub && this.workflow && !this.ui?.noUser && this.root && !this.client?.cli && !this.maxTurns) learnConventions(this, chore, (m) => this.ui.step('conventions', m, '', { note: true })).catch((e) => log('conventions', `failed: ${e.message}`)) }, 4000).unref()
  }

  // A conversation with messages already (resumed, forked, another tab's): its size estimated until
  // the server counts it with the first request (the status bar's ctx)
  #chat
  get chat() {
    return this.#chat
  }
  set chat(v) {
    this.#chat = v
    const m = v?.messages
    if (m?.length > 300 && this.client) {
      this.client.lastTokens = 0 // a long conversation is counted beside the work (the keys wait for nothing); until then not known
      estLater(m, (n) => this.#chat === v && !this.client.lastTokens && (this.client.lastTokens = Math.round(n * (this.strat?.ratio ?? 1))))
    } else if (m?.length && this.client) this.client.lastTokens = Math.round(estMessages(m) * (this.strat?.ratio ?? 1))
  }

  get messages() {
    return this.chat.messages
  }
  set messages(v) {
    this.chat.messages = v
  }
  get history() {
    return this.chat.history
  }

  // Forget what the model has seen (the transcript and rewind points stay).
  reset() {
    this.chat.messages = null
    this.chat.history.length = 0
  }

  // Called before HeartCode changes a file: keeps its first version in this turn, for rewinds.
  track(rel, before) {
    const turn = this.chat.turns.at(-1)
    if (turn && !(rel in turn.files)) turn.files[rel] = before
  }

  // Replaces the conversation so far with a summary the model writes (prompts/compact/*.md).
  // midTask: compacting in the middle of a task, so the model is told to carry on with `task`
  // (the user's request, kept word for word).
  // The conversation before is kept per compaction ("epoch"), so /rewind can still go back.
  // why: what the spinner says the compacting is for ("context 85% full (650k/768k)").
  async compact({ signal, focus = '', midTask = false, task = '', why = '', keep = midTask ? Math.floor(this.strat.context * 0.2) : 0 } = {}) {
    const { chat, client, strat, ui } = this
    const native = strat.actions === 'tools' && Boolean(chat.messages?.length) // guided mode: from chat.history, which has every turn
    const head = chat.messages?.length ? chat.messages.slice(0, chat.messages[0].role === 'system' ? 1 : 2) : [] // the system prompt stays
    let body = native ? chat.messages.slice(head.length) : []
    // the latest turns stay word for word when they fit in `keep` tokens (whole turns: a tool call and its result never part); the rest is summarized
    let tail = []
    if (native && keep > 0) {
      for (let i = body.length - 1; i > 0; i--) {
        if (body[i].role !== 'user') continue
        if (size(body.slice(i)) > keep) break
        tail = body.slice(i)
      }
      body = body.slice(0, body.length - tail.length)
    }
    // a summary made ahead (prepareCompact, from 80% full) of the turns that are still the same: used, and what came
    // after it stays word for word; the compaction is then instant
    const pre = this.pre
    this.pre = null
    const early = native && pre?.summary && chat.messages[head.length + pre.upto - 1] === pre.last && body.length + tail.length > pre.upto
    if (early) [body, tail] = [[...body, ...tail].slice(0, pre.upto), [...body, ...tail].slice(pre.upto)]
    const units = native ? turnUnits(body) : chat.history.map((h) => `User: ${h.task}\nAssistant: ${h.answer}`)
    const conversation = units.join('\n\n')
    if (!conversation.trim()) return null
    const room = roomOf(strat) // characters of conversation one summary request to this model can carry
    const before = native ? size(body) + size(tail) : est(conversation)
    ui.spinner(why ? `${why}: compacting the conversation` : 'compacting the conversation')
    const findings = native ? await this.findings(signal) : ''
    // A model shown its own work tends to carry on with it (calling tools, or writing tool calls
    // as text) instead of summarizing: so it's told what it is, and a reply that isn't a summary
    // is asked for again once. One request when it fits (a cheap model, then this one); else (or
    // when that fails) in parts, at the same time (summarizeParts).
    let summary = early ? pre.summary : ''
    if (early) log('compact', `the summary made ahead is used (${pre.upto} messages); ${tail.length} newer stay as they are`)
    if (!summary && conversation.length <= room) {
      const need = Math.ceil(conversation.length / 3.5 * (strat.ratio ?? 1)) + 2000 // the summary: a cheap, fast model with room for it, then this one
      const ask = (extra = '') =>
        choreAsk(this, 'compact', { messages: [{ role: 'system', content: prompt('compact/summarizer') }, { role: 'user', content: prompt('compact/summarize', { conversation, focus, branch: false, files: '' }) + extra }] }, signal, need)
      try {
        summary = notSummary((await ask()).content)
        if (!summary) {
          log('compact', 'the reply was not a summary; asking again')
          summary = notSummary((await ask(`\n\n${prompt('compact/summarize-again')}`)).content)
        }
      } catch (e) {
        if (e.name === 'AbortError' || signal?.aborted) throw e
        log('compact', `one request failed (${e.message}); in parts`)
      }
    }
    if (!summary) summary = await this.summarizeParts(units, { signal, focus })
    const epoch = chat.epoch ?? 0
    const was = { messages: chat.messages, history: [...chat.history] }
    ;(chat.snapshots ??= [])[epoch] = this.isSub ? was : shelve(chat, was) // on disk at once, not held in memory for the rest of the session (a helper's chat isn't saved)
    chat.sentNotes = [] // the summary replaces the messages the notes came with
    chat.epoch = epoch + 1
    const recap = prompt('compact/summary', { summary, findings, requests: requestsOf(chat) })
    if (chat.messages?.length) {
      chat.messages = midTask && native && !tail.length
        ? [...head, { role: 'user', content: `${recap}\n\n${prompt('compact/continue', { task: clip(task, Math.floor(strat.context * 0.7)) })}` }] // (a huge request is cut: it would fill the window the compacting is making room in)
        : [...head, { role: 'user', content: recap }, { role: 'assistant', content: prompt('compact/acknowledged') }, ...tail]
    }
    chat.history.splice(0, chat.history.length, { task: '(the conversation before this point, summarized)', answer: summary })
    const after = native ? size(chat.messages.slice(head.length)) : est(summary)
    log('compact', `${midTask ? 'auto' : 'manual'}${why ? ` (${why})` : ''}: ~${before} → ~${after} tokens`, summary)
    client.lastTokens = 0 // the server's count was for the conversation before: none yet for this one
    this.counted = null
    ui.stopSpin()
    ui.print(`${c.faint('✻')} ${c.muted(`Compacted the conversation: ~${kTokens(before)} → ~${kTokens(after)} tokens`)}`)
    return summary
  }

  // From 80% full: the summary of the conversation up to its last user message is made in the background, by a
  // cheap model, while the work goes on, so the compaction at 85% has it ready (compact uses it when those turns
  // are still the same). Once per compaction; one that fails or is too big for one request: compact does it then.
  prepareCompact() {
    const { chat, strat } = this
    if (this.pre || strat.actions !== 'tools' || !chat.messages?.length) return
    const head = chat.messages[0].role === 'system' ? 1 : 2
    const body = chat.messages.slice(head)
    let upto = 0
    for (let i = body.length - 1; i > 0 && !upto; i--) if (body[i].role === 'user') upto = i
    const conversation = turnUnits(body.slice(0, upto)).join('\n\n')
    if (upto < 2 || !conversation.trim() || conversation.length > roomOf(strat)) return
    const pre = (this.pre = { upto, last: body[upto - 1] })
    const need = Math.ceil(conversation.length / 3.5 * (strat.ratio ?? 1)) + 2000
    log('compact', `${upto} messages: summarizing ahead, in the background`)
    choreAsk(this, 'compact', { messages: [{ role: 'system', content: prompt('compact/summarizer') }, { role: 'user', content: prompt('compact/summarize', { conversation, focus: '', branch: false, files: '' }) }] }, undefined, need)
      .then((r) => (pre.summary = notSummary(r.content)))
      .catch((e) => log('compact', `summarizing ahead failed: ${e.message}`))
  }

  // A conversation (units: whole turns, as text) too big for one summary request: cut into parts that
  // each fit, summarized at the same time (spread over the chore models: your cheaper ones, then this
  // one), then the part summaries merged into one, in rounds when they don't fit one request (a tree).
  // A part that fails is tried on the next model; one nobody takes whole (too big, or a provider that
  // says so) is halved; failing everything, its user lines stand in for it: never an error.
  async summarizeParts(units, { signal, focus = '', branch = false, files = '' } = {}) {
    const all = choreModels(this, 0).map((t) => ({ t, room: t.self ? roomOf(this.strat) : Math.floor(t.context * 0.6 * 3.5), name: t.model })).filter((m) => m.room > 0)
    const top = Math.max(...all.map((m) => m.room)) // models far smaller than the biggest would only make more parts
    const models = all.filter((m) => m.room >= top / 2)
    const chunk = Math.min(...models.map((m) => m.room))
    const sys = { role: 'system', content: prompt('compact/summarizer') }
    const one = async (text, m, merge) => {
      const client = await choreClientOf(this, m.t)
      const ask = async (extra = '') => notSummary((await asPurpose(client, 'compact', () => client.chat({ messages: [sys, { role: 'user', content: (merge ? prompt('compact/merge', { parts: text, focus }) : prompt('compact/summarize', { conversation: text, focus, branch, files })) + extra }] }, { signal }))).content)
      return (await ask()) || (await ask(`\n\n${prompt('compact/summarize-again')}`))
    }
    const part = async (text, from, merge = false, depth = 0) => {
      let tooLong = true
      for (let k = 0; k < models.length; k++) {
        const m = models[(from + k) % models.length]
        if (text.length > m.room) continue
        tooLong = false
        try {
          const s = await one(text, m, merge)
          if (s) return s
        } catch (e) {
          if (e.name === 'AbortError' || signal?.aborted) throw e
          log('compact', `a part (${text.length} characters) failed on ${m.name}: ${e.message}`)
          if (inputLimit(e, 0)) tooLong = true
        }
      }
      // too big for them, or failed on every one of them (twice over at most: an outage isn't helped by more requests)
      if (text.length > 1500 && (tooLong || depth < 2)) {
        const [a, b] = halve(text)
        log('compact', `a part of ${text.length} characters is split in two (${tooLong ? 'too big' : 'it failed'})`)
        return (await Promise.all([part(a, from + 1, merge, depth + 1), part(b, from + 2, merge, depth + 1)])).join('\n\n')
      }
      log('compact', 'no model summarized a part: its user lines stand in for it')
      return gist(text)
    }
    const parts = packUnits(units, chunk)
    log('compact', `${parts.length} part${parts.length === 1 ? '' : 's'} to summarize at once, by ${models.map((m) => m.name).join(', ')}`)
    this.ui.spinner(`compacting the conversation in ${parts.length} part${parts.length === 1 ? '' : 's'}`)
    let sums = await par(parts.map((text, i) => () => part(text, i)))
    for (let round = 1; sums.length > 1; round++) {
      const groups = packUnits(sums.map((s, i) => `Part ${i + 1}:\n${s}`), chunk, true)
      if (groups.length >= sums.length) break // none fit together: left as they are
      log('compact', `merge round ${round}: ${sums.length} summaries into ${groups.length}`)
      sums = await par(groups.map((text, i) => () => part(text, i, true)))
    }
    return sums.join('\n\n')
  }

  // Before the conversation is summarized, the model working on it writes down what it has found:
  // its conclusions live in its reasoning, which the summary (written from the transcript) never
  // sees, and without them it reads the same files again after every compaction. Asked as the next
  // message of its own conversation with the same tools, so the provider's cache of it still holds;
  // tool calls in the reply aren't run. '' when there's nothing to ask or it fails (the summary alone).
  async findings(signal) {
    const { chat, client, strat } = this
    if (!chat.messages?.length || !this.lastTools) return ''
    // already past the model's window (one step can add a lot): the request would only be refused
    if (strat.context > 0 && tokensOf(chat.messages, this.lastTools.map((t) => t.function), strat.ratio ?? 1) > strat.context * 0.95) {
      log('compact', 'no findings note: the conversation is already past the window')
      return ''
    }
    try {
      const r = await asPurpose(client, 'compact', () => client.chat({ messages: [...chat.messages, { role: 'user', content: prompt('compact/findings') }], tools: this.lastTools }, { signal }))
      const note = String(r.content ?? '').trim()
      log('compact', note ? `findings note: ${note.length} characters` : 'no findings note (the reply had no text)', note)
      return note
    } catch (e) {
      if (e.name === 'AbortError') throw e
      log('compact', `no findings note: ${e.message}`)
      return ''
    }
  }

  // images: data: URLs from the caller (headless input), besides @shot.png in the task.
  async run(task, signal, extra = []) {
    if (!this.isSub) this.client.newMessage?.() // the model list: from #1 again (unless set to stay)
    this.runs = (this.runs ?? 0) + 1
    const { chat, ui } = this
    repairSummary(chat)
    if (this.hooks !== false) this.hooks = loadHooks(this.root) // edits to hooks.json apply right away
    if (!this.isSub) for (const e of takeConfigErrors()) ui.warn(e) // a hooks.json or mcp.json that doesn't parse
    const hook = await runHooks(this, 'UserPromptSubmit', { prompt: task }, signal)
    if (hook.block) {
      const answer = prompt('agent/hook', { reason: hook.block, blocked: true })
      ui.warn(answer)
      return answer
    }
    if (hook.context) task = `${task}\n\n${hook.context}`
    // guided mode only shows the last few exchanges: fold older ones into a summary first
    if (this.strat.actions !== 'tools' && this.autoCompact && chat.history.length > 5) {
      await this.compact({ signal }).catch((e) => e.name === 'AbortError' ? Promise.reject(e) : ui.warn(`could not compact: ${e.message}`))
    }
    const epoch = chat.epoch ?? 0
    chat.turns.push({ id: Math.random().toString(36).slice(2, 10), task, at: new Date().toISOString(), epoch, msgIndex: chat.messages?.length ?? 0, histIndex: chat.history.length, logIndex: ui.inputMark ?? Math.max(0, ui.log.length - 1), files: {} })
    const turn = chat.turns.at(-1)
    if (!this.isSub && chat.history.length) { // beside the work, in the wrap-ups' line (a headless run waits for it at the end)
      const before = chat.history.at(-1)
      const job = (this.wrapping ?? Promise.resolve()).then(() => learnCorrection(this, task, before)).catch((e) => log('learn', `correction: ${e.message}`)).finally(() => this.wrapping === job && (this.wrapping = null))
      this.wrapping = job
    }
    // both taken beside the first request, not in front of it (git runs in the background); a tool waits for the snapshot (tools.js)
    const stateBefore = this.isSub ? null : fileState(this.root).catch(() => null) // for the files summary under the answer
    // the project as it is now, for /rewind (snapshots.js). Not a program's run (-p, ACP): it keeps its own history, and a snapshot per run piles up
    let answered
    const afterAnswer = new Promise((r) => (answered = r))
    this.snapPending = this.isSub || ui.noUser ? null : snapshot(this.root, chat.id, turn.id, {
      // a cheap model says what's worth keeping, the first time in a folder: another of your models beside this request;
      // with no other model, this one after its answer (never a second request to the model that is answering)
      ask: async (messages, need) => (choreModels(this, need).length < 2 && (await afterAnswer), chore(this, 'snapshots', messages, undefined, need)),
      say: (m) => ui.step('snapshots', m, '', { note: true }),
      hurry: new Promise((r) => (this.snapHurry = r)), // a tool about to run, the answer given: not held up by that decision
    }).then((c) => (turn.snap = c))
    this.onTurn?.() // saved now: a message sent and not answered yet (quit, crash) can still be continued
    // a summary of the branch the user left (/tree) goes in before this message
    if (chat.branchNote && this.strat.actions !== 'tools') {
      chat.history.push({ task: prompt('compact/branch-note-task'), answer: chat.branchNote })
      delete chat.branchNote
    }
    let { text, images } = extractImages(task, this.root)
    images = [...images, ...extra]
    if (images.length && !this.strat.vision) {
      const seers = (this.team?.() ?? []).filter((t) => t.images) // your models that can, in your order: they describe them
      if (seers.length) text += await this.describeImages(images, seers, text, signal)
      else this.ui.warn(`${this.client.model} can't read images (per its probe); ignoring ${images.length} image(s)`)
      images = []
    }
    if (!this.isSub) log('rotate', `this message starts on ${this.client.provider ?? ''} · ${this.client.model}${this.client.rotation ? ` (#${this.client.rotation.at + 1} of ${this.client.rotation.list.length})` : ''}`)
    log('task', `${text} (${this.strat.actions} mode, ${images.length} image(s))`)
    const native = this.strat.actions === 'tools'
    const answer = await (native ? runNative(this, text, images, signal) : runGuided(this, text, images, signal)).finally(() => (stopServer(this), closeBrowser(this), this.snapHurry?.(), answered())) // the browser a task opened (and the dev server it started for the look) is closed with it
    if (!native && chat.messages?.length) chat.messages.push({ role: 'user', content: text }, { role: 'assistant', content: answer ?? '' }) // a model with tool calls later reads only chat.messages
    log('answer', answer) // the conversation's log
    log('task', `answered (${String(answer ?? '').length} characters)`)
    await this.snapPending
    const before = await stateBefore
    if (before) {
      const list = await filesChanged(this.root, before, chat.turns.at(-1))
      const count = (k) => list.filter((f) => f.status === k).length
      if (list.length) chat.turns.at(-1).counts = { changed: count('changed'), created: count('created'), deleted: count('deleted'), shell: list.filter((f) => f.shell).length } // for /rewind's list
      this.showFiles(list)
    }
    this.history.push({ task: text, answer })
    return answer
  }

  // The files summary under the answer (the screen), and as an event (headless): nothing when no file changed
  showFiles(list) {
    if (!list.length) return
    this.onEvent?.({ type: 'files_changed', files: list.map(({ path, status, added, removed }) => ({ path, status, added, removed })) })
    if (!this.ui.noUser) for (const l of renderFiles(list)) this.ui.print(l)
  }

  // The agent tool: a helper with a fresh conversation and the same tools (but no helpers of its
  // own, no memory, no director) does one job; its final reply is the tool's result. Its steps show
  // under the main conversation's, its file changes count for /rewind like the main agent's.
  // model: one of your models (this one when left out); images: for it to look at (it must see).
  // A helper that fails or replies with nothing: the job goes to the next of your models that can
  // do it, until one does. id: the agent tool call's; the helper's steps go to onEvent (headless,
  // ACP) as that call's.
  async subagent(args, signal, id) {
    if (this.orchestrator && !args.only && !args.part) return runJob(this, args, signal, id) // the orchestrator's job: HeartCode picks the model (orchestrator.js)
    if (String(args.model ?? '').trim().toLowerCase() === 'list') return teamLines(this).join('\n') || 'No other models.' // all of them (the system prompt has the first few)
    const task = String(args.prompt ?? args.task ?? '').trim()
    if (!task) return 'error: give the helper its job in "prompt"'
    // an image named in the job but not given in "images" (a screenshot's path): given, so a model
    // that can see takes the job; one that can't would answer without looking
    const named = [...task.matchAll(/(?:^|[\s"'`(])((?:~|\/|\.{0,2}\/)?[\w./-]+\.(?:png|jpe?g|webp|gif))\b/gi)].map((m) => m[1]).filter((f) => fs.existsSync(path.resolve(this.root, f.replace(/^~(?=\/)/, os.homedir()))))
    const given = [].concat(args.images ?? []).filter(Boolean)
    let images
    try {
      images = await loadImages(given.length || !named.length ? args.images : [...new Set(named)], this, signal)
    } catch (e) {
      if (e.name === 'AbortError') throw e
      if (given.length || !named.length) return `error: ${e.message}`
      images = [] // only named in the job (one it may not send): the job as it was
    }
    const name = (t) => `${t.provider} ${t.model}`
    const { order, first, all, helpers } = this.helperModels(args, images.length > 0)
    if (!first && !args.worker) return `error: no model "${String(args.model).trim()}". ${helpers ? 'Your helpers' : 'Yours'}: ${all.map(name).join(', ')}`
    if (!order.length && !args.worker) return 'error: none of your models can see images'
    const failed = []
    let carry = '' // what a helper that failed had done: the next one is told, not starting over
    if (args.only) {
      // one model, chosen by the orchestrator's ladder: what it says, or its error as it came (to tell a
      // rate limit from bad work); the ladder records how it did
      // exactly the model the ladder picked (args.worker), not one looked up among this session's (with
      // one orchestrator picked, the others aren't there: it went to the orchestrator's own model)
      return (await this.#helper(args.worker ?? first, task, images, args.description, id, signal, args.ownFiles, args.root, args.onHelper, args.job))?.trim() ?? ''
    }
    for (const [i, t] of order.entries()) {
      if (args.part) (args.part.by = t.model), (args.part.byProvider = t.provider ?? this.client.provider), sendTodos(this) // a part of the plan: the model doing it, shown beside it
      let answer = ''
      try {
        answer = (await this.#helper(t, carry ? `${task}\n\n${carry}` : task, images, args.description, id, signal, args.ownFiles, args.root))?.trim()
      } catch (e) {
        if (e.name === 'AbortError' || signal?.aborted) throw e
        if (e.maxTurns) return `error: the helper ${e.message}` // the caller's limit: every other model would stop there too
        failed.push(`${t.model}: ${clip(e.message, 150)}`)
        if (e.progress) carry = prompt('agent/helper-progress', { model: t.model, why: clip(e.message, 150), done: e.progress })
      }
      record({ provider: t.provider ?? this.client.provider, model: t.model ?? this.client.model }, answer ? 'helped' : 'helper-failed') // its track record (record.js)
      if (answer) return t === first ? answer : `(Answered by ${name(t)}, not ${name(first)}${failed.length ? `: ${failed.join('; ')}` : ''})\n\n${answer}`
      if (failed.length < i + 1) failed.push(`${t.model}: no reply`)
      if (order[i + 1]) this.ui.handover(order[i + 1].model, `${t.model} couldn't do it (${failed.at(-1).slice(t.model.length + 2)})`)
    }
    return `error: none of your models that can do it managed: ${failed.join('; ')}`
  }

  // The models a helper's job goes to, in order: the one asked for (args.model), then the helpers you
  // ticked (then this model), else this model and your others, in your list's order; only those that
  // see images when it comes with some. first: the one asked for (undefined: no such model).
  helperModels(args, withImages) {
    const name = (t) => `${t.provider} ${t.model}`
    const self = { provider: this.client.provider, model: this.client.model, images: this.strat.vision, tools: this.strat.actions === 'tools', self: true }
    const team = this.team?.() ?? []
    const helpers = helpersOf(team)
    const all = helpers ? [...helpers, self] : [self, ...team]
    const want = String(args.model ?? '').trim()
    // only one model available (a pinned model, or you have just one): helpers use it, whatever was asked
    const first = !want || all.length === 1 ? all[0] : (all.find((t) => name(t) === want || `${t.provider}/${t.model}` === want) ?? all.find((t) => t.model === want || want.endsWith(` ${t.model}`) || t.model.endsWith(`/${want}`)))
    const able = (t) => !withImages || t.images
    // a kind of job and no model named: the helpers good at it first. Picked for you (auto): the
    // fastest of them in its test, and if it fails the best-ranked of the rest (a stronger one, by
    // the rankings and the track record); picked by you: best-ranked first
    const fit = !want && helpers && HELPER_JOBS[args.job] ? helpers.filter((t) => t.jobs.includes(args.job) && able(t)) : []
    if (fit.length) {
      const auto = fit[0].auto
      const fast = auto ? [...fit].sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity))[0] : fit[0]
      const rest = all.filter((t) => t !== fast && able(t))
      const strong = auto ? rest.map((t) => ({ t, score: scoreOf(t.model) })).sort(byRecord).map((x) => x.t) : [...fit.filter((t) => t !== fast), ...rest.filter((t) => !fit.includes(t))]
      return { order: [fast, ...strong], first: fast, all, helpers }
    }
    let order = first ? [first, ...all.filter((t) => t !== first)].filter(able) : []
    if (first && !order.length && helpers) order = [self, ...team].filter(able) // no helper sees images: any of yours that does
    return { order, first, all, helpers }
  }

  // One helper on one model (t: this one, or another of yours), with its own connection (a helper's
  // failure moves no one else on to another model) that gives up after a few tries (then the next
  // model gets the job).
  // root: a copy of the project to work in instead (a part done by two models to compare): its
  // changes stay there, not this message's, until the better one is brought over (tools.js)
  async #helper(t, task, images, description, id, signal, ownFiles, root = this.root, onHelper, job) {
    const own = root === this.root
    let { client, profile, strat } = this
    if (this.engineFor) {
      ;({ client, profile, strat } = await this.engineFor(t))
      client.jobWorker = Boolean(job && !job.self) // one that can't run isn't bad work: no mark on its record (client.js cantRun)
      const was = client.retryIf
      client.retryIf = (e, attempt) => attempt < 3 && e.name !== 'TimeoutError' && e.status !== 429 && e.status !== 413 && (!was || was(e, attempt)) // silent (not starting, or stopping midway: each try would wait as long again), rate-limited or too large: the next model, not another try
    }
    // a thinking model on a job: as much thinking as the job's level needs (Quick and Everyday low, Build medium, Expert
    // high), unless you set the effort yourself
    if (job && strat.thinking && !this.effortChosen && this.engineFor) client.effort = ['low', 'low', 'medium', 'high'][Math.min(job.level ?? 0, 3)]
    const label = clip(String(description ?? '').trim() || task.split('\n')[0], 60) // its model is named on the agent line
    const helper = new Session({ client, profile, strat, root, ui: helperUI(this.ui, label, client.model, job), chat: newChat(root) })
    helper.label = label
    // an orchestrator's job: its tokens and cost counted on it (and in the chat's, as before)
    const spent = client.onSpend
    if (job) client.onSpend = function (u) {
      const one = {}
      addUsage(one, u, client.price?.())
      job.tok += (one.input ?? 0) + (one.output ?? 0)
      job.cost += one.cost ?? 0
      job.priced ||= Boolean(one.priced)
      return spent?.call(this, u)
    }
    helper.chat.turns = this.chat.turns.slice(-1) // this message's turn: its file changes go there (track), the changes tool reads them
    if (ownFiles?.length) helper.ownFiles = ownFiles.map((f) => path.resolve(root, f)) // a part of the plan: changes only its own files
    Object.assign(helper, { isSub: true, origin: this.origin ?? this, research: this.research, ran: this.ran, noResearch: this.noResearch, mcp: this.mcp, skills: this.skills, hooks: this.hooks, allowTools: this.allowTools, denyTools: this.userDeny ?? this.denyTools, maxTurns: this.maxTurns, autoCompact: this.autoCompact, appendSystem: this.appendSystem, ownSystem: this.ownSystem, workflow: this.workflow, fileCache: this.fileCache, noFormat: this.noFormat, noLsp: this.noLsp })
    helper.track = own ? (rel, before) => this.track(rel, before) : () => {}
    // a helper that can't see, given screenshots by a tool (a browser): one of your models that can
    // describes them for its job (it has no helpers of its own to ask)
    const seers = strat.vision ? [] : (this.team?.() ?? []).filter((x) => x.images)
    if (seers.length && this.engineFor) helper.describeFor = async (files) => (await this.describeImages(files.map((f) => imageUrl(f)), seers, task, signal, () => prompt('agent/describe-screenshot', { task: clip(task, 1500) }))).trim()
    helper.mcpGate = async () => (await this.#gate(helper), () => {})
    helper.role = job ? (job.self ? 'orchestrator' : 'worker') : 'helper' // who it is, for a program reading the output
    if (this.onEvent) helper.onEvent = (e) => this.onEvent({ ...e, parent: id, helper: label, role: helper.role })
    onHelper?.(helper) // the orchestrator's watch on it (orchestrator.js)
    log('agent', `helper "${label}" (${images.length} image(s)): ${task}`)
    this.ui.helpers?.set(label, { id, model: `${t.provider ?? client.provider}/${t.model ?? client.model}`, role: helper.role, what: 'starting' }) // a line under the spinner while it works (helperUI keeps it up to date)
    try {
      const answer = await (strat.actions === 'tools' ? runNative : runGuided)(helper, task, images, signal)
      log('agent', `helper "${label}" done`, answer)
      return answer
    } catch (e) {
      e.progress ??= progressOf(helper) // what it did before it failed: the next helper goes on from there
      throw e
    } finally {
      helper.ended = true // its files are free for the others again
      for (const [f, w] of this.liveEdits ?? []) if (w === helper) this.liveEdits.delete(f)
      if (job) client.onSpend = spent
      if (this.ui.helpers?.delete(label)) this.ui.render?.()
      this.#release(helper)
      // its changes are this message's: the not-done checks and the review see them
      if (own && helper.changed?.size && this.changed) {
        for (const f of helper.changed) this.changed.add(f)
        this.lastChangeAt = ++this.seq
        this.checksSince = 0
      }
    }
  }

  // The MCP servers (a browser…) are one helper's from its first MCP call to its end: helpers
  // working at the same time don't drive the same browser; the others (and this conversation)
  // wait their turn. One turn for all of them, so two helpers can't each hold one the other waits on.
  // ponytail: helpers that use different servers wait for each other too; a turn per server needs
  // a fixed order of taking them (or waiting without holding) to stay deadlock-free.
  // Returns what ends the turn: a helper's lasts until it ends (#helper), this conversation's until
  // its call is done.
  async mcpGate() {
    await this.#gate(this)
    return () => this.#release(this)
  }
  async #gate(who) {
    while (this.mcpTurn && this.mcpTurn.who !== who) await this.mcpTurn.done
    if (!this.mcpTurn) {
      let release
      const done = new Promise((r) => (release = r))
      this.mcpTurn = { who, done, release }
    }
  }
  #release(who) {
    if (this.mcpTurn?.who !== who) return
    const { release } = this.mcpTurn
    this.mcpTurn = null
    release()
  }

  // What this model can do (the abilities table's x): from its profile and models.dev
  myAbilities() {
    const k = limitsOf(this.client.provider, this.client.baseUrl, this.client.model) ?? {}
    return { images: this.strat.vision, thinking: this.strat.thinking, context: this.strat.context, audio: Boolean(k.audio), makesImages: Boolean(k.makesImages) }
  }

  // One step on the first of these models that gives an answer (the next one when one fails): { by, reply },
  // or null. Who did it is shown as a step in the conversation. content: the message's parts or text.
  async askOthers(models, content, { ability, doing, done, signal, body = {} }) {
    for (const t of models) {
      this.ui.spinner(`${t.model} is ${doing}`)
      try {
        const { client } = await this.engineFor(t)
        client.retryIf = (e, attempt) => attempt < 3 && !e.notStarted
        const reply = await asPurpose(client, 'handoff', () => client.chat({ messages: [{ role: 'user', content }], ...body }, { signal }))
        if (reply.content?.trim() || reply.images?.length) {
          this.ui.step(ability, `${t.model} ${done}`, '', { note: true })
          record({ provider: t.provider ?? this.client.provider, model: t.model }, 'helped') // its track record (record.js)
          return { by: t.model, reply }
        }
      } catch (e) {
        if (e.name === 'AbortError' || signal?.aborted) throw e
        this.ui.warn(`${t.model} couldn't do it (${doing}): ${clip(e.message, 120)}`)
      }
    }
    return null
  }

  // Images for a model that can't see them: your models that can describe each, for the task (the
  // next one when one fails).
  // ask: the request for each (default: an image the user attached).
  async describeImages(images, seers, task, signal, ask = () => prompt('guided/describe-image', { task })) {
    const out = []
    let by = ''
    for (const [i, url] of images.entries()) {
      const got = await this.askOthers(seers, [{ type: 'text', text: ask() }, { type: 'image_url', image_url: { url } }], { ability: 'image', doing: `looking at image ${i + 1}`, done: `described image ${i + 1}`, signal })
      if (got) by = got.by
      out.push(`Image ${i + 1}:\n${got?.reply.content.trim() || '(none of your models that see images could look at it)'}`)
    }
    log('images', `described by ${by}`, out)
    return `\n\n${prompt('agent/images-described', { model: by || 'another model', descriptions: out.join('\n\n') })}`
  }

  // The handoff tool: a step this model can't do (see ABILITIES) goes to the best-ranked of your models
  // that can; what it answers (or the file it made) comes back as the result.
  async handOff(args, signal) {
    const ability = String(args.ability ?? '').trim().toLowerCase()
    const a = ABILITIES[ability]
    if (!a) return `error: no ability "${args.ability}". Abilities: ${handoffAbilities(this.myAbilities(), this.team?.() ?? []).join(', ') || 'none here'}`
    const me = this.myAbilities()
    if (a.has(me, me)) return `error: you can do this yourself (you can ${a.can}).`
    const models = (this.team?.() ?? []).filter((t) => a.has(t, me))
    if (!models.length) return `error: none of your other models can ${a.can}`
    const task = String(args.prompt ?? '').trim()
    if (!task) return 'error: say what the step is in "prompt"'
    const files = (typeof args.files === 'string' ? [args.files] : [].concat(args.files ?? [])).filter(Boolean).map(String)
    let content = task
    let body = {}
    let save
    if (ability === 'vision') content = [{ type: 'text', text: task }, ...(await loadImages(files, this, signal)).map((url) => ({ type: 'image_url', image_url: { url } }))]
    else if (ability === 'audio') content = [{ type: 'text', text: task }, ...files.map((f) => ({ type: 'input_audio', input_audio: { data: fs.readFileSync(sendable(this, f, 'audio')).toString('base64'), format: path.extname(f).slice(1).toLowerCase() || 'wav' } }))]
    else if (ability === 'image-making') {
      if (!args.save_as) return 'error: say where to save the image in "save_as" (a path in the project, like public/hero.png)'
      save = resolveIn(this.root, String(args.save_as))
      if (fs.existsSync(save)) return `error: ${args.save_as} exists already; pick another name`
      body = { modalities: ['image', 'text'], stream: false }
    } else content = [task, ...files.map((f) => `--- ${f} ---\n${fs.readFileSync(sendable(this, f, 'files'), 'utf8')}`)].join('\n\n') // reasoning, long context: the files' text goes in whole
    const doing = { vision: 'looking at the image(s)', audio: 'listening', 'image-making': 'making the image', reasoning: 'thinking it through', 'long-context': 'reading it all' }[ability]
    const got = await this.askOthers(models, content, { ability, doing, done: { vision: 'looked at it', audio: 'listened to it', 'image-making': 'made the image', reasoning: 'thought it through', 'long-context': 'read it all' }[ability], signal, body })
    if (!got) return `error: none of your models that can do this managed (tried ${models.map((t) => t.model).join(', ')})`
    const head = `(Done by ${got.by}, which can ${a.can}; you can't.)`
    if (save) {
      const url = got.reply.images?.[0]?.image_url?.url ?? got.reply.images?.[0]?.url ?? ''
      const m = /^data:image\/[\w+.-]+;base64,(.+)$/s.exec(url)
      if (!m) return `error: ${got.by} answered without an image${got.reply.content ? `: ${clip(got.reply.content, 200)}` : ''}`
      fs.mkdirSync(path.dirname(save), { recursive: true })
      fs.writeFileSync(save, Buffer.from(m[1], 'base64'))
      this.track(path.relative(this.root, save), null)
      return `${head}\nSaved to ${args.save_as}.${got.reply.content?.trim() ? `\n${got.reply.content.trim()}` : ''}`
    }
    return `${head}\n${got.reply.content.trim()}`
  }

  // /btw: a side question, answered from the conversation so far. Nothing goes into the
  // conversation and no tools are offered, so it can run while a task works: on its own client,
  // so the task's request timer and retries are left alone (its cost still counts).
  async side(question, signal) {
    const { client, strat, chat } = this
    const ask = prompt('agent/btw', { question })
    let messages
    if (chat.messages?.length) {
      messages = chat.messages.map((m) => ({ ...m })) // copies: trimming them leaves the real ones alone
      pairTools(messages) // a tool still running has no result yet
      messages.push({ role: 'user', content: ask })
      fitMessages(messages, Math.floor((strat.context * 0.75) / (strat.ratio ?? 1)) - 800)
    } else {
      const past = chat.history.map((h) => `User: ${h.task}\nAssistant: ${h.answer}`).join('\n\n').slice(-Math.floor(strat.context * 2))
      messages = [{ role: 'user', content: past ? `${prompt('agent/btw-history', { conversation: past })}\n\n${ask}` : ask }]
    }
    const side = new Client({ baseUrl: client.baseUrl, apiKey: client.apiKey, model: client.model, provider: client.provider })
    Object.assign(side, { effort: client.effort, quirks: client.quirks, can: client.can, tokenRatio: client.tokenRatio, onSpend: client.onSpend, purpose: 'btw' })
    log('btw', question)
    const res = await side.chat({ messages }, { signal })
    log('btw', 'answer:', res.content)
    return res.content?.trim() ?? ''
  }

  // A summary of the part of a branch the user is leaving (/tree), for the branch they go to.
  async summarizeBranch(conversation, files, signal) {
    if (conversation.length > roomOf(this.strat)) return this.summarizeParts(conversation.split('\n\n'), { signal, branch: true, files: files.join(', ') })
    const request = prompt('compact/summarize', { conversation, files: files.join(', '), branch: true, focus: '' })
    const messages = [{ role: 'system', content: prompt('compact/summarizer') }, { role: 'user', content: request }]
    const summary = notSummary((await choreAsk(this, 'compact', { messages }, signal, Math.ceil(request.length / 3))).content)
    if (!summary) throw new Error('the model did not write a summary')
    return summary
  }

  #extractPrompt(about) {
    const notes = this.memory.relevant(about, 10).map((n) => `[[${n.name}]] — ${n.description} (${[n.scope, ...n.tags].join(', ')})`).join('\n')
    return prompt('agent/memory-extract', { tags: this.memory.tagSummary() || '(none yet)', notes })
  }

  // A small tool loop with the memory tool (saving and tidying notes), and any `extra` tools ({ defs,
  // run(name, args) → result or undefined for the memory tool }). It ends when the model answers, or
  // makes exactly the calls it just made (going round, not getting anywhere).
  async memoryTask(system, user, signal, extra = null) {
    const tools = [...extraTools({ memory: this.memory }), ...(extra?.defs ?? [])].map((f) => ({ type: 'function', function: f }))
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }]
    let last = ''
    const client = extra?.client ?? this.client
    for (;;) {
      const was = client.purpose
      client.purpose = extra?.purpose ?? 'memory' // in the requests log
      let res
      try {
        res = await client.chat({ messages, tools }, { signal })
      } finally {
        client.purpose = was
      }
      messages.push({ role: 'assistant', content: res.content || '', ...(res.toolCalls.length && { tool_calls: res.toolCalls }) })
      if (!res.toolCalls.length) return res.content.trim()
      const these = res.toolCalls.map((t) => `${t.function.name} ${t.function.arguments}`).join('\n')
      if (these === last) return res.content.trim()
      last = these
      for (const call of res.toolCalls) {
        let args = {}
        try {
          args = JSON.parse(call.function.arguments || '{}')
        } catch {}
        const out = (await extra?.run?.(call.function.name, args)) ?? (call.function.name === 'memory' ? await runTool('memory', args, this, signal) : `error: there is no tool named ${call.function.name}`)
        if (call.function.name === 'memory' && (args.action === 'write' || args.action === 'delete') && !failed(out)) this.ui.step('memory', `${args.action === 'write' ? 'saved' : 'deleted'} ${out.match(/\[\[[^\]]+\]\]/)?.[0] ?? ''}${args.scope === 'global' ? ' (global)' : ''}`, '', { note: true })
        messages.push({ role: 'tool', tool_call_id: call.id, content: out })
      }
    }
  }

  // After a task that read the web, ran commands or made files: what's worth knowing next time is
  // saved as notes (project or global), each page it read is kept (marked with what it was used for)
  // or deleted as junk, and throwaway files it made are removed. Done by code after every such task,
  // not left to the model to remember: a fresh, small request (the task, its answer, the lists), on
  // the model that did the task. Helpers' pages are in the same list (they share it).
  // It runs after the answer is back (wrapUpLater), beside whatever you do next: its own connection,
  // one wrap-up at a time; what it needs is taken from the task first, before the next one changes it.
  wrapUpLater(task, answer) {
    const at = { research: this.research, turn: this.chat.turns.at(-1), dirsBefore: this.dirsBefore, dirsAt: this.dirsAt, ran: this.ran, runs: this.runs, troubles: this.troubles?.splice(0) ?? [], stuckLeft: (this.chat.todos ?? []).some((t) => t.status === 'stuck'), review: this.lastReview, model: this.client.model, unstuckLearned: this.unstuckLearned, fixes: this.fixes ?? 0, cantTold: this.cantTold }
    const job = (this.wrapping ?? Promise.resolve())
      .then(() => this.wrapUp(task, answer, undefined, at))
      .catch((e) => log('wrapup', `failed: ${e.message}`))
      .finally(() => this.wrapping === job && (this.wrapping = null))
    this.wrapping = job
  }

  // at: the task's own state (wrapUpLater), else this message's
  async wrapUp(task, answer, signal, at = { research: this.research, turn: this.chat.turns.at(-1), dirsBefore: this.dirsBefore, dirsAt: this.dirsAt, ran: this.ran, runs: this.runs }) {
    if (this.isSub || !this.workflow || !this.memory || this.ui.permission === 'plan') return
    // it struggled (said it was stuck, gave up, was handed over): what blocked it is learned, so the
    // next task like this starts knowing it. Solved: what got it out; not: what to know or try first
    // What it learns from: how it ended (the answer, the review's points), not the excuses given on the
    // way ("I can't browse" would teach giving up); the steps it said it was stuck on, with why.
    const block = resultBlock(answer)
    const unsolved = Boolean(at.stuckLeft || at.review?.verdict === 'no' || (block ? block.failed || block.partly : SAYS_FAILED.test(String(answer ?? '').slice(0, 400))))
    if (at.troubles?.length && (unsolved || !at.unstuckLearned)) { // solved, and what got it out learned already: not again
      const steps = [...new Set(at.troubles.filter((t) => t.step !== 'the task' && t.step !== 'handed over').map((t) => `${t.step}: ${t.why}`))].slice(-2)
      const what = [`${unsolved ? 'Not done' : `Done by ${at.model} after other tries failed`}. Its answer: ${clip(String(answer ?? '').replace(/\s+/g, ' '), 400)}`, at.review?.verdict === 'no' && `The review said: ${clip(at.review.issues.replace(/\s+/g, ' '), 300)}`, steps.length && `Stuck on: ${steps.join(' / ')}`].filter(Boolean).join('\n')
      await learnFromFixes(this, [{ error: what, context: 'general' }], signal, { unsolved, task }).catch((e) => log('learn', `troubles: ${e.message}`))
    }
    // a task that took real figuring out and got done: its how-to is kept as a skill (howto.js), by a cheap model, and the user told
    if (!unsolved && this.workflow && tookFiguring({ ...at, troubles: at.troubles ?? [] })) await saveHowTo(this, { task, answer, ran: at.ran, troubles: at.troubles ?? [] }, (purpose, messages, sig, need) => chore(this, purpose, messages, sig, need)).catch((e) => log('skillsave', `failed: ${e.message}`))
    const pages = at.research ?? []
    const turn = at.turn
    const made = Object.entries(turn?.files ?? {}).filter(([rel, before]) => before === null && fs.existsSync(path.join(this.root, rel))).map(([rel]) => rel)
    // folders the task made that are still empty (a test folder): offered for cleanup too
    const before = await at.dirsBefore
    if (before) for (const d of (await foldersAsync(this.root, signal)) ?? []) if ((!before.has(d) || bornSince(path.join(this.root, d), at.dirsAt)) && isEmptyDir(path.join(this.root, d))) made.push(`${d}/`)
    const ran = at.ran ?? []
    if (!pages.length && !made.length && !ran.length) return
    // only commands, and every one worked the first time (nothing read on the web, no new file, no trouble on the way):
    // there's no page or file to judge and nothing that cost time to note, so no request is made for it
    if (!pages.length && !made.length && !at.troubles?.length && !unsolved && ran.every((r) => r.ok !== false && !/\b(fail|error)/i.test(String(r.result)))) return log('wrapup', 'only commands that worked: nothing to keep or clean up')
    const commands = ran.map((r) => `- ${clip(r.command.replace(/\s+/g, ' '), 200)} → ${r.result}`).join('\n')
    const known = this.memory.relevant(`${task}\n${answer}\n${pages.map((p) => p.title).join('\n')}`, 12)
    const request = prompt('agent/wrapup-task', {
      task: clip(task, 4000),
      answer: clip(String(answer ?? ''), 4000) + (commands ? `\n\nCommands it ran (newest last):\n${commands.length > 6000 ? `…\n${commands.slice(-6000)}` : commands}` : ''),
      pages: pages.map((p) => `- [${p.kind}] ${p.title}${p.url ? ` — ${p.url}` : ''} → file: ${p.file}`).join('\n') || '(none)',
      files: made.map((f) => `- ${f}`).join('\n') || '(none)',
      notes: known.map((n) => `- [[${n.name}]] (${n.scope}) — ${n.description}`).join('\n') || '(none)',
    })
    const files = new Set(pages.map((p) => p.file))
    const scratch = new Set(made)
    const mine = at.runs // a message sent since: its task may use these files, so none are deleted
    const kept = []
    const dropped = []
    const removed = []
    const defs = [
      { name: 'research', description: 'Keep (verdict "used", with used_for) or delete (verdict "junk") one page or search the task read.', parameters: { type: 'object', properties: { file: { type: 'string' }, verdict: { type: 'string', enum: ['used', 'junk'] }, used_for: { type: 'string' } }, required: ['file', 'verdict'] } },
      { name: 'scratch', description: 'Keep or delete one new file the task made.', parameters: { type: 'object', properties: { path: { type: 'string' }, verdict: { type: 'string', enum: ['keep', 'delete'] } }, required: ['path', 'verdict'] } },
    ]
    const run = (name, a) => {
      if (name === 'research') {
        const f = [...files].find((x) => x === a.file || path.basename(x) === path.basename(String(a.file ?? '')))
        if (!f) return `error: "${a.file}" isn't one of the pages this task read: ${[...files].join(', ')}`
        if (a.verdict === 'junk') return removeResearch(this.root, f) ? (dropped.push(f), `Deleted ${f}.`) : `error: ${f} is gone already`
        return markUsed(this.root, f, String(a.used_for ?? '').trim()) ? (kept.push(f), `Kept ${f}.`) : `error: ${f} is gone`
      }
      if (name === 'scratch') {
        let rel = String(a.path ?? '').trim().replace(/^\.\//, '')
        if (!scratch.has(rel) && scratch.has(`${rel}/`)) rel = `${rel}/` // a folder named without its slash
        if (!scratch.has(rel)) return `error: "${rel}" isn't one of the new files this task made: ${[...scratch].join(', ')}`
        if (a.verdict !== 'delete') return `Kept ${rel}.`
        if (this.runs !== mine) return `Kept ${rel}: the user has gone on to another task, which may use it.`
        if (rel.endsWith('/')) {
          if (!isEmptyDir(path.join(this.root, rel))) return `error: ${rel} isn't empty: delete the files in it first, or keep it`
          fs.rmSync(path.join(this.root, rel, '.DS_Store'), { force: true })
          fs.rmdirSync(path.join(this.root, rel))
        } else fs.rmSync(path.join(this.root, rel), { force: true })
        scratch.delete(rel)
        removed.push(rel)
        this.ui.step('cleanup', `removed ${rel}`, '', { note: true })
        return `Deleted ${rel}.`
      }
    }
    try {
      const client = await choreClient(this, 0, true)
      const said = await this.memoryTask(prompt('agent/wrapup'), request, signal, { defs, run, client, purpose: 'wrapup' })
      log('wrapup', `${said} | pages kept ${kept.length}, deleted ${dropped.length}; files removed ${removed.length}`)
      if (kept.length || dropped.length) this.ui.step('research', `kept ${kept.length} page${kept.length === 1 ? '' : 's'}${dropped.length ? `, deleted ${dropped.length} as junk` : ''}`, '', { note: true })
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) throw e
      log('wrapup', `failed: ${e.message}`)
    }
  }

  // /tidy_memory: merge duplicates, drop what's outdated, link related notes.
  async tidyMemory(signal) {
    const notes = this.memory.list()
    if (!notes.length) return 'No notes to tidy.'
    this.ui.spinner('tidying the memory')
    const room = Math.floor(this.strat.context * 0.5 * 3.5)
    const text = notes.map((n) => `## [[${n.name}]] (${n.scope}, ${n.type}; tags: ${n.tags.join(', ') || 'none'}) — ${n.description}\n${n.body}`).join('\n\n').slice(0, room)
    const broken = this.memory.brokenLinks().map((b) => `[[${b.to}]] in [[${b.from}]]`).join(', ')
    const summary = await this.memoryTask(this.#extractPrompt(''), prompt('agent/memory-tidy', { notes: text, broken }), signal, { client: await choreClient(this, Math.ceil(text.length / 3), true), purpose: 'memory' })
    this.ui.stopSpin()
    this.ui.print(`${c.faint('✻')} ${c.muted(`Tidied the memory${summary && summary !== 'NONE' ? `: ${clip(summary.split('\n')[0], 140)}` : ''}`)}`)
    return summary
  }
}

// The system prompt: prompts/tools/system.md. No absolute path in it: small models copy it into
// tool calls, garbled.
// The user's HEARTCODE.md / AGENTS.md instructions are added when there are any.
// In director mode the director part is added.
// No list of the project's files: the model looks up what the task needs (list_files, search).
// A program's own instructions (--append-system-prompt: Nibedita, a script) come last, and HeartCode's
// own say less then (caller): no role of its own, no "stay in the folder", no way to finish of its
// own, no director; they're told to follow the program's where they differ.
// One line of context about where HeartCode runs, so the model knows the OS, shell and tools to expect.
const OS_NAMES = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }
const envLine = () => {
  // the shell run_command really uses (Node's: cmd.exe on Windows, /bin/sh elsewhere), not $SHELL,
  // which on Windows can say bash (Git Bash) while commands still run in cmd.exe
  const shell = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe').split(/[/\\]/).pop() : 'sh'
  return `${OS_NAMES[process.platform] ?? process.platform} (${process.platform} ${os.release()}, ${process.arch})${shell ? `, shell ${shell}` : ''}`
}

// The installers on this machine's PATH, looked for once (a list of what to look for, not of what's allowed;
// the model picks), and the project's own Node manager from its lock file (once a session)
const INSTALLERS = ['brew', 'apt', 'dnf', 'yum', 'pacman', 'zypper', 'apk', 'nix', 'winget', 'scoop', 'choco', 'uv', 'pipx', 'pip', 'pip3', 'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go']
let installersFound
const NODE_LOCKS = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm']]
// In the system prompt: one line (uv first, the project's own Node manager); the whole rules come with the
// first result that shows an install is near (installFor)
const installOf = (s) => {
  if (!s.workflow || s.ownSystem || s.appendSystem) return ''
  s.nodeManager ??= NODE_LOCKS.find(([f]) => fs.existsSync(path.join(s.root, f)))?.[1] ?? ''
  return prompt('agent/install-short', { node: s.nodeManager })
}
const MISSING = /\bcommand not found\b|is not recognized as an? (?:internal|external)|\bnot installed\b|No module named|ModuleNotFoundError|Cannot find module|\bnot found in PATH\b/i
const INSTALLING = /\b(?:install|add)\b/i
export function installFor(s, name, args, out) {
  if (!installOf(s) || (s.chat.sentNotes ??= []).includes('guide:install')) return ''
  const near = (name === 'find_command' && /: not installed$/m.test(out)) || (name === 'run_command' && (MISSING.test(out) || INSTALLING.test(String(args?.command ?? ''))))
  if (!near) return ''
  s.chat.sentNotes.push('guide:install')
  return `\n\n${installRules(s)}`
}
const installRules = (s) => {
  installersFound ??= INSTALLERS.filter((m) => onPath(m))
  return prompt('agent/install', { managers: installersFound.join(', ') || 'none found', node: s.nodeManager, mac: process.platform === 'darwin', linux: process.platform === 'linux', win: process.platform === 'win32', memory: Boolean(s.memory) && !s.isSub, noUser: Boolean(s.ui.noUser) })
}

// The project root's entries, every one (names only), for the system prompt.
// Kept while the folder and its .gitignore are as they were (their modification times): asking git costs about 15 ms
const rootLists = new Map()
const mtimeOf = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0
const rootList = (root) => {
  const key = `${mtimeOf(root)}:${mtimeOf(path.join(root, '.gitignore'))}`
  const was = rootLists.get(root)
  if (was?.key === key) return was.text
  const v = folderView(root)
  const text = v.error ? `(can't read it: ${v.error})` : v.entries.length ? v.entries.join(' · ') + (v.more ? ` · … ${v.more} more` : '') : '(empty)'
  rootLists.set(root, { key, text })
  return text
}

// An always-on skill in the system prompt as the skill tool would give it: its text, the files it
// says come with it (load), and the list of its other files (read with the skill tool's "file")
const alwaysSkill = (k) => {
  const files = skillFiles(k)
  return k.body + (k.load ?? []).map((f) => `\n\n--- ${f} ---\n${readSkillFile(k, f)}`).join('') + (files.length ? `\n\n${prompt('agent/skill-files', { name: k.name, files: files.join('\n') })}` : '')
}

// The project's map (repomap.js), about an eighth of the model's context, 1k to 4k tokens; a worker or helper gets
// the main agent's (it knows where things are without looking).
// Built beside the work, never in front of it: the text from the last build is used (none the first time, if the
// first message comes before the build is done), and a newer build starts for the next message. s.mapText
const mapOf = (s) => {
  if (!s.workflow) return ''
  if (s.isSub) return s.origin?.mapShown ?? s.origin?.mapText ?? ''
  if (!s.mapBusy && (s.mapText === undefined || s.mapShown === undefined) && !(Date.now() - s.mapAt < 5000)) { // made when it's needed (none yet, or the shown one dropped by compacting); not more often than every 5 s
    s.mapBusy = true
    s.mapAt = Date.now()
    const tokens = Math.min(4096, Math.max(1024, Math.floor((s.strat?.context || 32768) / 8)))
    s.mapPromise = repoMapLater(s.root, tokens * 3.5)
      .then((map) => (s.mapText = map && prompt('agent/repo-map', { map })))
      .catch(() => {})
      .finally(() => (s.mapBusy = false))
  }
  // the map in the system prompt stays as first shown until the conversation is compacted (its start is rewritten
  // then anyway): a new map every message would change the prompt's start, and the provider's cache of it (local
  // vLLM's prefix cache too) would be lost each time. The model sees new files by looking.
  if (s.mapShown === undefined && s.mapText) s.mapShown = s.mapText
  return s.mapShown ?? ''
}

// The project's conventions (conventions.js), read once a session: the file written in an earlier one, or edited by the user
const conventionsOf = (s) => {
  if (!s.workflow) return ''
  s.conventions ??= conventionsText(s.root)
  return s.conventions && prompt('agent/conventions-rules', { conventions: s.conventions })
}

// The project's check commands, once a session (helpers and workers too: they run them on their own work)
const checksOf = (s) => {
  if (!s.workflow) return ''
  s.checkList ??= checkCommands(s.root)
  return s.checkList.length ? prompt('agent/check-commands', { commands: s.checkList.map((x) => `\`${x}\``).join(', ') }) : ''
}
// A run that looks like a test or a build
const TESTY = /\b(tests?|pytest|jest|vitest|mocha|tsc|lint|check|build)\b|\bnode\s+\S*test\S*/i

// How to call the tools this model got wrong in earlier sessions (its track record): one example each
// from the tool's schema. Taken once per model in a session, so the prompt doesn't change under the
// provider's cache when it gets another one wrong now.
const howToCall = (s) => {
  const seen = ((s.howTo ??= {})[`${s.client?.provider}/${s.client?.model}`] ??= fumbled(s.client ?? {}))
  const defs = [...TOOL_DEFS, ...extraTools(s)].filter((f) => seen.includes(f.name) && allowed(s, f.name))
  return defs.length ? prompt('agent/how-to-call', { examples: defs.map((d) => exampleCall(d)).join('\n') }) : ''
}
const cutoffOf = (s) => limitsOf(s.client?.provider, s.client?.baseUrl, s.client?.model)?.knowledge ?? '' // when its training data ends (models.dev)
// The system prompt in its parts: [name, text] (/context shows each one's size)
export const systemParts = (s) => {
  if (s.ownSystem) return [['program', [s.ownSystem, prompt('agent/through'), s.appendSystem].filter(Boolean).join('\n\n')]] // --system-prompt: the program's, and one line on where the tools come from
  const instructions = userInstructions(s.root)
  return [
    ['system rules', !s.workflow ? prompt('agent/system-lean', { root: s.root, env: envLine(), today: new Date().toISOString().slice(0, 10), caller: Boolean(s.appendSystem), noUser: Boolean(s.ui.noUser || s.isSub) }) : prompt('agent/system', { root: s.root, env: envLine(), today: new Date().toISOString().slice(0, 10), cutoff: cutoffOf(s), rootList: (s.rootShown ??= rootList(s.root)), servers: serversNote(s.root), files: '', more: '', caller: Boolean(s.appendSystem), noUser: Boolean(s.ui.noUser || s.isSub), memory: Boolean(s.memory) && !s.isSub, result: !s.isSub && !s.ui.noUser && s.ui.permission !== 'plan' })], // a finished answer ends with the Result block (askDone)
    ['instructions', instructions && prompt('agent/instructions', { instructions })],
    ['conventions', conventionsOf(s)],
    ['project map', mapOf(s)],
    ['how to call', howToCall(s)],
    ['check commands', checksOf(s)],
    ['installing', installOf(s)],
    ['skills', [...(s.skills?.values() ?? [])].filter((k) => k.use === 'always').map(alwaysSkill).join('\n\n')], // skills that say how to work (use: always), with the files they bring
    ['team', !s.isSub && (s.orchestrator ? prompt('agent/orchestrator', { brief: !s.ui.noUser, solo: Boolean(s.solo) }) : teamPrompt(s))], // the orchestrator doesn't pick models: HeartCode does
    ['helper', s.isSub && prompt('agent/subagent')],
    ['caller', s.appendSystem && prompt('agent/instructions', { instructions: s.appendSystem, caller: true })],
  ].filter(([, t]) => t)
}
const SYSTEM = (s) => systemParts(s).map(([, t]) => t).join('\n\n')

// The helpers you ticked on Your models (jobs: what for), best-ranked first; null when none are.
export const helpersOf = (team) => (team.some((t) => t.jobs) ? team.filter((t) => t.jobs) : null)

// Your other models and what each can do, for the agent tool's model (only when there are any): a
// short line each, in your list's order. With helpers ticked: only them, and what each is good at.
// What a helper did before it failed, for the one that takes its job over: its calls and what came
// back (newest kept when it's long), and the files it changed.
const GUIDE_TEXT = /\n\n(?:How to [^\n]*\(once; keep it in mind\)|Parts on other models \(once)[\s\S]*$/
export function progressOf(h) {
  const out = []
  for (const m of h.messages ?? []) {
    if (m.role === 'assistant' && m.content && typeof m.content === 'string') out.push(`said: ${clip(m.content.replace(/\s+/g, ' '), 300)}`)
    if (m.role === 'assistant') for (const c of m.tool_calls ?? []) out.push(`- ${c.function.name} ${clip(c.function.arguments ?? '', 200)}`)
    if (m.role === 'tool') out.push(`  → ${clip(String(m.content ?? '').replace(GUIDE_TEXT, '').replace(/\s+/g, ' '), 300)}`) // without the guidance that came with it
  }
  let text = ''
  for (let i = out.length - 1; i >= 0 && text.length < 8000; i--) text = `${out[i]}\n${text}`
  const files = [...(h.changed ?? [])]
  return [text.trim(), files.length && `Files it changed: ${files.join(', ')}`].filter(Boolean).join('\n')
}

// The system prompt only says they're there; the agent tool with model "list" gives them all (teamLines).
// Each of your other models, for the one answering to choose from: what it can do, its places in the
// public rankings (LMArena), how fast it answered its test, its price, and how it did here (its track record)
const RANKED = { 'text:coding': 'coding', 'webdev:webdev': 'web apps', 'agent:overall': 'long tasks with tools', 'text:hard_prompts': 'hard prompts', 'vision:overall': 'images' }
const teamLines = (s) => {
  const team = s.team?.() ?? []
  const data = loadRankings()
  const can = (t) => [t.tools === false && 'no tool calls', t.images && 'images', t.thinking && 'thinking', t.context && `${kTokens(t.context)} context`].filter(Boolean)
  const ranks = (t) => {
    if (!data) return null
    const at = Object.entries(RANKED).flatMap(([k, what]) => ((r) => (r ? [`${what} #${r.rank} of ${r.of}`] : []))(rankIn(t.model, k, data)))
    return at.length ? `ranked ${at.join(', ')}` : 'not in the rankings'
  }
  const speed = (t) => (t.ms != null ? `answered its test in ${(t.ms / 1000).toFixed(1)}s` : 'not tested')
  const price = (t) => (!t.price || (t.price.input == null && t.price.output == null) ? 'price unknown' : !t.price.input && !t.price.output ? 'free' : `$${t.price.input ?? '?'} in / $${t.price.output ?? '?'} out per M tokens`)
  const done = (t) => {
    const r = records.on && recordOf(t)
    return r && r.good + r.bad >= 1 ? `here: ${Math.round(r.good)} done, ${Math.round(r.bad)} failed${unreliable(t) ? ' (fails most of its work)' : ''}` : null
  }
  const good = (t) => (t.jobs?.length ? `good at: ${t.jobs.map((j) => HELPER_JOBS[j]?.[1]).filter(Boolean).join('; ')}` : null)
  return (helpersOf(team) ?? team).map((t) => `- ${t.provider} ${t.model}: ${[can(t).join(', '), ranks(t), speed(t), price(t), done(t), good(t)].filter(Boolean).join(' · ')}`)
}
const teamPrompt = (s) => {
  const team = s.team?.() ?? []
  if (!team.length) return ''
  return prompt('agent/team', { helpers: Boolean(helpersOf(team)), n: (helpersOf(team) ?? team).length, you: [s.strat.vision ? 'images' : 'no images', s.strat.thinking && 'thinking'].filter(Boolean).join(', ') })
}

const sizeOf = (m) =>
  (Array.isArray(m.content) ? m.content.reduce((n, p) => n + (p.type === 'text' ? est(p.text) : 800), 0) : est(m.content)) +
  (m.tool_calls ? est(JSON.stringify(m.tool_calls)) : 0) +
  (m.reasoning_content ? est(m.reasoning_content) : 0)
export const size = (messages) => messages.reduce((n, m) => n + sizeOf(m), 0)
const kTokens = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

// A chat template's tool-call markup in a reply's text (a tool call the model wrote out): outside
// code blocks, and the reply ends in it (an answer that only mentions such tags isn't one).
const MARKUP = /<\/?tool_call>|<\/?arg_(?:key|value)>|<function=[\w.-]+>|<\|[a-z_]+\|>/i
export function leakedMarkup(text) {
  const prose = String(text ?? '').replace(/```[\s\S]*?(```|$)/g, (m) => ' '.repeat(m.length)) // code keeps its place
  const m = MARKUP.exec(prose)
  return m && /[>}]\s*$/.test(prose) ? m : null
}

// "assistant to=mcp({...})", "to=functions.read_file <|constrain|>json<|message|>{...}": a tool
// call written as text. Returns { name, arguments } (arguments as JSON text), or null.
export function leakedCall(text) {
  const m = /^\s*(?:assistant\s*)?(?:<\|[^|]*\|>\s*)*to=(?:functions\.)?([\w-]+)[^{]*?(\{[\s\S]*\})\s*\)?\s*$/.exec(String(text ?? ''))
  if (!m) return null
  try {
    JSON.parse(m[2])
  } catch {
    return null
  }
  return { name: m[1], arguments: m[2] }
}

// The user's messages in this chat, word for word, newest last (as many as fit in ~1500 tokens):
// they go with every summary, so what was asked is never lost, even when the last message is just
// "continue".
export function requestsOf(chat, room = 1500) {
  const out = []
  for (const t of [...chat.turns].reverse()) {
    const line = `- ${t.task.trim()}`
    if (est(out.join('\n') + line) > room && out.length) break
    out.unshift(est(line) > room ? `${line.slice(0, room * 3)}…` : line)
  }
  return out.join('\n')
}

// A chat compacted by an older HeartCode can hold a "summary" that isn't one (a tool call the
// model wrote as text). It's replaced with what's known for sure: the user's messages.
export function repairSummary(chat) {
  const head = prompt('compact/summary', { summary: '\u0000', requests: '' }).split('\u0000')[0]
  const i = chat.messages?.findIndex((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith(head)) ?? -1
  if (i === -1) return false
  const rest = chat.messages[i].content.slice(head.length)
  if (rest.trim() && !leakedCall(rest.split('\n\n')[0])) return false // a real summary (only a tool call written as text is broken)
  log('compact', 'a broken summary in this chat was replaced with the user\'s messages')
  chat.messages[i] = { ...chat.messages[i], content: prompt('compact/summary', { summary: prompt('compact/summary-lost'), requests: requestsOf(chat) }) }
  if (chat.messages[i + 1]?.role === 'assistant' && leakedCall(chat.messages[i + 1].content)) chat.messages[i + 1] = { role: 'assistant', content: prompt('compact/acknowledged') }
  return true
}

// The summary, or '' when the reply isn't one: empty, too short, or a tool call written as text.
export function notSummary(text) {
  const t = String(text ?? '').trim()
  return t.length < 10 || leakedCall(t) || /^\s*\{\s*"/.test(t) ? '' : t
}

// The characters of conversation one summary request can carry (0.6 of the window; ~3.5 characters a token)
const roomOf = (strat) => Math.floor((strat.context * 0.6 * 3.5) / (strat.ratio ?? 1))
// A conversation as one text per turn (a user message and everything up to the next): whole turns, so
// a tool call is never parted from its result
export function turnUnits(messages) {
  const out = []
  let cur = []
  for (const m of messages) {
    if (m.role === 'user' && cur.length) out.push(transcript(cur)), (cur = [])
    cur.push(m)
  }
  if (cur.length) out.push(transcript(cur))
  return out
}
// Halves of a text, cut at a blank line near the middle
function halve(text) {
  const mid = Math.floor(text.length / 2)
  const at = [text.lastIndexOf('\n\n', mid), text.indexOf('\n\n', mid)].filter((i) => i > 0).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] ?? mid
  return [text.slice(0, at), text.slice(at).replace(/^\n+/, '')]
}
// Units (turns) packed in order into texts of at most `room` characters; a unit bigger than that is cut
// (at its blank lines) first. whole: units are never cut (they're summaries to merge)
export function packUnits(units, room, whole = false) {
  const out = []
  let cur = ''
  for (const u of units) {
    for (const piece of u.length > room && !whole ? splitTo(u, room) : [u]) {
      if (cur && cur.length + piece.length + 2 > room) out.push(cur), (cur = '')
      cur += (cur ? '\n\n' : '') + piece
    }
  }
  if (cur) out.push(cur)
  return out
}
const splitTo = (text, room) => (text.length <= room ? [text] : halve(text).flatMap((p) => splitTo(p, room)))
// What stands in for a part nobody could summarize: the user's lines in it
const gist = (text) => text.split('\n\n').filter((p) => p.startsWith('User:')).map((p) => clip(p, 600)).join('\n') || clip(text, 1500)
// tasks run `n` at a time, results in order
const par = async (tasks, n = 6) => {
  const out = []
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, async () => { for (let k; (k = i++) < tasks.length; ) out[k] = await tasks[k]() }))
  return out
}

// A conversation as plain text, for the model to summarize. Tool calls are described, not written
// as calls, so the summarizer doesn't imitate them.
export function transcript(messages) {
  const text = (content) => (Array.isArray(content) ? content.map((p) => (p.type === 'text' ? p.text : '[image]')).join(' ') : String(content ?? ''))
  return messages
    .map((m) => {
      if (m.role === 'tool') return `[tool result] ${clip(text(m.content), 1500)}`
      const calls = (m.tool_calls ?? []).map((t) => `\n[used the ${t.function.name} tool with: ${clip(t.function.arguments, 400)}]`).join('')
      return `${m.role === 'user' ? 'User' : 'Assistant'}: ${text(m.content)}${calls}`
    })
    .join('\n\n')
}

// Keep the conversation inside the context window: shrink old tool output first, then drop old turns.
export function fitMessages(messages, budget) {
  const total = () => messages.reduce((n, m) => n + sizeOf(m), 0)
  for (let i = 1; i < messages.length - 2 && total() > budget; i++) {
    const m = messages[i]
    if (m.role === 'tool' && m.content.length > 300) m.content = m.content.slice(0, 300) + '\n[older output trimmed]'
  }
  while (total() > budget) {
    const next = messages.findIndex((m, i) => i > 1 && m.role === 'user')
    if (next === -1) break
    messages.splice(1, next - 1)
  }
}

// The model keeps replying with nothing (seen when it's done but its server fails to decode the
// last message): asked once more without tools, for the answer only. Never ends a task with
// nothing: failing that, HeartCode says itself what changed.
async function finalAnswer(s, signal, why = 'empty replies in a row') {
  const { client, ui } = s
  log('task', `${why}; asking for the final answer without tools`)
  ui.spinner('asking for the final answer')
  try {
    const res = await client.chat({ messages: [...s.messages, { role: 'user', content: prompt('agent/final-answer') }] }, { signal })
    const text = res.content?.trim()
    if (text && !leakedCall(text)) {
      s.messages.push({ role: 'user', content: prompt('agent/final-answer') }, { role: 'assistant', content: text })
      ui.stopSpin()
      const out = ui.response()
      out.text(text)
      out.end()
      return text
    }
  } catch (e) {
    if (e.name === 'AbortError') throw e
    log('task', `final answer request failed: ${e.message}`)
  }
  ui.stopSpin()
  const changed = Object.keys(s.chat.turns.at(-1)?.files ?? {})
  const text = prompt('agent/no-final-answer', { model: client.model, changed: changed.join(', ') })
  ui.warn(text)
  return text
}

// An older conversation called MCP tools by their own names (mcp__server__tool: each was offered as
// a tool then). Now they're all behind the one mcp tool, so those calls are rewritten as mcp calls:
// a request then names only tools it offers (some providers refuse one that doesn't). In place.
export function legacyMcpCalls(messages, direct) {
  for (const m of messages ?? []) {
    for (const t of m.tool_calls ?? []) {
      const name = t.function?.name ?? ''
      if (!name.startsWith('mcp__')) continue
      const d = direct?.get(name)
      const parts = /^mcp__(.+?)__(.+)$/.exec(name)
      const server = d?.server ?? parts?.[1]
      const tool = d?.tool ?? parts?.[2]
      if (!server || !tool) continue
      let args = {}
      try {
        args = JSON.parse(t.function.arguments || '{}')
      } catch {}
      t.function = { name: 'mcp', arguments: JSON.stringify({ server, tool, arguments: args }) }
    }
  }
}

// Every tool call needs its result right after it, and every result its call, or the API rejects
// the request (and it would be retried forever). Esc during a tool leaves a call without a result;
// trimming can leave a result without its call. Mends both, in place.
export function pairTools(messages) {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role === 'tool') {
      const owner = messages.slice(0, i).findLast((x) => x.role !== 'tool')
      if (!owner?.tool_calls?.some((t) => t.id === m.tool_call_id)) messages.splice(i--, 1)
      continue
    }
    if (!m.tool_calls?.length) continue
    let j = i + 1
    const have = new Set()
    while (messages[j]?.role === 'tool') have.add(messages[j++].tool_call_id)
    const missing = m.tool_calls.filter((t) => !have.has(t.id)).map((t) => ({ role: 'tool', tool_call_id: t.id, content: '(not run: the user stopped it)' }))
    messages.splice(j, 0, ...missing)
  }
}

async function runNative(s, task, images, signal) {
  const { client, strat, ui } = s
  if (s.mcp?.names.length) {
    ui.spinner('getting the MCP servers\' tools')
    await loadMcpTools(s, signal) // before the system prompt: it has their instructions
  }
  // The model's thinking goes back with its steps while it works on a message (it keeps its plan
  // from one tool call to the next), not into later messages.
  for (const m of s.messages ?? []) delete m.reasoning_content
  legacyMcpCalls(s.messages, s.mcpDirect)
  // The system prompt is rebuilt for every message: files come and go, and a resumed chat's is
  // from back then (it once told the model the project was empty after it had made files).
  // Unchanged, it stays the same text, so a provider's prompt cache still holds.
  if (!s.isSub && s.mapText === undefined) { // the first message: the map (about 100-250 ms) gets a short moment, never longer
    mapOf(s)
    await Promise.race([s.mapPromise, new Promise((r) => setTimeout(r, 600).unref())])
  }
  const sys = SYSTEM(s)
  if (!s.messages) {
    // the chat so far was in guided mode (chat.history only; this message's entry isn't in it yet)
    s.messages = [{ role: 'system', content: sys }, ...s.history.flatMap((h) => [{ role: 'user', content: h.task }, { role: 'assistant', content: h.answer ?? '' }])]
  } else if (s.messages[0]?.content !== sys && s.messages[0]?.role === 'system') {
    s.messages[0] = { ...s.messages[0], content: sys }
  }
  if (s.chat.branchNote && !s.isSub) {
    s.messages.push({ role: 'user', content: s.chat.branchNote }, { role: 'assistant', content: prompt('compact/acknowledged') })
    delete s.chat.branchNote
  }
  s.compactedAt = -1
  // Auto-compact: when the conversation takes 85% of the window of the model answering now (its
  // window as set up, measured or learned; also when that changes mid-task, or the model list moves
  // on to a model with a smaller one), so there's room left for the reply. Its size: what the server
  // counted for this conversation's last request (s.counted) plus the estimate of what came since
  // (the tool results, never counted smaller than estimated: they're often code), or the estimate of
  // all of it when that's more (no count yet: a resumed session, just compacted). After a failed try:
  // again once it has grown by another 5%.
  const used = () => {
    const ratio = strat.ratio ?? 1
    const all = tokensOf(s.messages, toolsFor(s), ratio)
    const k = s.counted
    if (!k?.tokens || k.upTo > s.messages.length) return all
    return Math.max(all, k.tokens + tokensOf(s.messages.slice(k.upTo), null, Math.max(1, ratio)))
  }
  const nearlyFull = () => {
    if (s.compactModel !== client.model) Object.assign(s, { compactModel: client.model, compactFailedAt: 0 }) // a failed try was for another model's window
    return s.autoCompact && strat.context > 0 && used() >= strat.context * COMPACT_SHARE && used() >= (s.compactFailedAt ?? 0)
  }
  const fullness = () => `context ${Math.round((used() / strat.context) * 100)}% full (~${kTokens(used())} of ${kTokens(strat.context)})`
  // Still that full after compacting (what every request carries, the system prompt and the tools'
  // schemas, takes most of the window): compacting again won't free anything, so not until it has
  // grown by another 5% (not a summary request at every step).
  const afterCompact = () => ((s.mapShown = s.rootShown = undefined), (s.compactFailedAt = used() >= strat.context * COMPACT_SHARE ? used() + Math.round(strat.context * 0.05) : 0)) // compacted: a fresh map with the next system prompt
  // Over the current model's window and your list holds a model that can take the whole conversation:
  // move to it instead of compacting — losing nothing beats summarizing when you have a roomier model.
  // Scanned in your list order, so it picks your highest-priority model that fits; false when none of
  // your other models has more room (then the caller compacts: use what's available).
  const roomier = () => {
    const r = client.rotation
    if (!r || r.list.length < 2 || !s.windowOf) return false
    const need = used()
    for (let k = 0; k < r.list.length; k++) {
      if (k === r.at) continue
      const win = s.windowOf(r.list[k])
      if (win > 0 && need <= win * COMPACT_SHARE) {
        ui.print(c.dim(`↻ this chat (~${kTokens(need)}) is past ${client.model}'s window — moving to ${r.list[k].model} (holds ~${kTokens(win)})`))
        client.switchTo(r.list[k], `context ~${kTokens(need)} > ${client.model} window`)
        return true
      }
    }
    return false
  }
  // Already that long from earlier messages: switch to a roomier model, or else compact first, so the
  // new message stays word for word.
  if (nearlyFull() && dropStale(s)) log('compact', 'older copies of files read again shortened first')
  if (nearlyFull() && !roomier()) {
    await s.compact({ signal, why: fullness() }).then(afterCompact, (e) => (e.name === 'AbortError' ? Promise.reject(e) : ui.warn(`could not compact: ${e.message}`)))
  }
  // only the memory notes this message matches go with it (the system prompt has just the tags)
  // each note once per conversation (again if it changed, or after compacting dropped it)
  const sent = new Set(s.chat.sentNotes ?? [])
  const key = (n) => `${n.scope}:${n.name}:${n.description}`
  const notes = (s.memory?.relevant(task) ?? []).filter((n) => !sent.has(key(n)))
  // pages already read for this project that match: titles only (the model opens one when needed)
  const pages = s.isSub || !s.memory ? [] : findResearch(s.root, task, 6).filter((r) => r.kind !== 'search' && !sent.has(`research:${r.name}:${r.fetched}`))
  s.chat.sentNotes = [...sent, ...notes.map(key), ...pages.map((r) => `research:${r.name}:${r.fetched}`)]
  const known = notes.length || pages.length ? prompt('agent/known', { notes: notes.map((n) => `[[${n.name}]] — ${n.description}`).join('\n'), pages: pages.map((r) => `- ${r.title} — ${r.url} (read ${r.fetched}) → ${r.file}`).join('\n') }).trim() : ''
  // the user's design theme, once a conversation (again when the file changes), only for a message about a UI (design.js)
  const theme = !s.isSub && s.workflow && UI_TASK.test(task) ? designTheme(s.root) : null
  const themed = theme && !(s.chat.sentNotes ??= []).includes(theme.key) ? (s.chat.sentNotes.push(theme.key), prompt('agent/design-theme', { file: theme.file, theme: theme.text })) : ''
  const text = [task, known, themed].filter(Boolean).join('\n\n')
  if (!s.isSub) Object.assign(s, { research: [], ran: [], lastQuery: '', dirsBefore: foldersAsync(s.root), dirsAt: Date.now(), noResearch: !s.memory }) // this message's pages and commands (helpers add theirs), and the folders there were, for the wrap-up
  // HeartCode named: its own guide with the message, once a conversation (a question about it starts no work, so it can't wait for that)
  const own = !s.isSub && s.workflow && !s.ownSystem && !(s.chat.sentNotes ??= []).includes('domain:heartcode') && detect(s.root, task).includes('heartcode') ? (s.chat.sentNotes.push('domain:heartcode'), `\n\n${guideText(s, 'heartcode')}`) : ''
  const said = (ui.permission === 'plan' && !s.isSub ? `${text}\n\n${prompt('agent/plan-mode')}` : text) + own
  // the image note goes beside the images themselves, only when there are some (said in the system prompt, a model imagined one)
  const content = images.length ? [{ type: 'text', text: `${said}\n\n${prompt('agent/images-attached', { n: images.length })}` }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] : said
  s.messages.push({ role: 'user', content })
  const askedAt = s.messages.length // this message's steps start here
  s.domainGuides = detect(s.root, task) // the guides for this kind of work, added once it starts on it (guidesFor)
  if (!s.isSub && !s.client.cli && s.workflow) setImmediate(() => readAhead(s, task).then((n) => n && log('ahead', `${n} file${n === 1 ? '' : 's'} read ahead`)).catch(() => {})) // (after the request is on its way: starting git costs 2 ms) beside the request: the likely files into the cache, nothing waits for it
  if (!s.client.cli) await attachNamed(s, task) // files the message names: as if already read (saves a round trip each); a coding CLI reads them itself
  // the tools: built again each step (the model answering may change; client.js leaves them out for
  // one that can't call tools; plan mode may be left mid-message)
  const toolList = () => toolsFor(s).filter((f) => allowed(s, f.name) && !(ui.permission === 'plan' && PLAN_HIDDEN.has(f.name)) && !(f.name === 'ask_user' && (ui.noUser || s.isSub))).map((f) => ({ type: 'function', function: f })) // ask_user: not headless, nor a helper (it reports to the main agent, which asks)
  // finished, said by the model: its answer ends with the Result block (result.js). The interactive CLI's
  // main conversation only, not -p (its caller checks), a helper (it reports), plan mode (the plan's
  // approval ends it) or another program's system prompt
  const askDone = () => !s.isSub && !ui.noUser && s.workflow && !s.ownSystem && ui.permission !== 'plan'
  s.saidDone = null // this message's last answer's Result block: { items, waiting, failed, partly }
  const guard = newGuard(!s.workflow) // calls made again with nothing changed: the earlier result instead
  let lastCall = '' // the last call (tool and arguments), and how many times in a row
  let inRow = 0
  // A todo list left done from an earlier message is cleared; an unfinished one stays.
  if (!s.isSub && s.chat.todos?.every((t) => t.status === 'completed')) s.chat.todos = []
  s.todoTouched = false
  s.task = task // the user's message, for the review
  if (!s.isSub) s.choicesFresh = false // a question about how to do it, this message: replaces the earlier answers (s.chat.choices)
  s.runFails = new Map() // a command that failed (by its tool) → its error; when the same tool runs clean after an edit, that's a verified fix to learn from (any language, not just web)
  s.edits = 0 // successful file edits so far this message (to tell a real fix from a lucky rerun)
  s.userSaid = [] // what the user typed with a "no" to a tool call: sent as their message after the results (declined in tools.js)
  s.acted = false // used a tool this message (so a reply that only promises more is a premature stop)
  let nudged = 0 // reminders sent this message about open todo items, a premature stop, or a Stop hook
  let sinceNudge = true // a tool call made since the last reminder: one that changed nothing isn't sent again (no count: it goes on while the model gets on)
  s.planAsked = false // asked for a plan before its first change, this message
  s.askedUser = s.askNudged = false // asked with ask_user / told to, this message (a reply of questions as text: askedInText)
  s.splitAsked = false // asked whether a plan's parts could run side by side, this message
  s.split = undefined // the user's answer this message: 'several' agents at once, or 'one' (tools.js)
  s.lookedUp = s.researchAsked = false // searched or read the web this message / asked whether the plan needs it
  // what changed and when it was last checked, this message: a change not run/tested since isn't done
  Object.assign(s, { systemKey: null, changed: new Set(), seq: 0, lastChangeAt: -1, lastCheckAt: -1, reviewedAt: -1, checksSince: 0, spots: new Map(), stuckReports: 0, stuckSelf: null, stuckHandovers: 0, troubles: [], fixes: 0, unstuck: [], reviewedRan: 0, ranAt: s.ran?.length ?? 0, checkNudged: false, lastReview: null, gaveUp: new Set(), toldLast: false, unstuckLearned: false, provedAt: -1, proofFails: 0, shrunkTold: false, proofShots: [], pushes: 0, typeLate: [], newFns: new Set(), cleanedUp: false, uiLooked: false, smokeAsked: false, criteriaAsked: false, testNudged: false, reproNudged: false, missingTold: false, cantTold: false, webUsed: false, remindedAt: null, checkedAt: -1 })

  let empty = 0 // replies in a row with neither text nor tool calls
  let visible = '' // the last final answer left on the screen (a repeat that contains it isn't printed again)
  let lastFinal = '' // the last answer it gave (a next one the same, after being told it isn't done: it's stuck)
  let refusedCan = 0 // replies saying it can't (browse, run…) before trying a tool, this message
  let looping = 0 // replies cut for going into a loop, this message
  let stuck = null // why it's going round in circles (then the next model takes over; nothing stops but Esc)
  // Going round in circles: the next of your models carries on (a different model often gets out of
  // it); with no other model, a warning, and it goes on being told what it repeats — only Esc stops it.
  // A helper has only the model it was given and maybe nobody to press Esc: it ends, failed, and
  // the job goes to your next model.
  const handOver = (why, note = '') => {
    const was = client.model
    record(client, 'handover') // its track record (record.js)
    s.gaveUp.add(`${client.provider}/${was}`) // not gone back to this message, nor asked for a second opinion
    if (strongest(s, client, `${was} ${why}`) || client.moveOn?.(`${was} ${why}`, s.gaveUp)) {
      ui.handover(client.model, `${was} ${why}`)
      // the next model sees the whole conversation: told it's taking over, and not to repeat what didn't work
      s.messages.push({ role: 'user', content: prompt('agent/taken-over', { was, why, note: clip(note, 1500), plan: (s.chat.todos ?? []).filter((t) => t.status !== 'completed').map((t) => `- ${t.content}${t.why ? ` (stuck: ${t.why})` : ''}`).join('\n') }) })
      s.stuckReports = 0
      s.troubles?.push({ model: was, step: 'handed over', why })
    }
    else if (s.isSub) throw Object.assign(new Error(`${was} ${why}`), { stuck: true })
    else ui.warn(`${was} ${why} — it carries on, told so; Esc stops it`)
  }
  let garbled = 0 // replies with a tool call written as text (template markup), this message
  let movedOn = 0 // models given up on for that, in this message
  let cut = '' // a reply cut off (its provider's output limit, or the connection ended early): what came of it so far
  let cuts = 0 // cut off in a row: asked to go on, up to 3 times
  let overflows = 0 // refusals as too long in a row (a reply resets it)
  let refitted = false // this step's conversation was just compacted for a smaller model the list moved on to
  // No step limit (helpers too): a long fix takes many steps, and Esc stops it. A caller can set one (--max-turns).
  for (let step = 0; ; step++) {
    if (step && !s.isSub && Date.now() - (s.savedAt ?? 0) > 5000) (s.savedAt = Date.now()), s.onTurn?.() // saved as it goes (every few seconds: a long chat is a big file): a quit, crash or kill mid-task loses little
    const tools = toolList()
    s.lastTools = tools // what the requests carry: the findings note before compacting sends the same (compact)
    if (s.maxTurns && step >= s.maxTurns) {
      if (!s.isSub) ui.warn(`stopped after ${s.maxTurns} steps (--max-turns); say "continue" to go on`)
      throw Object.assign(new Error(`stopped after ${s.maxTurns} steps (--max-turns)`), { maxTurns: true })
    }
    // after a failed compaction, the next try waits until the conversation has grown by 5% of the window
    if (s.autoCompact && strat.context > 0 && used() >= strat.context * 0.8) s.prepareCompact?.() // the summary, ready before it's needed
    if (nearlyFull() && dropStale(s)) log('compact', 'older copies of files read again shortened first')
    if (nearlyFull() && step !== s.compactedAt && !roomier()) {
      s.compactedAt = step
      await s.compact({ signal, midTask: true, task, why: fullness() }).then(
        afterCompact,
        (e) => {
          if (e.name === 'AbortError') throw e
          s.compactFailedAt = used() + Math.round(strat.context * 0.05)
          log('compact', `failed (${e.message}); trying again once it's ~${s.compactFailedAt} tokens`)
        },
      )
    }
    // the system prompt: built once a message, and again when another model answers (your model list)
    // or the prompts changed. Not every step: a change mid-task (a new file at the root, a model's
    // track record) makes the provider read the whole conversation again (its cache is of the start)
    const sysKey = `${client.provider}/${client.model}`
    if (s.systemKey !== sysKey || s.refreshSystem) {
      s.systemKey = sysKey
      s.refreshSystem = false
      const now = SYSTEM(s)
      if (s.messages[0]?.content !== now && s.messages[0]?.role === 'system') s.messages[0] = { ...s.messages[0], content: now }
    }
    pairTools(s.messages)
    ui.spinner('thinking')
    // named by the model that answers: opened at its first word (a failed one moves the list on
    // before that, mid-request); helpers are named in helperUI
    let live = null
    // a reply that was sent back (not finished, handed over) comes off the screen, its note takes its place; true when it did
    // (full screen only: in the scrollback it stays, and a repeat of it isn't printed again, see `visible`)
    const retract = () => Boolean(live?.discard?.()) && ((live = null), (visible = ''), true)
    const reply = () => (live ??= ui.response(client.model))
    // a reply that may be the answer, with a review to come (files changed since the last one): its
    // text is held and shown after the review's line, so the answer is what's last on screen
    // (after being sent back: held too, so the same answer again isn't printed twice)
    const hold = !s.isSub && ((sinceNudge && s.changed?.size > 0 && s.lastChangeAt > (s.reviewedAt ?? 0) && ui.permission !== 'plan') || s.undeclaredSent || (!sinceNudge && nudged > 0))
    const out = { think: (t) => reply().think(t), text: hold ? (t) => t?.trim() && ui.spinner('writing the answer') : (t) => reply().text(t), end: () => reply().end() }
    const showHeld = (text) => {
      if (!hold || !text?.trim()) return
      const r = ui.response(client.model)
      r.text(text)
      r.end()
      visible = text
    }
    const stream = strat.stream
    // A long tool call (a whole file) streams in silently: say what's being written.
    // lookups started while the reply is still coming: a call is whole once the next one starts (the last one waits
    // for the end); a read-only lookup with arguments that parse starts at once. What the reply then holds uses them
    const ahead = new Map() // 'name {args}' → its result (a promise)
    const onToolDelta = (name, args, i = 0, calls = []) => {
      const done = i > 0 ? calls[i - 1] : null
      if (done && !done.started) {
        done.started = true
        const n = done.function.name
        let a = null
        try {
          a = JSON.parse(done.function.arguments || '{}')
        } catch {}
        const sig = a && `${n} ${JSON.stringify(a)}`
        if (a && LOOKUPS.has(n) && allowed(s, n) && !ahead.has(sig)) ahead.set(sig, runTool(n, a, s, signal, done.id).catch((e) => `error: ${e.message}`))
      }
      const file = /"path"\s*:\s*"([^"]+)"/.exec(args)?.[1]
      const what = name === 'run_command' ? 'writing a command' : EDITS.has(name) && file ? `writing ${file}` : `${{ read_file: 'reading', search: 'searching', list_files: 'listing', web_fetch: 'fetching', web_search: 'searching the web', todo: 'planning', agent: 'briefing a helper' }[name] ?? 'preparing'}${file ? ` ${file}` : ''}` // only an edit is "writing" a file
      ui.spinner(`${what}${args.length >= 2000 ? ` · ${(args.length / 1000).toFixed(1)}k characters` : '…'}`)
    }
    let res
    try {
      // a coding CLI (clis.js) works on the message itself: its steps shown as they come, each after the words before it
      // a coding CLI's step (clis.js): on the screen, and to a program reading the output (headless)
      const cliStep = (name, detail) => (live && (live.end(), (live = null)), ui.step(name, detail, '', {}), ui.cliStep?.(name, detail))
      res = await client.chat({ messages: s.messages, tools, stream }, { signal, onToken: (t) => ((sinceNudge || s.undeclaredSent) && s.workflow && startReview(s, task, signal), out.text(t)), onReasoning: out.think, onToolDelta, onRetract: () => (live?.discard?.(), (live = null)), fit: s.autoCompact && !refitted, agent: true, cwd: s.root, mcp: s.mcp, permission: ui.permission, confirm: (q, kind) => ui.confirm(q, kind), onStep: cliStep, onStepFailed: () => (ui.result('failed', { ok: false }), ui.cliStepFailed?.()) })
    } catch (e) {
      // The provider refused the request as too long: compacted for the limit it names (or a bit under
      // what was sent), then sent again. Still too long: compacted harder (no latest turns word for
      // word), then trimmed without a model (old tool output, old turns). Then it fails with its words.
      if (!e.tooBig && e.name !== 'AbortError' && !signal?.aborted && inputLimit(e, 0) && ++overflows <= 3) {
        ui.stopSpin()
        out.end()
        const ratio = strat.ratio ?? 1
        const toolDefs = tools.map((t) => t.function)
        const sentTokens = tokensOf(s.messages, toolDefs, ratio)
        const limit = Math.min(inputLimit(e, sentTokens, client.knownGood ?? 0), Math.floor(sentTokens * 0.9))
        const target = Math.floor(limit * COMPACT_SHARE)
        ui.print(c.dim(`Conversation too long for ${client.model}: compacted, retrying`))
        ui.event?.({ subtype: 'compact', model: `${client.provider}/${client.model}`, ...(s.role && { role: s.role }), reason: 'context-too-long', limit, attempt: overflows })
        log('compact', `${client.model} refused ${sentTokens} tokens (limit ~${limit}): ${e.message}`)
        if (overflows < 3) {
          await s.compact({ signal, midTask: true, task, why: `${client.model} refused it as too long`, keep: overflows === 1 ? Math.floor(target * 0.3) : 0 }).catch((err) => {
            if (err.name === 'AbortError') throw err
            log('compact', `failed (${err.message}); trimmed without a model`)
          })
        }
        if (overflows >= 3 || tokensOf(s.messages, toolDefs, ratio) > target) {
          fitMessages(s.messages, Math.max(500, Math.floor(target / ratio) - est(JSON.stringify(tools))))
          log('compact', `trimmed to ~${tokensOf(s.messages, toolDefs, ratio)} tokens`)
        }
        step--
        continue
      }
      if (!e.tooBig) {
        ui.stopSpin()
        out.end() // what came of it is closed (a helper's turn to show its thinking ends)
        throw e
      }
      // The model list moved on (the one before failed) to a model whose window can't hold the
      // conversation: compacted for it (by it, to its size), then the same step again. Once: still
      // too big after that (its window can't even hold the start), it's sent anyway.
      ui.stopSpin()
      out.end()
      log('compact', e.message)
      refitted = true
      await s.compact({ signal, midTask: true, task, why: `${client.model} took over and its window is smaller` }).catch((err) => {
        if (err.name === 'AbortError') throw err
        log('compact', `failed (${err.message}); sending it anyway`)
      })
      step--
      continue
    }
    refitted = false
    overflows = 0
    ui.stopSpin()
    // the model list moved on to a model without tool calls: it can't act here, so guided mode does
    // the rest of this message (its reply to a request it couldn't take part in is dropped)
    if (strat.actions !== 'tools') {
      out.end()
      log('rotate', `${client.model} has no tool calls; guided mode carries on with this message`)
      const answer = await runGuided(s, task, images, signal)
      s.messages.push({ role: 'assistant', content: answer ?? '' })
      return answer
    }
    if (!stream) {
      out.think(res.reasoning)
      out.text(res.content)
    }
    out.end()
    client.announceSwitch?.() // "↻ … answered": under the reply, on a line of its own
    // the reply went round and round (client.js cut it): told so, and asked again
    if (res.looped) {
      record(client, 'bad-reply') // its track record (record.js)
      if (++looping > 3) {
        handOver(`keeps going into a loop`)
        looping = 0
      } else ui.warn(`${client.model} went into a loop; cut, and asked again`)
      if (res.content.trim()) s.messages.push({ role: 'assistant', content: res.content })
      s.messages.push({ role: 'user', content: prompt('agent/bad-reply', { sample: res.looped }) })
      continue
    }
    s.messages.push({ role: 'assistant', content: res.content || '', ...(res.toolCalls.length && { tool_calls: res.toolCalls }), ...(res.reasoning && res.toolCalls.length && { reasoning_content: res.reasoning }) }) // client.js sends it by the name the provider uses, or not at all
    if (guard.asked && !guard.said && res.content.trim().length > 20) guard.said = res.content // its "tried / know" note, for the next model
    s.counted = { tokens: client.lastTokens, upTo: s.messages.length } // the server's count: up to this reply (auto-compact)
    s.messages.at(-1).writer = client.model // its thinking goes back to this model only (client.js; the field isn't sent)
    // a tool call written out as text instead of made (some models do, after a long conversation): made
    const leak = !res.toolCalls.length && leakedCall(res.content)
    if (leak && tools.some((t) => t.function.name === leak.name)) {
      log('tool', `tool call written as text, made for real: ${leak.name}`)
      res.toolCalls = [{ id: `text_${Date.now().toString(36)}`, type: 'function', function: { name: leak.name, arguments: leak.arguments } }]
      res.content = ''
      s.messages[s.messages.length - 1] = { role: 'assistant', content: '', tool_calls: res.toolCalls }
    }
    // slips in the calls mended (JSON, the tool's name, argument names); what can't be: said exactly, below
    for (const call of res.toolCalls) {
      const r = repairCall(call.function.name, call.function.arguments, tools.map((t) => t.function))
      call.function.name = r.name
      if (r.error) {
        ;(s.badCalls ??= new Map()).set(call.id, r.error)
        if (tools.some((t) => t.function.name === r.name)) fumble(client, r.name) // its track record: later sessions show this model how to call it
      } else if (r.fixed.length) {
        call.function.arguments = JSON.stringify(r.args)
        ;(s.mended ??= new Map()).set(call.id, r.fixed)
      }
    }
    // A tool call written as text in the model's own template (<tool_call>, <arg_key>, <function=…>,
    // <|…|>): not an answer. The model is told and asked again (twice); then the text before the
    // markup is the answer.
    const markup = !res.toolCalls.length ? leakedMarkup(res.content) : null
    if (markup && garbled++ < 2) {
      record(client, 'bad-reply') // its track record (record.js)
      log('task', `${client.model}: a tool call written as text; asking again`, res.content)
      s.messages.pop()
      s.messages.push({ role: 'user', content: prompt('agent/bad-reply', { sample: '' }) })
      continue
    }
    if (markup) {
      res.content = res.content.slice(0, markup.index).trim()
      s.messages[s.messages.length - 1] = { ...s.messages.at(-1), content: res.content }
    }
    if (res.toolCalls.length) {
      showHeld(res.content) // not the answer: shown now, before its calls
      s.acted = sinceNudge = true // did real work this message, for the premature-stop check
      if (res.toolCalls.some((t) => /^web_(search|fetch)$/.test(t.function.name))) s.webUsed = true
    }
    s.lastStop = res.finishReason // why the last reply ended (headless: its stop_reason)
    s.onEvent?.({ type: 'assistant', model: `${client.provider}/${client.model}`, content: res.content, reasoning: res.reasoning, toolCalls: res.toolCalls, stop: res.finishReason }) // headless output
    // a coding CLI did the work itself, with its own tools and checks: its answer is the answer
    if (res.cli) {
      ui.finishSteps?.('') // headless and editors (ACP) have no steps on screen
      showHeld(res.content)
      return res.content
    }
    // An answer cut off (its provider's output limit: no max_tokens is sent, so each has its own; or a
    // connection that ended early): the model goes on where it stopped (3 times in a row at most); the
    // answer is the pieces together. Still cut after that: it stays cut, and says so (stop_reason).
    if (!res.toolCalls.length && res.content?.trim() && (res.finishReason === 'length' || res.finishReason === 'incomplete') && cuts < 3) {
      cuts++
      cut += res.content
      // the connection ended early (no reason it ended, no [DONE]): its provider failed, as an error would; with
      // other models, the next one goes on from what came (out of room, 'length': the same model goes on)
      const was = client.model
      if (res.finishReason === 'incomplete' && (client.rotation?.list.length ?? 1) > 1 && client.moveOn?.(`${was}: its reply broke off (the connection ended early)`)) ui.handover(client.model, `${was}'s reply broke off (the connection ended early)`)
      log('task', `${was}: reply cut off (${res.finishReason}); asking ${client.model === was ? 'it' : client.model} to go on`)
      s.messages.push({ role: 'user', content: prompt('agent/cut-off') })
      continue
    }
    if (cut && !res.toolCalls.length) res.content = cut + res.content
    if (!res.toolCalls.length || res.finishReason !== 'length') [cut, cuts] = ['', 0]
    if (!res.toolCalls.length && !res.content?.trim()) {
      // Nothing at all (seen after a failed tool call): not an answer. With other models, the next one
      // goes on at once; one model alone: the same request again (often fine the second time), then asked
      // to go on, four times in a row at most.
      s.messages.pop() // some APIs reject an empty assistant message
      const alone = (client.rotation?.list.length ?? 1) < 2
      if (empty++ < 3 && alone) {
        log('task', `empty reply ${empty}; ${empty === 1 ? 'asking again' : 'asking the model to continue'}`)
        if (empty > 1 && s.messages.at(-1)?.content !== prompt('agent/empty-reply')) s.messages.push({ role: 'user', content: prompt('agent/empty-reply') })
        continue
      }
      // still nothing: the next model in your list carries on (each one once), before giving up
      const was = client.model
      if (movedOn < (client.rotation?.list.length ?? 1) - 1 && client.moveOn(`${was}: ${empty === 1 ? 'an empty reply' : `${empty} empty replies in a row`}`)) {
        movedOn++
        empty = 0
        ui.handover(client.model, `${was} replied with nothing`)
        continue
      }
      return finalAnswer(s, signal)
    }
    empty = 0
    // "I can't browse / run / see…" with no tool tried this message: it has tools for that. Told what
    // it has, once; said again without trying, the next of your models takes the task
    // HeartCode's own workflow is off (a program drives it, no --workflow): an answer is the answer (no checks, reviews or handovers)
    if (!res.toolCalls.length && !s.workflow) {
      showHeld(res.content)
      return res.content
    }
    // its answer's Result block (askDone): finished, and how each part went; a reply without one isn't
    // said to be finished (each final answer carries its own, also after a review's no)
    const block = !res.toolCalls.length && askDone() ? resultBlock(res.content) : null
    if (!res.toolCalls.length) s.saidDone = block
    if (!res.toolCalls.length && !hold) visible = res.content // streamed: on the screen now
    // it says it didn't manage: its ❌ and 🟡 lines when it wrote the block (❓ ⛔: the user's turn), else its words
    // ("couldn't find it" is the answer, not being stuck, unless the user asked it to find or fix something)
    const saysFailed = (text) => (block ? !block.waiting && (block.failed || block.partly) : SAYS_FAILED.test(text.slice(0, 400)) && !(NOT_THERE.test(text.slice(0, 400)) && !FIND.test(task) && !looksLikeBugFix(task)))
    // gave up too soon (as Nibedita weighs it): a ❌ ⛔ or 🟡 whose ❌ ⛔ lines don't say what was tried, or a
    // request to find something answered after too little looking (counted from its steps, not its words).
    // Sent back with the ways not tried yet, at most MAX_PUSHES times a message (what isn't there isn't
    // chased for good); after that, a ❌ is "stuck" as before (another approach, another model)
    if (block && !s.isSub && s.pushes < MAX_PUSHES && (block.failed || block.items.some((x) => x.state === 'blocked'))) {
      // accepted when it says what it tried or where it looked; pushed to try only when it tried nothing at all
      const untold = block.items.filter((x) => ['failed', 'blocked'].includes(x.state) && !/\b(?:tried|looked|searched|checked|ran)\b/i.test(x.text)).map((x) => `${x.state === 'failed' ? '❌' : '⛔'} ${x.text}`)
      const nothing = !s.messages.slice(Math.min(askedAt, s.messages.length)).some((m) => m.tool_calls?.length)
      if (untold.length) {
        s.pushes++
        retract()
        log('task', `result lines without what was tried (${s.pushes}): ${untold.length}${nothing ? ', nothing tried' : ''}`)
        s.messages.push({ role: 'user', content: prompt('agent/gave-up', { request: clip(task, 3000), untold: untold.join('\n'), nothing }) })
        if (!s.isSub) ui.print(c.faint(c.italic(nothing ? `✻ it stopped before trying anything: HeartCode sent it back to try` : `✻ HeartCode asked it to say what it tried`)))
        nudged++
        sinceNudge = false
        continue
      }
    }
    if (!res.toolCalls.length && !s.acted && !s.isSub && CANT.test(res.content)) {
      log('task', `${client.model} said it can't, without trying a tool (${++refusedCan})`)
      if (refusedCan === 1) {
        s.messages.push({ role: 'user', content: prompt('agent/you-can', { mcp: (s.mcp?.names ?? []).join(', ') }) })
        continue
      }
      if (refusedCan === 2) {
        const was = client.model
        handOver(`said it can't do it, without trying its tools`)
        if (client.model !== was) refusedCan = 0 // the next model: told once too
        continue
      }
    }
    // its answer says it didn't manage ("couldn't", "still not loading", "unable to"): taken as saying
    // it's stuck: told to change approach, then a second opinion, then the next model (stuckSaid);
    // after two models took over, its plain account of what blocks it is the answer
    const sameAfterNo = s.lastReview?.verdict === 'no' && lastFinal && res.content.replace(/\s+/g, ' ').trim().slice(0, 300) === lastFinal.replace(/\s+/g, ' ').trim().slice(0, 300) // a review said no, and it gives the same answer again
    if (!res.toolCalls.length && s.acted && !s.isSub && !s.toldLast && (sameAfterNo || saysFailed(res.content))) { // told to say plainly what blocks it: that answer is the answer
      const why = clip(res.content.replace(/\s+/g, ' ').trim(), 200)
      s.messages.push({ role: 'user', content: await stuckSaid(s, 'the task', why, signal, undefined, true) })
      if (s.stuckSelf) {
        handOver(s.stuckSelf)
        s.stuckSelf = null
        s.stuckHandovers++
      }
      continue
    }
    // told it isn't done (open todos, a review's no, its own "couldn't"), and it answers again without
    // doing anything: the same answer, or one that only promises: the next of your models takes the task
    const norm = (a) => a.replace(/\s+/g, ' ').trim()
    const same = (a, b) => a && b && a.replace(/\s+/g, ' ').trim().slice(0, 300) === b.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (!res.toolCalls.length && !sinceNudge && nudged && !s.undeclaredSent && !s.isSub && client.rotation && (s.stuckHandovers ?? 0) < 2 && (same(res.content, lastFinal) || PROMISED_MORE.test(res.content) || saysFailed(res.content) || s.proofFails > 0)) {
      retract()
      handOver(s.proofFails > 0 ? `was told its page doesn't work when HeartCode opens it, and said it's done without changing anything` : `was told it isn't done and answered again without doing anything`)
      s.stuckHandovers++
      sinceNudge = true
      continue
    }
    const before = lastFinal
    if (!res.toolCalls.length) lastFinal = res.content
    // its page is still broken in HeartCode's check and nobody's left to take over: said, not hidden behind "done"
    if (!res.toolCalls.length && !sinceNudge && s.proofFails > 0 && !s.isSub) ui.warn(`HeartCode's own check: the page still doesn't work (errors, or nothing shown or drawn); this answer isn't proven`)
    if (!res.toolCalls.length) {
      // worked on the task (changed or ran something) and stopped without saying it's finished: asked
      // whether every part is done and checked, with the request. No cap: it ends when it writes the block,
      // or answers again without doing anything (sinceNudge), or Esc
      const undeclared = sinceNudge && askDone() && !s.saidDone && worked(s) ? prompt('agent/not-done', { undeclared: true, request: clip(task, 3000) }) : null
      const afterAsk = s.undeclaredSent // the answer after "is every part done?": the final one, checked like any
      s.undeclaredSent = Boolean(undeclared) // answering that again with nothing done isn't a handover
      if (undeclared) log('task', 'stopped without a Result block; asked whether it is finished')
      // only the block, after "is every part done?" or a review: the answer it finishes is the one before
      // (checked and reviewed with it: the files it names, what it says it did)
      const answer = block && !block.before && before ? `${resultBlock(before)?.before ?? before.trim()}\n\n${res.content.trim()}` : res.content
      const more = (sinceNudge || afterAsk) && (undeclared ?? (s.saidDone?.waiting ? null : (await notDone(s, signal, nudged > 0, answer)) ?? (await review(s, task, answer, signal))))
      // after the review's line, and only the answer that stays; one sent back comes off the screen (its note below); a repeat of one still on screen: not twice
      if (more) retract()
      else if (!visible || !norm(res.content).includes(norm(visible))) showHeld(res.content)
      if (!more) {
        if (!s.isSub && worked(s) && !s.saidDone?.waiting && (s.saidDone || !askDone() || afterAsk)) record(client, s.proofFails > 0 ? 'not-proven' : s.saidDone?.failed ? 'failed' : 'done') // work done (not a chat answer): its track record (record.js)
        s.wrapUpLater?.(task, answer) // after the answer, beside what comes next
        return answer
      }
      if (!s.isSub) ui.print(c.faint(c.italic(`✻ ${undeclared ? 'HeartCode asked whether every part is done and checked' : 'not finished yet: HeartCode asked it to go on'}`))) // the next answer isn't a mystery
      nudged++
      sinceNudge = false
      // sent back: its next answer ends with the block again (s.saidDone is that answer's)
      s.messages.push({ role: 'user', content: more })
      // said done twice and its page is still broken in HeartCode's own check: the best-ranked model takes over
      if (s.proofFails >= 2 && !s.isSub && client.rotation) {
        handOver(`said it was done ${s.proofFails} times, and its page still doesn't work when HeartCode opens it`)
        s.proofFails = 0
      }
      continue
    }

    // Helpers (agent) asked for in one reply work at the same time: the same model or several.
    // ponytail: no cap on how many at once; add one if a provider's rate limit makes them crawl.
    const argsOf = (call) => {
      try {
        return JSON.parse(call.function.arguments || '{}')
      } catch {
        return null
      }
    }
    // a helper's line: its job, and the model doing it (named once here; its steps go by its job)
    const helperLine = (a) => `${clip(String(a.description ?? '').trim() || 'helper', 70)} ${c.faint(`· ${s.helperModels?.(a, [a.images ?? []].flat().length > 0).order[0]?.model ?? (a.model || client.model)}`)}` // the model that will do it
    const together = new Map()
    const agents = res.toolCalls.filter((x) => x.function.name === 'agent').length
    // several jobs in one reply: all at the same time (Esc stops them all)
    for (const call of res.toolCalls) {
      const args = argsOf(call)
      if (call.function.name !== 'agent' || !args || !allowed(s, 'agent') || agents < 2) continue
      ui.step('agent', helperLine(args))
      together.set(call.id, runTool('agent', args, s, signal, call.id))
    }
    // several ask_user calls in one reply: one dialog, a tab each (the first call asks them all)
    const questionsOf = (a) => {
      try {
        return typeof a.questions === 'string' ? JSON.parse(a.questions) : (a.questions ?? a)
      } catch {
        return a
      }
    }
    const asks = res.toolCalls.filter((call) => call.function.name === 'ask_user' && argsOf(call))
    const askedWith = new Set(asks.length > 1 ? asks.slice(1).map((call) => call.id) : [])
    if (askedWith.size) asks[0].function.arguments = JSON.stringify({ questions: asks.flatMap((call) => [questionsOf(argsOf(call))].flat()) })
    // lookups in one reply (searches, pages, files) run at the same time; the same one twice, once
    const early = new Map() // call id → { refused } or { running }
    const bySig = new Map()
    for (const call of res.toolCalls) {
      const name = call.function.name
      const args = argsOf(call)
      const readCmd = name === 'run_command' && args && !args.background && readOnlyCommand(String(args.command ?? '')) && ui.permission !== 'plan' && !asksFirst(ui.permission, ui.overrides, 'readcmd') && res.toolCalls.filter((x) => x.function.name === 'run_command').length > 1
      if ((!LOOKUPS.has(name) && !readCmd) || !args || !allowed(s, name)) continue
      const sig = `${name} ${JSON.stringify(args)}`
      const refused = guard.before(name, args)
      if (refused) early.set(call.id, { refused })
      else early.set(call.id, { running: bySig.get(sig) ?? bySig.set(sig, ahead.get(sig) ?? runTool(name, args, s, signal, call.id)).get(sig) }) // started while the reply came (ahead), or now
    }
    for (const call of res.toolCalls) {
      const name = call.function.name
      const args = argsOf(call)
      const detail = !args
        ? ''
        : args.server
          ? `${args.server} · ${args.tool ?? ''}`
          : name === 'memory'
            ? `${args.action} ${args.name ? `[[${args.name}]]` : (args.query ?? '')}`
            : name === 'manage' || name === 'background'
              ? [args.action, args.kind, args.name, args.id && `#${args.id}`].filter(Boolean).join(' ')
              : name === 'batch'
                ? `${[args.calls ?? []].flat().length} lookups: ${[args.calls ?? []].flat().map((x) => `${x?.tool ?? x?.name} ${x?.args?.path ?? x?.args?.query ?? x?.args?.url ?? ''}`.trim()).join(' · ')}`
                : name === 'agent'
                ? ''
                : name === 'todo' || name === 'ask_user'
                  ? ''
                  : name === 'search'
                    ? `"${clip(String(args.query ?? ''), 50)}"${args.path ? ` in ${args.path}` : ''}`
                    : (args.path ?? args.url ?? args.query ?? args.filter ?? args.name ?? '')
      const shown = name !== 'run_command' && !together.has(call.id) && !askedWith.has(call.id) // its step is on screen (its result goes on that line)
      if (shown) ui.step(name, name === 'agent' && args ? helperLine(args) : clip(detail, 80), name === 'agent' ? '' : client.model) // asked together: shown once, with the first; named by the model that made the call (an agent line names the helper's)
      const pre = early.get(call.id)
      // the first changes to the files with no plan yet (this message, or still open from an earlier one):
      // not made — the plan first, then the changes again. Every change in that reply (one made beside a
      // refused one is easily taken for refused too), once a message; not a helper's (its job is its plan)
      const planFirst = !s.isSub && s.workflow && (!s.planAsked || s.planHeldIn === res) && EDITS.has(name) && args && allowed(s, name) && ui.permission !== 'plan' && !s.todoTouched && !(s.chat.todos ?? []).some((t) => t.status !== 'completed')
      if (planFirst) Object.assign(s, { planAsked: true, planHeldIn: res })
      // the only model as orchestrator: small changes itself; past a small change, the rest is a job
      const tooBig = s.orchestrator && s.solo && !s.isSub && EDITS.has(name) && !smallChange(s)
      const refused = tooBig ? prompt('agent/orchestrator-big') : planFirst ? prompt('agent/plan-first', { file: String(args.path ?? args.file ?? 'the file'), brief: !ui.noUser }) : pre ? (pre.refused ?? null) : !together.has(call.id) && args && allowed(s, name) ? guard.before(name, args) : null
      let out = refused ?? (askedWith.has(call.id) ? 'Asked together with the first ask_user call of this reply: its result has this answer too.' : pre ? await pre.running : together.has(call.id) ? await together.get(call.id) : !allowed(s, name) ? `error: the tool ${name} is not allowed here` : args ? await runTool(name, args, s, signal, call.id) : (s.badCalls?.get(call.id) ?? 'error: the tool arguments were not valid JSON'))
      if (s.mended?.has(call.id) && !failed(out)) out += `\n(HeartCode mended this call: ${s.mended.get(call.id).join('; ')}. Call it that way next time.)`
      if (!refused && args) out += guard.after(name, args, out) + unseenName(s, name, args, out)
      if (guard.stuck && s.workflow) stuck ??= guard.stuck
      if (s.stuckSelf && !s.workflow) s.stuckSelf = null
      if (s.stuckSelf) (stuck ??= s.stuckSelf), (s.stuckSelf = null), s.stuckHandovers++ // it said so itself (todo stuck, a third time)
      if (args && !refused) {
        s.seq++
        if (EDITS.has(name) && !failed(out)) {
          s.lastChangeAt = s.seq
          s.workBy = { provider: client.provider, model: client.model } // whose changes a review judges
          s.checksSince = 0
          // the same spot changed again and again (and what it checks still comes out the same): told
          // at the third time that the cause is likely elsewhere
          const at = Number(/\nNow:\n\s*(\d+)\|/.exec(out)?.[1])
          if (args.path && at) {
            const spot = `${args.path}:${Math.round(at / 10)}`
            const n = (s.spots ??= new Map()).set(spot, (s.spots.get(spot) ?? 0) + 1).get(spot)
            if (n === 3 && s.workflow) out += `\n\n${prompt('agent/same-spot', { file: String(args.path), line: at })}`
          }
          // a bug fix edited without anything run that shows the bug: asked once to reproduce it first (it may say why it can't)
          if (args.path && s.workflow && !s.reproNudged && !s.isSub && !isTestFile(String(args.path)) && !DOC_FILE.test(String(args.path)) && looksLikeBugFix(s.task) && !(s.ran ?? []).slice(s.ranAt ?? 0).some((r) => !r.look)) {
            s.reproNudged = true
            out += `\n\n${prompt('agent/reproduce-first')}`
          }
          if (args.path) s.changed.add(String(args.path))
          // workers at the same time in one folder: a file another of them changed while both are at work is said (not refused)
          if (args.path && s.isSub && s.origin && s.root === s.origin.root) {
            const live = (s.origin.liveEdits ??= new Map())
            const other = live.get(String(args.path))
            if (other && other !== s && !other.ended) out += `\n\n${prompt('agent/other-worker-file', { file: String(args.path), who: other.label ?? 'another worker' })}`
            live.set(String(args.path), s)
          }
          if (args.path && s.workflow) startServer(s, String(args.path)) // a UI file: the dev server starts now, in the background, for the look before "done" (uilook.js)
          docsStart(s, args)
        } else if (CHECKS.has(name)) {
          s.lastCheckAt = s.seq // ran something: a check of what changed (the model judges its result)
          // checking on and on with nothing changed (sleeps, screenshots, play-throughs): told once per
          // change that it's proven or not by now — stop, or fix what's broken
          if (++s.checksSince === 5 && s.workflow && (s.changed.size || s.isSub)) out += `\n\n${prompt('agent/enough-checks', { n: s.checksSince, choices: (s.chat?.choices ?? []).join('; ') })}`
        }
      }
      // what was run or checked, for the review and the wrap-up: commands, MCP tools (a browser), helpers, the language server
      const checked = !args || refused ? null : name === 'run_command' ? String(args.command ?? '') : name === 'mcp' ? `${args.server} · ${args.tool}` : name === 'agent' ? `helper: ${args.description ?? clip(String(args.prompt ?? ''), 60)}` : name === 'lsp' ? `language server: ${args.action} ${args.file ?? ''}` : null
      if (checked) s.ran?.push({ command: checked, result: clip(String(out).split('\n').filter((l) => l.trim()).slice(0, 2).join(' · '), 160), look: name === 'run_command' && readOnlyCommand(checked), seq: s.seq, ok: name === 'run_command' && /^exit code 0\b/.test(String(out)) }) // look: it only read (git log, ls, grep): a question being answered, not work
      if (!s.isSub && s.memory && !refused && args) await noteRun(s, name, args, out, signal).catch((e) => log('learn', `run note: ${e.message}`)) // learn from any run that failed then passed
      // a step it said it was stuck on, now done: what got it out is a lesson
      if (!s.isSub && s.memory && s.unstuck?.length) {
        const out = s.unstuck.splice(0)
        s.troubles = s.troubles.filter((t) => !out.some((u) => u.step === t.step)) // learned here: not again at the wrap-up
        s.unstuckLearned = true
        await learnFromFixes(s, out.map((u) => ({ error: `stuck on "${u.step}": ${u.why}`, context: 'general' })), signal, { task: s.task ?? '' }).catch((e) => log('learn', `unstuck: ${e.message}`))
      }
      // the same call again and again in a row (a weak model going round): told at the third, stopped at the fifth
      const sig = `${name} ${call.function.arguments}`
      inRow = sig === lastCall ? inRow + 1 : 1
      lastCall = sig
      if (inRow >= 3 && s.workflow) out += `\n\n${prompt('agent/repeating', { n: inRow, failed: false })}`
      if (inRow >= 5 && s.workflow) stuck = `made the same ${name} call five times in a row`
      const no = refusal(out) // refused, held, declined: said so, not left looking done
      if (no) {
        if (name === 'run_command' && refused) ui.step('run', clip(String(args.command ?? ''), 80)) // a command shows itself where it runs, which this one never reached
        if (name !== 'run_command' || refused) ui.result(no, { refused: true }) // a command's own refusals are shown there too
      } else if (shown) {
        const r = outcomeOf(name, args ?? {}, out)
        if (name === 'agent' && r.ok !== false) r.text = s.ui.permission === 'plan' ? 'planned' : 'done' // its reply is shown above, under its name
        ui.result(r.text, r)
      }
      client.refresh?.() // a setting changed while the tool ran (the window): its result is cut by the new one
      // every sizable result is saved as it comes (a web page already is, in research): later it can
      // become a pointer to its file in the conversation without anything being lost
      if (out.length > SAVE_AT && name !== 'read_file' && !s.chat.outputs?.[call.id]) {
        const file = saveOutput(outputsOf(s), name, out)
        if (file) (s.chat.outputs ??= {})[call.id] = file
      }
      const msg = { role: 'tool', tool_call_id: call.id, content: fitResult(s, name, out, s.chat.outputs?.[call.id]) }
      if (args && !refused && !failed(out)) msg.content += guidesFor(s, name) // the fuller guidance for this kind of work, the first time
      if (args && !refused) msg.content += installFor(s, name, args, out) // the install rules, when an install is near
      if (s.nudge) (msg.content += `\n\n${s.nudge}`), (s.nudge = null) // the orchestrator's watch: quiet too long
      // a long task drifts: the core rules in one line, each time another quarter of the model's window has been used
      if (s.workflow && strat.context > 0) {
        const u = used()
        s.remindedAt = Math.min(s.remindedAt ?? u, u) // after compacting: counted from there
        if (u - s.remindedAt >= strat.context / 4) (s.remindedAt = u), (msg.content += `\n\n${prompt('agent/core-reminder')}`)
      }
      msg.content += docsReady(s) + (await typeLate(s)) + lspLate(s) // what the language server said late about an earlier edit
      if (name === 'read_file' && args && !args.start_line && !args.end_line && !failed(out)) replaceCopy(s, args.path, msg)
      s.messages.push(msg)
      s.onEvent?.({ type: 'tool', id: call.id, name, output: out, model: `${client.provider}/${client.model}` })
    }
    if (s.userSaid.length) s.messages.push({ role: 'user', content: s.userSaid.splice(0).join('\n\n') }) // their own words, as they typed them
    trimOldResults(s)
    trimOldImages(s)
    const ended = newlyEnded(s.root) // background commands that exited meanwhile: the model hears it now
    if (ended.length) {
      for (const j of ended) ui.step('background', `#${j.id} ${clip(j.command, 60)} exited with ${j.code}`, '', { note: true })
      s.messages.push({ role: 'user', content: prompt('agent/background-ended', { jobs: ended.map(jobLine).join('\n') }) })
    }
    if (stuck) {
      // an orchestrator's worker: the orchestrator decides whether it keeps going (told again to change its
      // approach) or stops, and the job runs again on the next model (orchestrator.js askDirector)
      const keep = s.isSub && s.decideStuck ? await s.decideStuck(stuck, progressOf(s)).catch(() => false) : false
      if (keep) s.messages.push({ role: 'user', content: prompt('agent/stuck-note', { why: stuck }) })
      else handOver(stuck, guard.note())
      stuck = null
      inRow = 0
      guard.calm()
    }
    // screenshots from MCP tools: tool results are text only, so images follow as a message
    if (s.pendingImages?.length) {
      s.messages.push({ role: 'user', content: [{ type: 'text', text: prompt('agent/tool-images', { unseen: false, files: s.pendingImages.map((p) => p.file).join(', ') }) }, ...s.pendingImages.map(({ url, file }) => ({ type: 'image_url', image_url: { url }, ...(path.isAbsolute(String(file)) && { file }) }))] }) // file: where it's saved (never sent: client.js fitFor), for the pointer it becomes later (trimOldImages)
      s.pendingImages = []
    }
  }
}

// A look that found nothing: an empty search or listing, a read-only command with no output
export function emptyResult(name, a, out) {
  const o = String(out)
  if (name === 'search') return /^(?:no matches for |nothing was searched)/.test(o)
  if (name === 'list_files') return o === 'no files'
  if (name === 'run_command') return /^exit code -?\d+\n\(no output\)\s*$/.test(o) && readOnlyCommand(String(a?.command ?? ''))
  return false
}
// A file name the model looked for and didn't find, that never came up in the user's messages or any tool's
// result (the model's own words don't count: a helper's job was written by a model too): it may be made up.
// The note says so; nothing is refused.
const FILE_LIKE = /[\w*-][\w.*-]*\.[A-Za-z][A-Za-z0-9]{0,5}\b/g
export function unseenName(s, name, a, out) {
  if (!emptyResult(name, a, out)) return ''
  // only what names a file (a path, a file pattern, a command's arguments), not what's searched for inside files
  const names = [...new Set(['path', 'file', 'filter', 'command'].flatMap((k) => (typeof a?.[k] === 'string' ? (a[k].match(FILE_LIKE) ?? []) : [])))].map((n) => n.replace(/\*/g, '')).filter((n) => n.length > 4 && !n.startsWith('.'))
  if (!names.length) return ''
  const text = (m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))
  // the system prompt (the project's root, its map, the instructions) counts as seen: HeartCode wrote it
  const seen = [...(s.origin?.messages ?? []), ...s.messages].filter((m) => m.role === 'system' || m.role === 'tool' || (m.role === 'user' && !(s.origin && s.messages.indexOf(m) === 1))).map(text).join('\n')
  const made = names.find((n) => !seen.includes(n))
  return made ? `\n\n${prompt('agent/unseen-name', { name: made })}` : ''
}

// One message's calls, so a model going round in circles is caught even when the calls aren't in a
// row or differ only a little: the same search or page again, the same command, read or search
// again with nothing changed since (it gets the earlier result back instead), command after command
// failing. No limit on how much it looks up: new searches and pages always run; only going round
// (ten calls already made) stops it.
// before: what to send back instead of running it (the earlier result), or null; after: a note for its result.
const EDITS = new Set(['edit_file', 'write_file', 'append_file', 'apply_patch'])

// The system prompt has only the core rules; the fuller guidance for a kind of work (agent/guide-*)
// comes after the first tool result of that kind, once per conversation (sentNotes: again after
// compacting or going back, which drop it). Not with --system-prompt (the program's workflow), and
// not after read_file (a file read again replaces its earlier copy, and what came with it).
const GUIDES = { list_files: ['find'], search: ['find'], lsp: ['find'], find_command: ['find'], todo: ['code', 'parts'], edit_file: ['code', 'check'], write_file: ['code', 'check'], append_file: ['code', 'check'], apply_patch: ['code', 'check'], run_command: ['check'], web_search: ['research'], web_fetch: ['research'] }
// The guide for the kind of work (guides.js: a web app, a game, a scraper…) comes the same way, with the
// first plan or change of a message whose words or project show that kind: not for a question
// answered by looking. Once per conversation each, and not when the model already read it (guide tool).
// Docs for the exact installed version of a package the code just used for the first time in this project
// (docs.js), looked up in the background: the notes come with a later tool result, whenever they're ready.
function docsStart(s, args) {
  if (!s.workflow || !args?.path || !/\.(m?[jt]sx?|cjs|cts|vue|svelte|py|go|rs)$/.test(String(args.path))) return
  const text = (() => {
    try {
      return fs.readFileSync(path.resolve(s.root, String(args.path)), 'utf8')
    } catch {
      return ''
    }
  })()
  const d = (s.docs ??= { seen: new Set(), jobs: [] })
  for (const pkg of importsOf(String(args.path), text)) {
    const key = `${pkg.eco}:${pkg.name}`
    if (d.seen.has(key)) continue
    d.seen.add(key)
    const job = { note: '' }
    d.jobs.push(job)
    lookUp(s.root, pkg, { cutoff: cutoffOf(s) })
      .then((r) => {
        if (r) job.note = prompt('agent/docs-ready', { package: r.name, version: r.version, file: r.file, changes: clip(r.changes ?? '', 1200), examples: r.examples ?? '' })
      })
      .catch((e) => log('docs', `${pkg.name}: ${e.message}`))
      .finally(() => (job.done = true))
  }
}
// The notes that are ready (the ones still looking come with a later result)
function docsReady(s) {
  const jobs = s.docs?.jobs
  if (!jobs?.length) return ''
  const done = jobs.filter((j) => j.done)
  s.docs.jobs = jobs.filter((j) => !j.done)
  return done.map((j) => (j.note ? `\n\n${j.note}` : '')).join('')
}
const STARTS_WORK = new Set(['todo', 'edit_file', 'write_file', 'append_file', 'apply_patch'])
function guidesFor(s, name) {
  if (!s.workflow) return ''
  const sent = (s.chat.sentNotes ??= [])
  const due = (GUIDES[name] ?? []).filter((k) => !sent.includes(`guide:${k}`) && (k !== 'parts' || (!s.isSub && s.subagent && s.team?.().length))) // parts: only with other models to give them to
  sent.push(...due.map((k) => `guide:${k}`))
  const kinds = STARTS_WORK.has(name) ? (s.domainGuides ?? []).filter((g) => !sent.includes(`domain:${g}`)) : []
  sent.push(...kinds.map((g) => `domain:${g}`))
  return [...due.map((k) => prompt(`agent/guide-${k}`, guideVars(s))), ...kinds.map((g) => guideText(s, g))].map((t) => `\n\n${t}`).join('')
}
// Tools that run or look at what was made (a command, a test, a browser, a helper): a check after a change.
const CHECKS = new Set(['run_command', 'mcp', 'agent', 'lsp'])
// Files only read by people (a change there needs no run to check it).
const DOC_FILE = /\.(md|mdx|txt|rst|adoc)$/i

// Tools that only look (nothing changes): several in one reply run at the same time.
const LOOKUPS = new Set(['web_search', 'web_fetch', 'read_file', 'search', 'list_files', 'find_command', 'lsp', 'changes'])
// The error a failed command printed: its message ("shown": paths and line numbers left out, to search for) and
// the same without numbers or case ("key": the same error however the lines moved). Python's last line is
// its exception; elsewhere the first line that says error, failed, cannot…
export function errorOf(out) {
  const lines = String(out).replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean)
  const line = /^Traceback/m.test(out) ? lines.at(-1) : lines.find((l, i) => i && /error|exception|fail|\bERR_|\b(cannot|can't|unable|not found|no such|denied|undefined|panic|fatal)\b/i.test(l))
  if (!line) return null
  const shown = line.replace(/(?:[A-Za-z]:)?[\\/]?[\w.@~-]+(?:[\\/][\w.@~-]+)+/g, '').replace(/:\d+(?::\d+)?/g, '').replace(/\(\)/g, '').replace(/\s+/g, ' ').replace(/^[\s:,-]+/, '').trim().slice(0, 200)
  const key = shown.toLowerCase().replace(/\d+/g, '#')
  return key.length > 5 ? { shown, key } : null
}
export function newGuard(quiet = false) { // quiet: no stuck notes or handover (no workflow); a repeated call still gets the earlier result
  const seen = new Map() // what a call is → { out, at }
  let epoch = 0 // goes up with each change (an edit, a command that can change things)
  let failing = 0
  let repeats = 0
  const errors = new Proxy({}, { get: (o, k) => o[k] ?? 0 }) // each error (errorOf) → how many times it came
  const g = { stuck: null, asked: false, said: '', tried: [] } // asked: the nudge was sent (the next signal hands over); said: the model's own "tried / know" note
  let idle = 0 // calls in a row that found nothing new: an answer already had, or a failure
  let flips = 0 // edits that put back text an earlier edit of that file took out
  const edited = {} // path → the texts its edits replaced
  g.calm = () => { // after a handover or a warning: counted again from nothing
    g.stuck = null
    g.asked = false
    g.said = ''
    g.tried = []
    repeats = 0
    failing = 0
    idle = 0
    flips = 0
    for (const k in errors) delete errors[k]
    for (const k in edited) delete edited[k]
  }
  // Stuck (the same error 3 times, the same lines edited back and forth, many calls finding nothing new):
  // first a note to write (what was tried, what is known) and a different approach; the next signal after it: the next model takes over
  const signal = (why) => {
    g.tried.push(why)
    if (g.asked) return void (g.stuck ??= why)
    g.asked = true
    idle = flips = 0
    for (const k in errors) delete errors[k]
    return `\n\n${prompt('agent/stuck-note', { why })}`
  }
  g.note = () => g.said.trim() || `tried: ${g.tried.join('; ')}`
  const words = (q) => [...new Set(String(q ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].sort().join(' ')
  const keyOf = (name, a) => {
    if (name === 'web_search') return `search: ${words(a.query)}${a.fresh ? ' (fresh)' : ''}`
    if (name === 'web_fetch') return `page: ${String(a.url ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '')} @${a.start ?? 0} ${words(a.look_for)}`
    if (['run_command', 'read_file', 'search', 'list_files', 'find_command', 'lsp', 'changes'].includes(name)) return `${name} ${JSON.stringify(a)} @${epoch}`
    return null
  }
  g.before = (name, a) => {
    const k = keyOf(name, a)
    const was = k && seen.get(k)
    // a command may be waited on (a server starting): the same one again after a while runs
    if (!was || (name === 'run_command' && Date.now() - was.at > 20_000)) return null
    repeats++
    if (repeats >= 10) g.stuck = 'kept making calls it had already made (10 repeats)' // going round, not finding anything new
    const note = ++idle >= 8 ? signal('made 8 calls in a row that found nothing new') ?? '' : ''
    return prompt('agent/already-done', { result: was.out, circling: repeats >= 3 && !quiet }) + (quiet ? '' : note)
  }
  let sameTool = null // the tool (an MCP server's own tool by name) whose calls failed in a row
  let sameFails = 0
  g.after = (name, a, out) => {
    let note = ''
    const bad = failed(out)
    // found nothing new: a failure, one of HeartCode's refusals (plan mode, a block: fought again and again is
    // going round), or a look that came back empty
    idle = bad || refusal(out) || emptyResult(name, a, out) ? idle + 1 : 0
    if (idle >= 8) note += signal('made 8 calls in a row that found nothing new') ?? ''
    if (EDITS.has(name) && !bad) { // an edit that puts back what an earlier one took out: going back and forth
      const file = String(a.path ?? a.file_path ?? a.file ?? '')
      const [from, to] = [a.search ?? a.old_string ?? a.old_str, a.replace ?? a.new_string ?? a.new_str].map((x) => String(x ?? '').trim())
      const was = (edited[file] ??= [])
      if (to && was.includes(to) && ++flips >= 3) note += signal(`edited ${file} back and forth ${flips} times`) ?? ''
      if (from) was.push(from)
    }
    // any other tool (a browser's wait, click…) failing again and again: told at the third to stop and think
    const tool = name === 'mcp' ? `${a.server} · ${a.tool}` : name
    if (name !== 'run_command') {
      sameFails = failed(out) ? (tool === sameTool ? sameFails + 1 : 1) : 0
      sameTool = tool
      if (sameFails === 3) note += `\n\n${prompt('agent/same-tool-failing', { tool })}`
    }
    if (name === 'run_command') {
      const code = Number(/^exit code (-?\d+)/.exec(out)?.[1] ?? 0)
      failing = code ? failing + 1 : 0
      const err = code && errorOf(out)
      if (err && ++errors[err.key] === 2) note += `\n\n${prompt('agent/same-error', { error: err.shown })}` // the same error again: search its exact message first
      else if (err && errors[err.key] === 3) note += signal(`got the same error 3 times: ${err.shown}`) ?? ''
      if (failing >= 4) note += `\n\n${prompt('agent/repeating', { n: failing, failed: true })}`
      if (failing >= 8) g.stuck = 'had eight commands in a row fail'
      if (!readOnlyCommand(String(a.command ?? ''))) epoch++ // it may have changed things: what came before can be done again
    }
    if (EDITS.has(name) && !failed(out)) epoch++
    const k = keyOf(name, a) // after the command's own change: the same again right away is the same
    if (k) seen.set(k, { out: clip(String(out), 6000), at: Date.now() })
    return quiet ? '' : note
  }
  return g
}

// A command's tool: its first word (npm, python3, go, cargo, make, curl…), paths and flags dropped,
// so the same kind of command failing then passing is recognised across runs.
const runTool_ = (cmd) => (String(cmd).trim().match(/^[\w./-]+/)?.[0] ?? '').split('/').pop()

// After a command: a failure (non-zero exit, or a tool error) is remembered by its tool; a later
// clean run of the same tool, once files were edited, means it was fixed — learn from it. This is
// how HeartCode learns from anything it runs, in any language, not only web pages.
async function noteRun(s, name, args, out, signal) {
  if (name === 'edit_file' || name === 'write_file' || name === 'apply_patch') {
    if (!failed(out) && !/error:/i.test(out.slice(0, 40))) s.edits++
    return
  }
  if (name !== 'run_command') return
  const tool = runTool_(args.command)
  if (!tool) return
  const code = Number(/^exit code (-?\d+)/.exec(out)?.[1] ?? (failed(out) ? 1 : 0))
  const bad = code !== 0 // what it printed ("0 failed", "undefined") says nothing; its exit code does
  if (bad) {
    const line = out.split('\n').find((l) => /\b(error|traceback|exception|failed|cannot|not found)\b/i.test(l)) ?? out.split('\n').find((l) => l.trim()) ?? ''
    s.runFails.set(tool, { error: `${args.command.split(/\s+/)[0]}: ${line.trim().slice(0, 160)}`, atEdits: s.edits, cmd: args.command })
    return
  }
  // a clean run: did this tool fail earlier, and have files been edited since? then it's a real fix
  const prev = s.runFails.get(tool)
  if (prev && s.edits > prev.atEdits) {
    s.runFails.delete(tool)
    s.fixes = (s.fixes ?? 0) + 1 // fixed and run clean again: counts toward "took real figuring out" (howto.js)
    await learnFromFixes(s, [{ error: prev.error, context: `${prev.cmd} ${prev.error}` }], signal)
  }
}

// Turn each fixed mistake into one reusable rule and save it (global memory, tagged by the tool it came from). The
// model writes the rule from the error; a near-duplicate lesson is skipped. Recall is automatic
// (memory.relevant attaches matching notes to a later message).
// unsolved: it blocked a task that wasn't done (the rule: what to know or try first); task: what was asked (found by it later).
export async function learnFromFixes(s, fixed, signal, { unsolved = false, task = '' } = {}) {
  for (const { error, context } of fixed.slice(0, 5)) {
    const tags = [runTool_(context ?? error) || 'general'] // the tool it came from (npm, python3, cargo…)
    const near = s.memory.search(`tag:lesson ${tags.join(' ')}`).find((n) => n.body.toLowerCase().includes(error.replace(/^[^:]*:\s*/, '').toLowerCase().slice(0, 30)))
    if (near) continue // already learned
    let rule = ''
    let scope = 'global'
    try {
      const reply = await choreAsk(s, 'lesson', { messages: [{ role: 'user', content: prompt('agent/lesson', { error, unsolved, task: clip(task, 300) }) }] }, signal) // the cheap model, on a client of its own
      if (/^\W*none\b/i.test(reply.content.trim())) continue // not a lesson worth keeping
      const said = reply.content.trim().split('\n').filter((l) => l.trim()) // (this line went missing in 0.1.72: no lesson was ever saved)
      rule = (said.find((l) => !/^\s*\W*scope\s*:/i.test(l)) ?? '').replace(/^\s*(?:\d+[.)]|[-*])\s*/, '').replace(/^["'\s-]+|["']+$/g, '').slice(0, 200)
      if (/scope\s*:\W*project/i.test(said.join('\n'))) scope = 'project'
    } catch (e) {
      if (e.name === 'AbortError') throw e
    }
    if (!rule || rule.length < 10) continue // the model couldn't phrase it: an error's own wording isn't a rule
    const name = s.memory.write({ description: rule, type: 'reference', tags: ['lesson', ...tags], content: `${rule}\n\nLearned on ${new Date().toISOString().slice(0, 10)} ${unsolved ? 'after this blocked a task that was not done' : 'after this was caught and fixed'}${task ? ` (the task: ${clip(task, 200)})` : ' while building'}: ${error}`, scope })
    s.ui.step('learned', `${rule.slice(0, 90)}${scope === 'project' ? ' (this project)' : ''}`, '', { note: true })
    log('learn', `saved lesson [[${name}]] (${scope}, #${tags.join(' #')}): ${rule}`)
  }
}

// The model says it's done: is it? Not while its todo list (from this message) has open items, or
// while a Stop hook says otherwise. Returns what to tell it, or null. Each is asked a few times at
// most (the caller counts), so a model that can't finish still ends.
// The model said it would do something but stopped without doing it ("let me rewrite…", "I'll fix…"):
// a next action named, then no tool call. Not matched by explanations ("let me explain", "you can run").
const PROMISED_RE =
  /\b(?:let me(?! know)|let['’]?s|let us|i['’]?ll|i will|i['’]?m going to|i am going to|i need to|i['’]?m about to|next,? i['’]?ll|now,? i['’]?ll)\b[^.!?\n]{0,70}\b(?:do|make|create|add|fix|write|update|change|implement|build|run|rewrite|replace|edit|install|set ?up|finish|continue|proceed|start|redo|retry|try|hand|pass|send|give|use|open|navigate|click|solve)\b/i
// …in a sentence of its own: not an offer ("Let me know if you want me to add tests", "Would you like me to…")
const OFFER = /\b(?:if you(?:['’]d)? (?:want|like|need|prefer)|would you like|want me to|like me to|let me know|shall i|should i|do you want)\b/i
const PROMISED_MORE = { test: (text) => String(text).split(/(?<=[.!?])\s+|\n+/).some((x) => PROMISED_RE.test(x) && !OFFER.test(x)) }

// The start of a final answer saying it didn't manage: "I couldn't…", "unable to…", "still showing…".
const FAILED_WORDS = /\b(?:could ?n['’]?t|could not|was(?: not|n['’]?t) able to|(?:am|was|i['’]m) unable to|failed to|did(?: not|n['’]?t) (?:manage|succeed|work|load|pass)|not (?:yet )?(?:complete[d]?|finished|solved|possible|loaded)|still (?:in progress|pending|blocked|loading|stuck|showing|failing|not)|has not (?:yet )?(?:complet|finish|load|pass))/gi
// An answer that says it didn't manage: those words, not in a condition or a "what if" ("without which
// the test could not pass", "otherwise it would fail", "if it couldn't connect")
const CONDITIONAL = /\b(?:without (?:which|it|this|that)|otherwise|or else|would(?:n['’]?t)?|if|unless|so (?:that )?it)\b(?:[^.;!?\n]|\.(?!\s))*$/i // within the same sentence (a dot in a file name isn't its end)
// …and not one it got past in the same sentence ("I couldn't find existing tests, so I added some")
const GOT_PAST = /^[^.;!?\n]*\b(?:so|instead|but|then)\b[^.;!?\n]*\b(?:i|we)\b/i
const SAYS_FAILED = { test: (text) => [...String(text).matchAll(FAILED_WORDS)].some((m) => !CONDITIONAL.test(text.slice(Math.max(0, m.index - 40), m.index)) && !GOT_PAST.test(text.slice(m.index + m[0].length))) }

// "I can't browse the web", "I'm unable to run commands", "I don't have access to…": a model
// saying it lacks an ability (it has tools for it).
// An answer that says it can't do the thing (several phrasings and languages): a tool is missing, and it may be one to install
const SAYS_CANT = /\b(?:i|we)\s*(?:['’]m|am|are)?\s*(?:(?:can(?:['’]?t| ?not)|(?:am|are|is)?\s*(?:unable|not able)\s*to|do(?:n['’]?t| not) have (?:a |an |any |the )?(?:way|tools?|ability|capabilit\w*|means))|have no (?:way|tools?|means|ability))|\bno puedo\b|\bno tengo (?:forma|manera|herramienta)|\bje ne peux pas\b|\bich kann (?:das )?nicht\b|\bnão (?:consigo|posso)\b|\bnon posso\b|не могу|无法|不能|できません|할 수 없|لا أستطيع|नहीं (?:कर )?सकता/i
export const saysCant = (text) => SAYS_CANT.test(String(text ?? '')) && !NOT_THERE.test(String(text ?? ''))
// …and not because the thing itself isn't there (a file, an image): that's an answer, not a missing tool
const THING = '(?:file|folder|directory|image|picture|screenshot|video|page|attachment|[\\w-]+\\.[a-z][a-z0-9]{0,5})'
const NOT_THERE = new RegExp(`\\b(?:no such (?:file|folder|directory)|(?:it|they) (?:does|do)(?:n['’]?t| not) exist|(?:the |that |this )?${THING}s? (?:does(?:n['’]?t| not) exist|is(?:n['’]?t| not) there|was(?:n['’]?t| not) (?:found|attached|given)|not found)|could(?:n['’]?t| not) find (?:(?:the|a|an|any|that) )?${THING}|no ${THING}s? (?:was |were )?(?:attached|given|here|found|in))`, 'i')
const CANT = /\b(?:i\s*(?:['’]m|am)\s*(?:unable|not able)\s*to|i\s*(?:can(?:['’]?t| ?not)|do(?:n['’]?t| not))\s*(?:directly\s*)?(?:have\s*(?:the\s*)?(?:ability|capabilit\w*|tools?)\b|have\s*(?:direct\s*)?access\s*to\s*(?:the\s*|a\s*)?(?:web|internet|browsers?|terminals?|shell|tools)|browse(?: the web)?|access (?:the (?:web|internet)|files|your)|visit|interact|click|navigate|run (?:commands|code|scripts|programs)|execute|control))|\bas an ai\b/i // an ability, not what it looked at ("I can't see any errors")

// Is the task really done, or did the model stop early? Open todo items, or (after it did real work)
// a reply that only promises more, get one nudge to keep going. Then any Stop hook. null = truly done.
// A reply that is mostly questions for the user, written as text: only ask_user opens the dialog to
// answer them in (weaker models type them out and stop). At least two questions, and most of what it says.
export function askedInText(reply) {
  const sentences = String(reply).replace(/```[\s\S]*?```/g, '').split(/(?<=[.?!])\s+|\n+/).map((x) => x.trim()).filter((x) => /\w/.test(x))
  const questions = sentences.filter((x) => /\?["')\]]*$/.test(x)).length
  return questions >= 2 && questions / sentences.length >= 0.4
}

// A model that showed it can't do this task (went round in circles, stuck, its work still broken):
// the task goes to the best of your models by the rankings (scoreOf) that can use tools and hasn't
// been given up on this message, not just the next in your list: the next is often a smaller one.
// Your list's order still decides who starts, and who answers when one is only unavailable.
// False when none is ranked (then the list's next, moveOn).
function strongest(s, client, why) {
  const now = family(client.model)
  const best = (s.team?.() ?? [])
    .filter((t) => t.tools !== false && !s.gaveUp.has(`${t.provider}/${t.model}`) && family(t.model) !== now)
    .map((t) => ({ t, score: scoreOf(t.model) }))
    .sort(byRecord) // the rankings, moved by each model's track record (record.js)
    .filter((x) => x.score < Infinity)[0]
  const target = best && client.rotation?.list.find((x) => x.provider === best.t.provider && x.model === best.t.model)
  return Boolean(target && client.switchTo(target, `${why}; the best-ranked of your models not tried yet`))
}

// A screenshot of the running app judged against the request, by a model that can see: your other models that can, the
// cheapest and fastest first, then this one. Its reply, or null when none could.
async function judgeLook(s, file, errors, signal) {
  const cost = (t) => (t.price && (t.price.input != null || t.price.output != null) ? (t.price.input ?? 0) + (t.price.output ?? 0) : 1e3)
  const others = (s.team?.() ?? []).filter((t) => t.images).sort((a, b) => cost(a) - cost(b) || (a.ms ?? 1e9) - (b.ms ?? 1e9))
  const content = [{ type: 'text', text: prompt('agent/ui-judge', { request: clip(String(s.task ?? ''), 3000), errors }) }, { type: 'image_url', image_url: { url: imageUrl(file) } }]
  for (const t of [...others, ...(s.strat.vision ? [{ provider: s.client.provider, model: s.client.model, self: true }] : [])]) {
    s.ui.spinner(`${t.model} is looking at the app`)
    try {
      const said = await askReviewer(s, t, content, signal)
      if (said) {
        s.ui.step('look', `${t.model}: ${/^\W*yes\b/i.test(said) ? 'the screen matches' : clip(said.replace(/^\W*no\b[\s.:—-]*/i, '').split('\n').find((l) => l.trim()) ?? 'problems', 90)}`, '', { note: true, ok: /^\W*yes\b/i.test(said) })
        return said
      }
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) throw e
      log('ui', `${t.model} couldn't look: ${e.message}`)
    }
  }
  return null
}

// The project's checks after a change: the fastest first (by how long each took here before), each until one fails;
// one the model itself ran and passed since the change isn't run again. A failure: only what's new since before the
// change goes back (the same check on the project as it was, in a copy); one that failed before too is said, not sent back.
// Headless (nobody to press Esc) a check gets the time a command does, else as long as it takes.
async function runChecks(s, checks, signal) {
  const file = path.join(s.root, '.heartcode', 'check-times.json')
  const times = readJson(file, {})
  const order = [...checks].sort((a, b) => (times[a] ?? Infinity) - (times[b] ?? Infinity))
  const timeout = s.ui.noUser ? 120_000 : 2 ** 31 - 1
  for (const command of order) {
    if ((s.ran ?? []).some((r) => r.ok && r.seq > s.lastChangeAt && r.command.includes(command))) continue // the model ran it, and it passed
    s.ui.spinner(`running ${command} to check the change`)
    const t0 = Date.now()
    const r = await oneAtATime(s.root, () => runCommand(s.root, command, { signal, timeout })).finally(() => s.ui.stopSpin()) // workers at the same time: their checks in turn (one test run doesn't trip over another)
    if (signal?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' })
    if (r.code === 'timeout') {
      s.ui.step('check', `${command}: skipped, it didn't finish in ${timeout / 1000}s`, '', { note: true, ok: false })
      continue
    }
    times[command] = Date.now() - t0
    writeJson(file, times)
    log('task', `ran ${command} after the change: exit ${r.code} (${times[command]} ms)`)
    if (r.code === 0) {
      s.ran?.push({ command: `HeartCode ran ${command}`, result: 'passed' })
      s.ui.step('check', `${command}: passed`, '', { note: true, ok: true })
      continue
    }
    const before = await checkBefore(s, command, signal, timeout)
    const fresh = newLines(r.output, before?.output)
    if (before && before.code !== 0 && !fresh.length) {
      s.ran?.push({ command: `HeartCode ran ${command}`, result: 'failing before this change too' })
      s.ui.step('check', `${command}: failing before this change too`, '', { note: true, ok: false })
      continue
    }
    s.ran?.push({ command: `HeartCode ran ${command}`, result: `failed (exit ${r.code})` }) // the review sees it
    s.ui.step('check', `${command}: failed`, '', { note: true, ok: false })
    return prompt('agent/checks-failed', { command, output: clip((before && before.code !== 0 ? fresh.join('\n') : String(r.output ?? '')).slice(-6000), 6000), before: Boolean(before && before.code !== 0) })
  }
  s.lastCheckAt = s.lastChangeAt
  return null
}
// HeartCode's own check runs in one folder, one after another (parallel workers' checks would fight over the same files)
const checkLocks = new Map()
function oneAtATime(root, fn) {
  const run = (checkLocks.get(root) ?? Promise.resolve()).then(fn, fn)
  checkLocks.set(root, run.catch(() => {}))
  return run
}
// The check on the project as it was before this message's changes (a copy, the changed files put back); null when it can't be made
async function checkBefore(s, command, signal, timeout) {
  const files = Object.entries(s.chat.turns.at(-1)?.files ?? {}).filter(([rel]) => !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..'))
  if (!files.length) return null
  let dir
  try {
    dir = await copyProject(s.root, signal) // copied in a worker
    for (const [rel, before] of files) {
      const p = path.join(dir, rel)
      if (before === null) fs.rmSync(p, { force: true })
      else fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, before)
    }
    s.ui.spinner(`running ${command} on the project as it was, to see what's new`)
    return await runCommand(dir, command, { signal, timeout }).finally(() => s.ui.stopSpin())
  } catch (e) {
    log('task', `the check before the change: ${e.message}`)
    if (e.name === 'AbortError' || signal?.aborted) throw e
    return null
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
}
// The lines of a check's output that weren't in its output before (numbers, times and temp paths aside)
function newLines(after, before) {
  const norm = (l) => l.replace(/\/(?:private\/)?(?:tmp|var\/folders)\/\S*/g, '<tmp>').replace(/\d+(?:\.\d+)?\s*(?:ms|s)?\b/g, '#').trim()
  const was = new Set(String(before ?? '').split('\n').map(norm))
  return String(after ?? '').split('\n').filter((l) => l.trim() && !was.has(norm(l)))
}

export async function notDone(s, signal, again, reply = '') {
  // questions typed out instead of asked: once a message, asked again with the tool (someone's there to answer)
  if (!s.isSub && !s.ui.noUser && !s.askedUser && !s.askNudged && askedInText(reply)) {
    s.askNudged = true
    log('task', 'asked its questions as text; told to use ask_user')
    return prompt('agent/not-done', { asked: true })
  }
  const open = s.todoTouched && s.ui.permission !== 'plan' ? (s.chat.todos ?? []).filter((t) => t.status !== 'completed') : [] // plan mode: they wait for the approval
  if (open.length) {
    log('task', `stopped with ${open.length} open todo item(s); reminding`)
    return prompt('agent/not-done', { todos: open.map((t) => `- ${t.content}`).join('\n') })
  }
  // changed files and hasn't run anything since: not proven to work
  const changed = [...(s.changed ?? [])]
  // changed code: HeartCode runs the project's check (its tests first) itself, once per batch of changes;
  // the model hears of it only when it fails
  const checks = s.isSub && s.role !== 'worker' ? [] : (s.checkList ??= checkCommands(s.root)) // an orchestrator's worker too: its job is checked before it's called done
  if (checks.length && changed.length && !changed.every((f) => DOC_FILE.test(f)) && s.ui.permission !== 'plan' && s.lastChangeAt > (s.checkedAt ?? -1) && mayRunOwn(s.ui)) {
    s.checkedAt = s.lastChangeAt
    const failing = await runChecks(s, checks, signal)
    if (failing) return failing
  }
  if (changed.length && s.lastCheckAt < s.lastChangeAt && !s.checkNudged && !changed.every((f) => DOC_FILE.test(f)) && s.ui.permission !== 'plan') {
    s.checkNudged = true // once a message: a change it can't run here isn't sent back again and again
    log('task', `finished with changes not checked since (${changed.join(', ')}); asking for a check`)
    return prompt('agent/not-done', { unchecked: changed.join(', ') })
  }
  // type errors the checker found after the edit that answered late (checks.js): said before it's called done
  const late = (await typeLate(s, true)).trim()
  if (late) {
    log('task', 'type errors from the checker came late; told before done')
    return late
  }
  // says it can't do it, and never looked up how: sent back once (the install rule, agent/install)
  if (!s.isSub && !s.cantTold && !s.webUsed && s.ui.permission !== 'plan' && saysCant(reply)) {
    s.cantTold = true
    log('task', `the answer says it can't, with no web search or fetch this message; asking once`)
    return prompt('agent/not-done', { cant: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux' })
  }
  // says it made files that aren't there
  const missing = s.missingTold ? [] : await missingFiles(s.root, reply) // once a message: an answer that says "I could not create it" names the file again
  if (missing.length) {
    s.missingTold = true
    log('task', `the answer names files that don't exist: ${missing.join(', ')}`)
    return prompt('agent/not-done', { missing: missing.join(', ') })
  }
  // a file it changed is much smaller than an earlier version: what earlier messages made may be lost.
  // Told once a message, before the browser check; the review sees it too
  if (!s.isSub && !s.shrunkTold && changed.length) {
    const note = shrunkNote(s, changed)
    if (note) {
      s.shrunkTold = true
      log('task', `files much smaller than before: ${note}`)
      return prompt('agent/not-done', { shrunk: note })
    }
  }
  // the checks below are sized to the change: a small one gets only the review
  const small = smallChange(s)
  // what the diff leaves behind (debug prints, commented-out code, TODOs, unused imports, files the request never named):
  // told once a message, and only when something was found
  if (!small && !s.isSub && !s.cleanedUp && changed.length && s.ui.permission !== 'plan') {
    s.cleanedUp = true
    const found = cleanupFindings(s.root, s.chat.turns.at(-1)?.files, s.task, changed)
    if (found.length) {
      log('task', `the diff leaves behind: ${found.join('; ')}`)
      return prompt('agent/not-done', { cleanup: found.map((f) => `- ${f}`).join('\n') })
    }
  }
  // a big plan (4 or more steps) with acceptance criteria: each one checked against the changes before "done", once a message
  const plan = (s.chat.todos ?? []).filter((t) => t.criteria)
  if (!small && !s.isSub && !s.criteriaAsked && s.todoTouched && (s.chat.todos ?? []).length >= 4 && plan.length && changed.length && s.ui.permission !== 'plan') {
    s.criteriaAsked = true
    log('task', `a plan of ${s.chat.todos.length} steps with criteria; asking for each one checked`)
    return prompt('agent/not-done', { criteria: plan.map((t) => `- ${t.content}: ${t.criteria}`).join('\n'), criteria_n: String(s.chat.todos.length) })
  }
  // new code, or a bug fixed, in a project that has tests, and no test file touched: asked once (it may say why none is needed)
  if (!small && !s.isSub && !s.testNudged && changed.length && s.ui.permission !== 'plan' && !changed.some(isTestFile)) {
    const code = changed.filter((f) => !DOC_FILE.test(f))
    const wrote = [...(s.newFns ?? [])]
    if (code.length && (wrote.length || looksLikeBugFix(s.task)) && (await hasTests(s.root))) {
      s.testNudged = true
      log('task', `changed code without touching a test (${wrote.length ? `new: ${wrote.join(', ')}` : 'a bug fix'}); asking once`)
      return prompt('agent/not-done', { tests: wrote.length ? `you added ${wrote.slice(0, 4).join('; ')}` : `this looks like a bug fix (${code.slice(0, 4).join(', ')})` })
    }
  }
  // a feature built (a new code file) with no test of its real flow made: one end-to-end smoke test, kept in the project, asked once
  if (!small && !s.isSub && !s.smokeAsked && !s.testNudged && changed.length && s.ui.permission !== 'plan' && !changed.some(isTestFile) && !looksLikeBugFix(s.task)) {
    const made = Object.entries(s.chat.turns.at(-1)?.files ?? {}).filter(([f, before]) => before === null && !isTestFile(f) && !DOC_FILE.test(f) && !/\.(json|ya?ml|toml|lock|env|gitignore)$/i.test(f)).map(([f]) => f)
    if (made.length && (s.newFns?.size >= 1 || made.length >= 2)) {
      s.smokeAsked = true
      log('task', `built a feature (${made.join(', ')}) and no smoke test; asking once`)
      return prompt('agent/not-done', { smoke: made.slice(0, 4).join(', ') })
    }
  }
  // a UI change in a project with a dev server (started at the edit): the page is opened, its console read, its screenshot
  // compared with the request by a model that can see; only problems come back, once a message (uilook.js)
  if (!small && !s.isSub && !s.uiLooked && s.uiServer && s.ui.permission !== 'plan' && changed.some((f) => UI_FILE.test(f))) {
    s.uiLooked = true
    const problems = await look(s, s.task, signal, (file, errors) => judgeLook(s, file, errors, signal))
    stopServer(s)
    if (problems) return problems
  }
  // web pages it changed (or that use what it changed): HeartCode opens them in a browser itself, once
  // per batch of changes. Broken (errors, nothing shown, a canvas drawing nothing) isn't done, whatever
  // the model's own checks said; how it looks (contrast…) is left to the model and the review.
  const pages = small || s.ui.permission === 'plan' || s.lastChangeAt <= (s.provedAt ?? -1) ? [] : pagesOf(s.root, changed)
  if (pages.length) {
    s.provedAt = s.lastChangeAt
    for (const page of pages) {
      s.ui.spinner(`opening ${page} in a browser to check it`)
      const r = await pageCheck(s.root, page, signal, path.join(s.root, '.heartcode', 'page-shots'), () => {}).catch((e) => (signal?.aborted ? Promise.reject(e) : null))
      s.ui.stopSpin()
      if (!r) continue
      s.ran?.push({ command: `HeartCode opened ${page} in a browser`, result: clip(r.report.split('\n')[0], 300) }) // the review sees it
      s.ui.step('check', `${page} in a browser: ${r.broken ? 'broken' : 'works'}`, '', { note: true, ok: !r.broken })
      if (!r.broken) {
        s.proofShots = (r.shots ?? []).filter((f) => /desktop/.test(f)) // the review looks at it (reviewers that can see)
        continue
      }
      s.proofFails = (s.proofFails ?? 0) + 1
      log('task', `HeartCode's page check failed (${s.proofFails}): ${r.report}`)
      return prompt('agent/not-done', { broken: r.report, page, shots: (r.shots ?? []).map((f) => path.relative(s.root, f)).join(', '), command: `"${process.execPath}" "${BIN}" page ${page}` })
    }
    s.proofFails = 0
  }
  if (s.acted && reply && PROMISED_MORE.test(reply)) {
    log('task', 'reply names a next step but no tool call followed; nudging to finish')
    return prompt('agent/not-done', { early: true })
  }
  if (s.isSub) return null // a helper: the Stop hooks are the main conversation's
  const hook = await runHooks(s, 'Stop', { stop_hook_active: again }, signal)
  return hook.block ? prompt('agent/hook', { reason: hook.block, stop: true }) : null
}

// HeartCode itself, for the check commands it gives the model
const BIN = fileURLToPath(new URL('../bin/heartcode.js', import.meta.url))

// Files the final answer says were made, that aren't in the project: a path in backticks, or one
// with a folder, with a source/config/doc extension, while the answer says it created or wrote
// something. A name that's anywhere in the project (by its file name) counts as there.
const FILE_EXT = 'html?|css|scss|m?js|cjs|tsx?|jsx|json|md|py|go|rs|java|kts?|swift|rb|php|c|h|cpp|cs|sh|ya?ml|toml|xml|gradle|vue|svelte|sql|txt|env'
export async function missingFiles(root, reply) {
  const text = String(reply ?? '')
  if (!/\b(created?|wrote|written|added|saved|generated|made|new file)\b/i.test(text)) return []
  const named = new Set()
  for (const m of text.matchAll(new RegExp(`\`([^\`\\s]+\\.(?:${FILE_EXT}))\``, 'gi'))) named.add(m[1])
  for (const m of text.matchAll(new RegExp(`(?:^|[\\s(])((?:[\\w.-]+/)+[\\w.-]+\\.(?:${FILE_EXT}))(?=[\\s),.:;]|$)`, 'gim'))) named.add(m[1])
  const out = []
  let names = null
  for (const f of named) {
    if (/^(https?:|\/\/|~|\$)/.test(f) || path.isAbsolute(f)) continue
    if (fs.existsSync(path.join(root, f))) continue
    names ??= new Set((await listFilesAsync(root)).map((x) => path.basename(x))) // in a worker
    if (names.has(path.basename(f))) continue
    out.push(f)
  }
  return out
}

// Every folder in the project (relative paths), the ignored ones (.git, node_modules…) and
// HeartCode's own left out: to tell the folders a task made.
// Every folder in the project, walked in a worker (files.js); null when it can't be
export const foldersAsync = (root, signal) => work('folders', { root }, { signal }).then((l) => new Set(l), (e) => (e.name === 'AbortError' ? Promise.reject(e) : null))
// made since `at` (a folder the walk at the start may have seen already, made a moment after it began)
const bornSince = (abs, at) => {
  try {
    const st = fs.statSync(abs)
    return (st.birthtimeMs || st.ctimeMs) >= at
  } catch {
    return false
  }
}
const isEmptyDir = (abs) => {
  try {
    return fs.readdirSync(abs).filter((f) => f !== '.DS_Store').length === 0
  } catch {
    return false
  }
}

// A second look before it's called done, in a request of its own: another of your models when
// there is one (fresh eyes), else this one, with nothing but the user's request, the plan, the
// answer, the changes and what was run since. It answers YES (done right) or NO with what's wrong;
// a NO goes back to the model to fix. Asked again only once files changed since its last look.
// Returns what to tell the model, or null.
// Work was done this message: files changed, or something run that does more than look (a build, a
// server, a browser, a helper). Not a question answered by looking around (git log, ls, grep): that
// gets no "is every part done?" and no review.
const worked = (s) => Boolean(s.changed?.size || (s.ran ?? []).some((r) => !r.look))

// The changes this message made, as the review reads them: { diffs: [text], lines (added + removed, all files) }
function changesOf(s) {
  const key = `${s.lastChangeAt}:${s.changed?.size}`
  if (s.changesMemo?.key === key) return s.changesMemo.v
  const diffs = []
  let lines = 0
  let room = 16_000
  for (const [rel, before] of Object.entries(s.chat.turns.at(-1)?.files ?? {})) {
    let now = null
    try {
      now = fs.readFileSync(path.join(s.root, rel), 'utf8')
    } catch {}
    if (now === before) continue
    const ops = before === null || now === null ? null : diffLines(before, now)
    lines += ops ? ops.filter(([t]) => t !== ' ').length : String(before ?? now ?? '').split('\n').length
    if (room <= 500) continue
    const text = before === null ? `${rel} (new file):\n${now ?? ''}` : now === null ? `${rel}: deleted` : renderDiff(ops, rel, false, 3, 400)
    // cut to save room, said so in words: a bare "…" reads as a file left unfinished
    const most = Math.min(5000, room)
    const piece = text.length > most ? `${text.slice(0, most)}\n[${text.length - most} more characters of this change not shown here, to save room. The file itself is whole.]` : text
    room -= piece.length
    diffs.push(piece)
    if (room <= 500) diffs.push('(more changes not shown)')
  }
  return (s.changesMemo = { key, v: { diffs, lines } }).v
}
// Small changes (under about 20 lines) aren't reviewed by another model: the model's own checks are enough
const REVIEW_LINES = 20

// Who reviews: not the model that made the changes; the ones ticked for Code & logic first, then a different family
// than the worker's (its name before the first - or /), then the cheapest and fastest. Two at most, then this one.
const familyOf = (m) => String(m ?? '').split('/').pop().split(/[-_:.\d]/)[0].toLowerCase()
const costOf = (t) => (t.price && (t.price.input != null || t.price.output != null) ? (t.price.input ?? 0) + (t.price.output ?? 0) : 1e3) // unknown: after the priced ones
// A small change: no new file or function, at most two files and 60 lines changed (its checks: the review only; a cheap, fast reviewer)
export function smallChange(s) {
  const files = s.chat?.turns?.at(-1)?.files ?? {}
  if (Object.values(files).some((before) => before === null) || s.newFns?.size || (s.changed?.size ?? 0) > 2) return false
  let lines = 0
  for (const [rel, before] of Object.entries(files)) {
    let now = ''
    try {
      now = fs.readFileSync(path.resolve(s.root, rel), 'utf8')
    } catch {}
    lines += changedLines(String(before ?? ''), now)
    if (lines > 60) return false
  }
  return true
}
// lines in one text and not the other (as many times as they differ), both ways: a quick count of a change's size
function changedLines(a, b) {
  const count = new Map()
  for (const l of a.split('\n')) count.set(l, (count.get(l) ?? 0) + 1)
  let added = 0
  for (const l of b.split('\n')) (count.get(l) ?? 0) > 0 ? count.set(l, count.get(l) - 1) : added++
  return added + [...count.values()].reduce((x, y) => x + y, 0)
}
// Who reviews: for a small change the cheapest, fastest of your other models; for more (a feature, several files)
// the best-ranked; another family than the one that did the work first. This model last.
export function reviewersOf(s) {
  const self = { provider: s.client.provider, model: s.client.model, self: true }
  const worker = familyOf(s.workBy?.model ?? s.client.model)
  const others = (s.team?.() ?? []).filter((t) => t.tools !== false && !(t.provider === self.provider && t.model === self.model))
  const order = smallChange(s) ? others.sort((a, b) => costOf(a) - costOf(b) || (a.ms ?? 1e9) - (b.ms ?? 1e9)) : bestFirst(others)
  const sorted = [...order.filter((t) => familyOf(t.model) !== worker), ...order.filter((t) => familyOf(t.model) === worker)]
  return [...sorted.slice(0, 2), self]
}

// Chores (a lesson, a note, a summary, the memory tidied, a correction saved) go to the cheapest, then fastest, of your
// other models that has room for them (need: tokens; tools: it can call tools), not the model doing the work: they cost
// less and don't wait for it. This model's own client when none fits or the other can't be reached.
export function choreModels(s, need = 0, tools = false) {
  const own = { provider: s.client.provider, model: s.client.model }
  const ok = (x) => !(x.provider === own.provider && x.model === own.model) && (!tools || x.tools !== false) && (x.context ?? 0) >= need * 1.3 && !s.gaveUp?.has(`${x.provider}/${x.model}`) && !s.choreBad?.has(`${x.provider}/${x.model}`)
  const by = (s.team?.() ?? []).filter(ok).sort((a, b) => Number(failedTest(a) || unreliable(a)) - Number(failedTest(b) || unreliable(b)) || costOf(a) - costOf(b) || speedOf(b) - speedOf(a) || (a.ms ?? 1e9) - (b.ms ?? 1e9)).slice(0, 3) // three at most, then this model
  return [...by, { ...own, self: true }]
}
async function choreClientOf(s, t) {
  if (!s.engineFor) return s.client
  const { client } = await s.engineFor({ provider: t.provider, model: t.model })
  if (!t.self) client.retryIf = (e, attempt) => attempt < 2 && !e.notStarted
  return client
}
// the first one that can be reached (a client of its own, so the task's stays the task's)
export async function choreClient(s, need = 0, tools = false) {
  for (const t of choreModels(s, need, tools)) {
    try {
      return await choreClientOf(s, t)
    } catch (e) {
      log('chore', `${t.model} not usable (${e.message})`)
    }
  }
  return s.client
}

// A chat request as a chore: the cheap models in turn, then this one (one that fails is left out for the rest of the session);
// its reply, or throws the last failure when all fail
export async function choreAsk(s, purpose, body, signal, need = 0) {
  let last
  for (const t of choreModels(s, need)) {
    try {
      const client = await choreClientOf(s, t)
      client.purpose = purpose
      return await client.chat(body, { signal })
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) throw e
      last = e
      if (!t.self) (s.choreBad ??= new Set()).add(`${t.provider}/${t.model}`)
      log('chore', `${purpose} by ${t.model} failed: ${e.message}`)
    }
  }
  throw last
}
// …as text; null (logged) when all fail: a chore is never worth stopping for
export async function chore(s, purpose, messages, signal, need = 0) {
  try {
    return (await choreAsk(s, purpose, { messages }, signal, need)).content.trim()
  } catch (e) {
    if (e.name === 'AbortError' || signal?.aborted) throw e
    return null
  }
}

// The user's correction ("no, don't use tabs", "always run the linter") is saved as a project memory, from their
// message and the answer before it: a cheap model decides (NONE when it isn't one), beside the work, never in front of it.
const CORRECTION = /\b(no|not|don'?t|do not|doesn'?t|didn'?t|stop|never|always|instead|wrong|rather|prefer|shouldn'?t|should|i said|i asked|i meant|again|actually|must)\b/i // only to skip a request for a message that can't be one
export async function learnCorrection(s, task, before) {
  if (!s.memory || s.isSub || !s.workflow || s.ui.permission === 'plan' || task.length > 1500 || !CORRECTION.test(task) || !before) return
  const said = await chore(s, 'correction', [{ role: 'user', content: prompt('agent/correction', { earlier: clip(String(before.answer ?? ''), 1200), request: clip(String(before.task ?? ''), 600), message: clip(task, 1500) }) }], undefined, 1500)
  if (!said || /^\W*none\b/i.test(said)) return
  const lines = said.split('\n').map((l) => l.trim()).filter(Boolean)
  const rule = (lines.find((l) => !/^\W*scope\s*:/i.test(l)) ?? '').replace(/^\s*(?:\d+[.)]|[-*])\s*/, '').replace(/^["'\s-]+|["']+$/g, '').slice(0, 220)
  if (rule.length < 10) return
  const scope = /scope\s*:\W*global/i.test(said) ? 'global' : 'project'
  if (s.memory.list().some((n) => n.description === rule)) return
  const name = s.memory.write({ description: rule, type: 'feedback', tags: ['correction'], content: `${rule}\n\nYou said so on ${new Date().toISOString().slice(0, 10)}: "${clip(task, 300)}"`, scope })
  s.ui.step('memory', `saved: ${clip(rule, 90)}${scope === 'global' ? ' (global)' : ' (this project)'}`, '', { note: true })
  log('learn', `saved correction [[${name}]] (${scope}): ${rule}`)
}

// One reviewer's verdict, or null when it couldn't. content: the review prompt (text, or text and screenshots)
async function askReviewer(s, t, content, signal) {
  const { client } = t.self ? { client: s.client } : await s.engineFor(t)
  if (!t.self) client.retryIf = (e, attempt) => attempt < 2 && !e.notStarted
  const was = client.purpose
  client.purpose = 'review'
  try {
    return (await client.chat({ messages: [{ role: 'user', content }] }, { signal })).content.trim()
  } finally {
    client.purpose = was
  }
}

// The review's text for these changes (answer: the model's final reply, or a note that it's still being written)
function reviewContent(s, task, answer) {
  const { diffs } = changesOf(s)
  if (!diffs.length) diffs.push('(no files changed)')
  const plan = s.todoTouched ? (s.chat.todos ?? []).map((t) => `- [${t.status === 'completed' ? 'x' : ' '}] ${t.content}`).join('\n') : '' // a plan from an earlier message isn't this one's
  const ran = (s.ran ?? []).slice(-15).map((r) => `- ${clip(r.command.replace(/\s+/g, ' '), 160)} → ${r.result}`).join('\n')
  const earlier = requestsOf({ turns: s.chat.turns.slice(0, -1) }, 800)
  const vars = { request: clip(String(task ?? ''), 3000), earlier, emphasis: (s.chat?.choices ?? []).join('; '), plan: plan || '(none)', answer: clip(String(answer ?? ''), 3000), changes: diffs.join('\n\n'), ran: ran || '(nothing)', shrunk: shrunkNote(s, [...(s.changed ?? [])]) }
  // the page's screenshot from HeartCode's browser check, for a reviewer that can see: what the user gets
  const shots = (s.proofShots ?? []).flatMap((f) => {
    try {
      return [{ type: 'image_url', image_url: { url: imageUrl(f) } }]
    } catch {
      return []
    }
  })
  return (t) => ((t.self ? s.strat.vision : t.images) && shots.length ? [{ type: 'text', text: prompt('agent/review', { ...vars, shots: true }) }, ...shots] : prompt('agent/review', vars))
}

// Started as early as it can be: when the model's final reply starts to stream (its changes are all in by then), the
// reviewer starts reading them beside it. Used by review() when nothing changed since; thrown away when the model
// went on with more calls instead. The reviewer's own model: the first of reviewersOf (cheap and fast), not this one.
export function startReview(s, task, signal) {
  if (s.isSub || s.ui.permission === 'plan' || !s.changed?.size || s.lastChangeAt <= s.reviewedAt || changesOf(s).lines < REVIEW_LINES) return
  const key = `${s.lastChangeAt}:${s.ran?.length ?? 0}`
  if (s.earlyReview?.key === key) return
  const t = reviewersOf(s)[0]
  if (t.self) return // nobody else to ask: the normal review (after the answer) asks this model
  const ask = reviewContent(s, task, '(the final answer is being written now: judge the work itself)')
  const early = { key, t, said: askReviewer(s, t, ask(t), signal).catch((e) => (log('review', `early review by ${t.model} failed: ${e.message}`), null)) }
  s.earlyReview = early
  log('review', `started early with ${t.model} (${changesOf(s).lines} changed lines)`)
}

export async function review(s, task, answer, signal) {
  // no files changed, but it ran things to do the task (a browser, commands, helpers): its answer is
  // checked against the request too (once per new batch of them)
  const acted = !s.changed?.size && (s.ran ?? []).slice(s.reviewedRan ?? 0).some((r) => !r.look) // only looked (a question answered with git log, ls…): nothing to review
  if (s.isSub || s.ui.permission === 'plan' || (!acted && (!s.changed?.size || s.lastChangeAt <= s.reviewedAt))) return null
  if (!acted && changesOf(s).lines < REVIEW_LINES) return null // a small change: its own checks do
  s.reviewedAt = s.lastChangeAt
  s.reviewedRan = s.ran?.length ?? 0
  if (!changesOf(s).diffs.length && !acted) return null
  const askFor = reviewContent(s, task, answer)
  const early = s.earlyReview?.key === `${s.lastChangeAt}:${s.ran?.length ?? 0}` ? s.earlyReview : null // started when its answer began, nothing changed since
  s.earlyReview = null
  for (const t of early ? [early.t, ...reviewersOf(s).filter((x) => x.model !== early.t.model)] : reviewersOf(s)) {
    s.ui.spinner(`${t.model} is reviewing the work`)
    try {
      const said = t === early?.t ? (await early.said) ?? '' : await askReviewer(s, t, askFor(t), signal)
      s.ui.stopSpin()
      log('review', `${t.model}: ${said}`)
      if (/^\W*yes\b/i.test(said)) {
        s.lastReview = { verdict: 'yes' }
        s.ui.event?.({ subtype: 'review', model: `${t.provider}/${t.model}`, verdict: 'yes', issues: '', role: 'reviewer' })
        s.ui.step('review', `${t.model}: looks right`, '', { note: true })
        return null
      }
      if (/^\W*no\b/i.test(said)) {
        const issues = said.replace(/^\W*no\b[\s.:—-]*/i, '').trim()
        s.lastReview = { verdict: 'no', issues }
        record(s.workBy ?? s.client, 'review-no') // the model that made the changes (another may answer now): its track record (record.js)
        s.ui.event?.({ subtype: 'review', model: `${t.provider}/${t.model}`, verdict: 'no', issues, role: 'reviewer' })
        s.ui.step('review', `${t.model}: ${clip(issues.split('\n').find((l) => l.trim()) ?? 'problems found', 90)}`, '', { note: true, ok: false })
        return prompt('agent/review-failed', { model: t.model, issues: issues || '(no details given)' })
      }
      log('review', `${t.model} didn't answer YES or NO; trying another`)
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) throw e
      log('review', `${t.model} couldn't review: ${e.message}`)
    }
  }
  s.ui.stopSpin()
  return null
}

// "3 lines" for a result; an empty last line isn't one (a file ends with a newline, and read_file numbers the empty line after it)
// How a tool call went, for its step's line (ui.result): { text, ok, none, n, unit, files }.
export function outcomeOf(name, args, out) {
  const o = String(out)
  if (failed(o)) {
    const why = o.replace(/^error: /, '').split('\n')[0]
    return { ok: false, text: /\b(does not exist|doesn't exist|no such file|ENOENT)\b/i.test(why) ? 'not found' : clip(why.replace(/\. .*$/, ''), 90) }
  }
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
  switch (name) {
    case 'read_file': {
      if (o.startsWith('data:')) return { text: 'an image' }
      const nums = [...o.matchAll(/^(\d+)\| /gm)].map((m) => Number(m[1]))
      if (!nums.length) return { text: clip(o.split('\n')[0], 60), none: !o.trim() }
      const total = Number(/\((\d+) lines total;/.exec(o)?.[1]) || null
      const [a, b] = [nums[0], nums.at(-1)]
      return { text: a === 1 && !total ? count(b, 'line', 'lines') : `lines ${a}–${b}${total ? ` of ${total}` : ''}`, n: b - a + 1, unit: 'lines' }
    }
    case 'search': {
      if (/^(no matches|nothing was searched)/.test(o)) return { none: true, text: 'no matches' }
      const hits = o.split('\n').filter((l) => /^[^\n:]+:\d+: /.test(l))
      const files = [...new Set(hits.map((l) => l.slice(0, l.search(/:\d+: /))))]
      const more = /\(stopped at \d+ matches\)/.test(o) ? '+' : ''
      return { text: `${count(hits.length, 'match', 'matches')}${more} in ${count(files.length, 'file', 'files')}`, n: hits.length, unit: 'matches', files }
    }
    case 'list_files': {
      if (/^(\(empty folder\)|no files)$/.test(o.trim())) return { none: true, text: 'empty' }
      const lines = o.split('\n').filter((l) => l.trim())
      const n = lines.filter((l) => !/^… \d+ more$/.test(l)).length + Number(/^… (\d+) more$/m.exec(o)?.[1] ?? 0)
      return { text: count(n, 'entry', 'entries'), n, unit: 'entries' }
    }
    case 'web_fetch': {
      const kb = Math.max(1, Math.round(o.length / 1000))
      return { text: `${kb} KB`, n: kb, unit: 'KB' }
    }
    case 'web_search': {
      if (/^no results/.test(o)) return { none: true, text: 'no results' }
      const n = new Set(o.match(/https?:\/\/\S+/g) ?? []).size
      return n ? { text: count(n, 'result', 'results'), n, unit: 'results' } : { text: '' }
    }
    case 'changes':
      return { text: lineCount(o) }
    case 'agent':
      return { text: '' }
    default:
      return { text: '' }
  }
}

const lineCount = (out) => {
  const n = String(out).replace(/\n\s*(\d+\|)?\s*$/, '').split('\n').length
  return `${n} line${n === 1 ? '' : 's'}`
}

// A helper agent's view of the screen: its steps are labelled, and its replies (which go to the
// main agent) aren't shown as answers. Everything else is the main UI's.
// Its thinking is shown whole when its reply is in (helpers working at once don't mix), named.
// Questions to the user (confirm, pick, ask) wait their turn: helpers working at once ask one by one.
const asking = new WeakMap() // ui → the question being asked
const streaming = new WeakMap() // ui → helper replies coming in now (only one: its thinking is shown as it comes)
// model: the helper's, named on each of its steps
// job: an orchestrator's job (orchestrator.js): its steps are counted on it, and its thinking kept for the jobs
// dialog (Alt+O) as well as shown
export function helperUI(ui, label, model, job) {
  // What the helper says is shown in full under its name. Its thinking is shown as it comes, like the
  // conversation's; with other helpers replying at the
  // same time, held until its reply ends, then printed at once (two streams would interleave).
  const response = () => {
    let thought = ''
    let said = ''
    const alone = !streaming.get(ui)
    streaming.set(ui, (streaming.get(ui) ?? 0) + 1)
    const live = alone ? ui.response(label, { helper: true }) : null // "✻ <model> is thinking…", then its thinking as it comes
    return {
      think: (t) => (job && (job.thoughts += t ?? ''), live ? live.think(t) : (thought += t ?? '')), // a job's is shown as any helper's, and kept for Alt+O too
      text: (t) => (said += t ?? ''),
      end() {
        streaming.set(ui, streaming.get(ui) - 1)
        if (live) live.end()
        else if (thought.trim()) (ui.thinkBlock ? (f) => ui.thinkBlock(f) : (f) => f())(() => ui.print(c.faint(c.italic(`  ✻ ${label} thinking`)) + `\n${c.think(c.italic(thought.trim().replace(/^/gm, '    ')))}`))
        if (!said.trim()) return
        if (job) job.answer = said.trim()
        ui.print(`  ${c.bright(c.bold('●'))} ${c.bold(label)}`)
        let block = new Block((x) => ui.write(x), { marker: '    ', style: c.text })
        if (color) block = new Markdown(block, c.text)
        block.push(said.trim())
        block.end()
      },
    }
  }
  const inTurn = (k) => (...a) => {
    const next = (asking.get(ui) ?? Promise.resolve()).then(() => ui[k](...a))
    asking.set(ui, next.catch(() => {}))
    return next
  }
  // what it's doing, for the line per helper under the spinner (ui.helpers: full screen only)
  const status = (text) => {
    if (!ui.helpers?.has(label)) return
    ui.helpers.set(label, { ...ui.helpers.get(label), what: clip(String(text), 60) })
    ui.render?.()
  }
  const own = {
    // its steps one level in, under the agent line
    step: (name, detail = '', _who, opts) => {
      ui.step(name, detail, model, { ...opts, sub: label })
      status(`${(STEP_NAMES[name] ?? name).toLowerCase()} ${detail}`)
      if (job) {
        job.steps++
        job.now = `${(STEP_NAMES[name] ?? name).toLowerCase()} ${clip(String(detail), 60)}`
        job.log.push({ at: Date.now(), model, name: STEP_NAMES[name] ?? name, detail: clip(String(detail), 120) })
        ui.event?.({ subtype: 'job_step', job: job.n, role: job.self ? 'orchestrator' : 'worker', model: job.provider ? `${job.provider}/${job.model}` : model, tool: STEP_NAMES[name] ?? name, detail: clip(String(detail), 200) })
        ui.render?.()
      }
    },
    result: (text, opts) => {
      if (job) job.now = `thinking (after ${job.now?.split(' ')[0] ?? 'its step'})` // its step done: waiting for its model, not still on that step
      return ui.result(text, { ...opts, sub: label })
    },
    response,
    spinner: (text) => {
      status(typeof text === 'function' ? text() : text)
      ui.spinner(typeof text === 'function' ? () => `${label} · ${text()}` : `${label} · ${text}`) // a function: re-read every frame
    },
    confirm: inTurn('confirm'),
    pick: inTurn('pick'),
    ask: inTurn('ask'),
  }
  return new Proxy(ui, { get: (t, k) => (k in own ? own[k] : typeof t[k] === 'function' ? t[k].bind(t) : t[k]), set: (t, k, v) => ((t[k] = v), true) })
}

export { allowed }

const shortened = new WeakSet() // kept outside the messages: providers reject unknown message fields

// How long a tool result may be in the conversation: a tenth of the window, 4k to 100k characters
// (Claude Code allows about 25k tokens). A longer one: its start, and the whole of it in a file the
// model can read in parts (read_file, search), as Claude Code does. file: where it's saved already.
export function fitResult(s, name, out, file) {
  const max = Math.max(4000, Math.min(100_000, Math.floor((s.strat.context * 3.5 * 0.1) / (s.strat.ratio ?? 1))))
  if (out.length <= max) return out
  file ??= saveOutput(outputsOf(s), name, out)
  log('tool', `${name}: ${out.length} characters, ${max} shown${file ? `; all of it in ${file}` : ''}`)
  return `${out.slice(0, max)}\n…\n${prompt('agent/output-cut', { shown: max, total: out.length, file, call: '' })}`
}

// Results longer than this are saved to a file when they come (so they can leave the conversation later).
const SAVE_AT = 1500
// What a tool call was, in a few words: "web_fetch https://…", "run_command npm test".
function callOf(messages, id) {
  for (const m of messages) {
    const t = m.tool_calls?.find((x) => x.id === id)
    if (!t) continue
    let a = {}
    try {
      a = JSON.parse(t.function.arguments || '{}')
    } catch {}
    const what = a.server ? `${a.server} · ${a.tool ?? ''}` : (a.path ?? a.url ?? a.command ?? a.query ?? a.description ?? '')
    return `${t.function.name}${what ? ` ${clip(String(what).replace(/\s+/g, ' '), 120)}` : ''}`
  }
  return 'a tool'
}

// The conversation carries only the newest results whole: the model decides what else it needs and
// reads it from the files (every sizable result is saved when it comes; web pages are in the
// project's research). Once there are more than `most` long ones, all but the newest `keep` become a
// pointer: what the call was, how long, where it's saved, and its first lines. All at once, so a
// provider's prompt cache (the conversation's unchanged start) is broken rarely, not every step.
// An older conversation's results (no file yet) are saved now, before they're cut.
// Long tool results go short (a note, the start, where the whole of it is): when there are many, all but the
// newest few; and those the model has moved on from (OLD_AFTER of its turns since), a few at a time, so the
// cache keeps a stable start (each cut makes the provider read everything after it again)
const OLD_AFTER = 10
export function trimOldResults(s, keep = 4, most = 8) {
  const long = s.messages.filter((m) => m.role === 'tool' && typeof m.content === 'string' && m.content.length > SAVE_AT && !shortened.has(m) && !/^\[older output/i.test(m.content) && !s.staleCopies?.has(m))
  const turnsAfter = (m) => s.messages.slice(s.messages.indexOf(m) + 1).filter((x) => x.role === 'assistant').length
  const old = long.filter((m) => turnsAfter(m) >= OLD_AFTER)
  if (long.length <= most && old.length < keep) return
  dropStale(s) // the conversation changes here anyway: the older copies of files read again go too
  for (const m of long.length > most ? [...new Set([...long.slice(0, -keep), ...old])] : old) {
    const call = callOf(s.messages, m.tool_call_id)
    const read = /^read_file /.test(call) ? call.slice('read_file '.length) : '' // a project file: read it again
    const file = read || s.chat.outputs?.[m.tool_call_id] || saveOutput(outputsOf(s), 'older', m.content)
    if (file && !read) (s.chat.outputs ??= {})[m.tool_call_id] = file
    m.content = `${prompt('agent/output-cut', { call, shown: Math.min(300, m.content.length), total: m.content.length, file })}\n${m.content.slice(0, 300)}\n…`
    shortened.add(m)
  }
  log('tool', `older tool output cut: ${long.length > most ? long.length - keep : old.length} results`)
}

// Images (screenshots a tool returned, pictures the user attached) are megabytes each and were sent again whole with
// every request, for the rest of the conversation. Once there are more than `most`, all but the newest `keep` become
// a line saying where the image is saved: the model looks at one again with read_file. All at once, as the old
// results are (the provider's cache of the conversation's start is broken rarely). One with no file yet is saved first;
// one that can't be saved stays as it is.
export function trimOldImages(s, keep = 4, most = 8) {
  const cut = pointImages(s.messages, {
    keep,
    most,
    text: (file) => prompt('agent/image-cut', { file }),
    fileOf: (p) => {
      if (p.file && fs.existsSync(p.file)) return p.file
      const got = imageBytes(p)
      return got ? saveOutput(outputsOf(s), 'image', got.data, got.ext) : ''
    },
  })
  if (cut) log('tool', `older images taken out of the conversation: ${cut} (each is in its file)`)
  return cut
}

// A file read again: the older copy in the conversation becomes a one-line note, later. Changing a
// message in the middle makes the provider process everything after it again (its prompt cache
// keeps only the unchanged start: minutes on a local model, full price on a paid one), so the older
// copies wait and go together with the old results (trimOldResults), or when it's nearly full.
function replaceCopy(s, file, msg) {
  const key = path.normalize(String(file))
  const older = (s.copies ??= new Map()).get(key)
  if (older && !shortened.has(older)) (s.staleCopies ??= new Map()).set(older, file)
  s.copies.set(key, msg)
}
// the older copies waiting, replaced now: true when there were any
function dropStale(s) {
  if (!s.staleCopies?.size) return false
  for (const [m, file] of s.staleCopies) if (!shortened.has(m)) (m.content = prompt('agent/older-copy', { file })), shortened.add(m)
  s.staleCopies.clear()
  return true
}

// Files the user's message names go in as if the model had already read them: one round trip less
// per file, and the model starts from the real content. Small text files only, at most 3.
async function attachNamed(s, task) {
  if (!/\w\.\w|\w\/\w/.test(task)) return // nothing in the message looks like a file name: git isn't asked for the file list
  const files = namedFiles(task, await listFilesAsync(s.root)).slice(0, 3) // the list in a worker
  const calls = []
  const results = []
  for (const f of files) {
    let body
    try {
      if (fs.statSync(path.join(s.root, f)).size > 40_000) continue
      body = readFileTool(s.root, f)
    } catch {
      continue
    }
    if (failed(body) || body.startsWith(`${f} is a binary file`)) continue // an image: read_file shows it, or says who can see it
    const id = `named_${Date.now().toString(36)}_${calls.length}`
    calls.push({ id, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: f }) } })
    const msg = { role: 'tool', tool_call_id: id, content: body }
    replaceCopy(s, f, msg)
    results.push(msg)
    s.ui.step('read_file', f)
    const r = outcomeOf('read_file', { path: f }, body)
    s.ui.result(r.text, r)
  }
  if (calls.length) s.messages.push({ role: 'assistant', content: '', tool_calls: calls }, ...results)
}

// /context: what the next request carries, part by part, in tokens (estimated, by this model's
// ratio of counted to estimated; the server's count of the last request beside it), and the
// biggest single pieces. Returns { total, window, compactAt, counted, parts: [{ name, tokens, note }], biggest: [{ tokens, what, ago }] }.
export function contextReport(s) {
  const ratio = s.strat?.ratio ?? 1
  const tok = (x) => Math.round(est(typeof x === 'string' ? x : JSON.stringify(x ?? '')) * ratio)
  const msgs = s.messages ?? []
  const tasks = (s.chat.turns ?? []).map((t) => String(t.task ?? '').slice(0, 60)).filter(Boolean)
  const tools = [...TOOL_DEFS, ...extraTools(s)].filter((f) => allowed(s, f.name))
  const parts = { system: 0, you: 0, notes: 0, replies: 0, results: 0, pointers: 0 }
  let whole = 0
  let cut = 0
  const pieces = []
  msgs.forEach((m, i) => {
    const n = Math.round(estMessages([m]) * ratio)
    const ago = msgs.length - 1 - i
    if (i === 0 && m.role === 'system') return void (parts.system += n)
    if (m.role === 'tool') {
      const old = typeof m.content === 'string' && /^\[older output/i.test(m.content)
      old ? (parts.pointers += n, cut++) : (parts.results += n, whole++)
      pieces.push({ tokens: n, what: `${callOf(msgs, m.tool_call_id)} (result${old ? ', a pointer' : ''})`, ago })
    } else if (m.role === 'assistant') {
      parts.replies += n
      pieces.push({ tokens: n, what: 'a model reply', ago })
    } else {
      const text = typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join(' ')
      const yours = tasks.some((t) => text.startsWith(t))
      yours ? (parts.you += n) : (parts.notes += n)
      pieces.push({ tokens: n, what: yours ? `a typed message "${clip(text.split('\n')[0], 50)}"` : `a note to the model "${clip(text.split('\n')[0], 50)}"`, ago })
    }
  })
  const toolTokens = tok(tools.map((f) => ({ type: 'function', function: f })))
  const list = [
    { name: 'system prompt', tokens: parts.system },
    { name: `tools (${tools.length})`, tokens: toolTokens },
    { name: 'typed messages', tokens: parts.you },
    { name: 'notes to the model', tokens: parts.notes, note: 'summaries, guides, reminders, saved notes found' },
    { name: 'model replies', tokens: parts.replies },
    { name: 'tool results', tokens: parts.results, note: `${whole} whole` },
    { name: 'older results', tokens: parts.pointers, note: `${cut} shortened to pointers to their files` },
  ]
  const total = list.reduce((a, p) => a + p.tokens, 0)
  const window = s.strat?.context ?? 0
  const system = systemParts(s).map(([name, text]) => ({ name, tokens: tok(text) }))
  const each = tools.map((f) => ({ name: f.name, tokens: tok({ type: 'function', function: f }) })).sort((a, b) => b.tokens - a.tokens)
  return { total, window, compactAt: Math.round(window * COMPACT_SHARE), counted: s.counted?.tokens ?? 0, parts: list, system, tools: each, biggest: pieces.sort((a, b) => b.tokens - a.tokens).slice(0, 5) }
}
