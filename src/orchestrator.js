// The orchestrator (interactive mode, and -p with --orchestrate): one model plans, looks things up and
// checks the work; every change, command and check is a job for a worker model. A job has a kind of work
// and a level (Quick, Everyday, Build, Expert: as Nibedita's ladder names them); HeartCode picks the model for it from
// your list, by the rankings (rankings.js: each model's points and level) and the track record, as Nibedita's ladder does:
//   the best model at that level → it fails: the next two of the level at once (each in a copy of the
//   project, after asking) → both fail: the best one level up → … → the top fails too: stopped, with
//   what each model ran into, for the orchestrator to tell you.
// A model that can't run (no key or credit, not signed in, not there, at a limit, down) is no failure: the next
// of the level takes the job, and that model (a refused key: its whole provider) comes later for a while. Research is the orchestrator's call, never a block.
import fs from 'node:fs'
import path from 'node:path'
import { HOME, readJson } from './config.js'
import { cantRun } from './client.js'
import { bestFirst, levelOf, categoryScore, freeOf, LEVELS, CATEGORY } from './rankings.js'
import { c, modelName, diffLines, renderDiff } from './ui.js'
import { record, failedTest, unreliable, byStrength } from './record.js'
import { copyProject, listFilesAsync, failed, asPurpose, changesOf, readOnlyCommand } from './tools.js'
import { resultBlock } from './result.js'
import { progressOf } from './agent.js'
import { prompt } from './prompts.js'
import { log } from './log.js'

// every kind of work: one ladder for all (Nibedita's one category), each model ranked by its overall score
export const WORK = Object.fromEntries(['code', 'bugfix', 'review', 'ui', 'shell', 'research', 'data', 'writing', 'other'].map((k) => [k, CATEGORY]))
// a job's levels, lowest first (Unrated models, which no ranking knows, serve Quick's jobs only when no Quick model can take one)
export const SIZES = LEVELS.slice(1)
// the levels' old names (a job asked with one, or a transcript with it): the level now
const OLD_SIZES = { small: 'Quick', medium: 'Everyday', big: 'Build', hardest: 'Expert' }
const CODING = new Set(['code', 'bugfix', 'ui'])
// what the orchestrator doesn't do itself: workers do (it reads, searches, plans, asks and checks)
export const ORCHESTRATOR_DENY = ['write_file', 'edit_file', 'apply_patch', 'run_command', 'background', 'mcp']
const OUT_MS = 30 * 60_000 // a model that can't run: later in the order this long, or as long as its provider says
// The watch on a worker (as Nibedita's): every 30 s what it did is written down; every 60 s a cheap model
// reads it and says whether it's on track (not: stopped, the next model takes the job); no sign of life
// for 7 minutes: nudged; for 10: stopped
// HEART_WATCH="update,check,warn,stop" (seconds) shortens them, to try the watch out; not a setting
const [UPDATE_MS, CHECK_MS, WARN_MS, KILL_MS] = ((w) => (w.length === 4 && w.every((x) => x > 0) ? w.map((x) => x * 1000) : [30_000, 60_000, 7 * 60_000, 10 * 60_000]))(String(process.env.HEART_WATCH ?? '').split(',').map(Number))
const key = (m) => `${m.provider}/${m.model}`
const name = (m) => `${m.provider} ${m.model}`
const clip = (t, n) => (String(t ?? '').length > n ? `${String(t).slice(0, n - 1)}…` : String(t ?? ''))

// Who can't run for now, kept in HEART_HOME (a restart or another tab doesn't try them again first):
// 'provider/model', or 'provider/*' (its key refused) → until. Read once, written on change.
const OUT_FILE = path.join(HOME, 'out.json')
const allOf = (m) => `${m.provider}/*`
let outMap = null
const live = (o) => Object.entries(o).filter(([, until]) => until > Date.now())
const outs = () => (outMap ??= new Map(live(readJson(OUT_FILE, {}))))
export const isOut = (m) => [key(m), allOf(m)].some((k) => outs().get(k) > Date.now())
function saveOuts(gone = []) {
  const all = { ...readJson(OUT_FILE, {}), ...Object.fromEntries(outs()) } // what another tab wrote stays
  for (const k of gone) delete all[k]
  const tmp = `${OUT_FILE}.${process.pid}.tmp`
  try {
    fs.mkdirSync(HOME, { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(live(all))), { mode: 0o600 })
    fs.renameSync(tmp, OUT_FILE) // whole or not at all
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    log('orchestrator', `out.json not saved: ${e.message}`)
  }
}
// how long e puts a model out: 30 minutes, or its Retry-After (seconds or a date) when that's longer
export function outFor(e) {
  const r = e?.retryAfter
  const ms = Number(r) >= 0 ? Number(r) * 1000 : Date.parse(r) - Date.now()
  return Number.isFinite(ms) ? Math.max(OUT_MS, ms) : OUT_MS
}
export function markOut(m, e) {
  outs().set([401, 403].includes(e?.status) ? allOf(m) : key(m), Date.now() + outFor(e))
  saveOuts()
}
function markIn(m) {
  const gone = [key(m), allOf(m)].filter((k) => outs().delete(k))
  if (gone.length) saveOuts(gone)
}
const span = (ms) => (ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`)

// The models that can take a job: tool calls (and sight, for images); per level, best first (free first
// when nearly as good).
const weakOf = (m) => isOut(m) || failedTest(m) || unreliable(m)
export function ladder(pool, images = false, kind = null) {
  const able = pool.filter((m) => m.tools !== false && (!images || m.images))
  const by = Object.fromEntries(LEVELS.map((l) => [l, []]))
  for (const m of able) by[levelOf(m)].push(m)
  for (const l of LEVELS) by[l] = byStrength(bestFirst(by[l]), kind) // by its own results in this kind of job first, then by rank
  return by
}

// The next model(s) for a job: one at its level; after one failed there, the next two at once; after
// those, one level up. Nothing left above: the rest, best first, one at a time. [] when none is left.
function next(job, pool) {
  const probe = { ...job } // looking among the others moves the job's level only when one is found there
  const strong = pick(probe, pool.filter((m) => !weakOf(m)))
  if (!strong.length) return pick(job, pool)
  if (probe.level < SIZES.length) Object.assign(job, { level: probe.level, stage: probe.stage })
  return strong
}
// (one that's left out, failed a test or fails most of its work only comes after all the others: later, never out)
function pick(job, pool) {
  const lad = ladder(pool, job.images, job.kind)
  const untried = (l) => lad[l].filter((m) => !job.tried.has(key(m)))
  const fresh = (l) => (l === 'Quick' && !untried(l).length ? untried('Unrated') : untried(l)) // Unrated: Quick's jobs, only when no Quick model can take one
  while (job.level < SIZES.length) {
    const at = fresh(SIZES[job.level])
    if (at.length) return job.stage === 'pair' ? at.slice(0, 2) : at.slice(0, 1)
    ;[job.level, job.stage] = [job.level + 1, 'single'] // an empty level (or all tried): the one above
  }
  const rest = LEVELS.flatMap(untried)
  return bestFirst(rest).slice(0, 1)
}

// What a copy changed, brought into the project (each file kept for /rewind first)
async function bringBack(s, dir) {
  const [mine, theirs] = await Promise.all([listFilesAsync(s.root, 20_000), listFilesAsync(dir, 20_000)])
  const read = (root, f) => {
    try {
      return fs.readFileSync(path.join(root, f))
    } catch {
      return null
    }
  }
  const changed = []
  for (const f of new Set([...mine, ...theirs])) {
    if (/^(node_modules|\.git|\.heartcode)(\/|$)/.test(f)) continue
    const was = read(s.root, f)
    const now = read(dir, f)
    if (was && now && was.equals(now)) continue
    if (!was && !now) continue
    if (now === null && !theirs.includes(f) && mine.includes(f)) {
      s.track?.(f, was.toString('utf8'))
      fs.rmSync(path.join(s.root, f), { force: true })
    } else if (now !== null) {
      s.track?.(f, was === null ? null : was.toString('utf8'))
      fs.mkdirSync(path.dirname(path.join(s.root, f)), { recursive: true })
      fs.writeFileSync(path.join(s.root, f), now)
    } else continue
    s.changed?.add(f)
    changed.push(f)
  }
  if (changed.length) s.lastChangeAt = ++s.seq
  return changed
}

// Two results of one job, each in its own copy: a model compares what each changed and said, and the better is
// kept (the orchestrator's model judges; it knows the task). One it can't decide: the first.
async function better(s, job, done, dirs, signal) {
  const changes = async (dir) => {
    const [mine, theirs] = await Promise.all([listFilesAsync(s.root, Infinity), listFilesAsync(dir, Infinity)])
    const read = (root, f) => { try { return fs.readFileSync(path.join(root, f), 'utf8') } catch { return null } }
    const out = []
    for (const f of new Set([...mine, ...theirs])) {
      if (/^(node_modules|\.git|\.heartcode)(\/|$)/.test(f)) continue
      const was = read(s.root, f), now = read(dir, f)
      if (was !== now) out.push(now === null ? `${f}: deleted` : was === null ? `${f} (new):\n${clip(now, 3000)}` : renderDiff(diffLines(was, now), f, false, 3, 200))
    }
    return out.join('\n\n') || '(nothing)'
  }
  const [a, b] = done
  const [ca, cb] = await Promise.all(dirs.map(changes))
  const ask = prompt('agent/compare', { task: clip(s.task ?? '', 3000), part: clip(job.prompt, 3000), model0: a.m.model, model1: b.m.twin ? `${b.m.model} (a second try)` : b.m.model, said0: clip(a.answer, 1500), said1: clip(b.answer, 1500), changes0: clip(ca, 6000), changes1: clip(cb, 6000), check0: '(none)', check1: '(none)' })
  try {
    const said = (await asPurpose(s.client, 'compare', () => s.client.chat({ messages: [{ role: 'user', content: ask }] }, { signal, once: true }))).content.trim()
    const m = /^\W*(A|B)\b[\s.:—-]*(.*)/is.exec(said)
    if (m) {
      const pick = m[1].toUpperCase() === 'A' ? a : b
      pick.judged = `${s.client.model} compared both: ${clip(m[2].split('\n')[0] || 'better', 100)}`
      log('orchestrator', `job #${job.n}: ${pick.judged}`)
      return pick
    }
  } catch (e) {
    if (e.name === 'AbortError' || signal?.aborted) throw e
    log('orchestrator', `job #${job.n}: comparing the two failed: ${e.message}`)
  }
  return a
}

// The card in the conversation, the live line above the input (ui.jobs) and the dialog (Alt+O) read a
// job's record: its tries (model, why it was picked, how it ended), steps, tokens, cost, files, the watch's notes.
const whyOf = (m, job, lead = 'best') => `${lead} at ${SIZES[Math.min(job.level, 3)]} (${Math.round(categoryScore(m) * 100)}, ${levelOf(m)})${freeOf(m.provider, m.model) ? ', free' : ''}${job.levelWhy && !job.tries.length ? ` · ${job.size}: ${job.levelWhy}` : ''}` // levelWhy: the orchestrator's words for the level it asked
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`
const kTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
export function jobNumbers(job, end = false) {
  return [
    clock((job.ended ?? Date.now()) - job.started),
    `${job.steps} step${job.steps === 1 ? '' : 's'}`,
    job.tok ? `${kTok(job.tok)} tok` : '',
    job.priced ? `$${job.cost.toFixed(4)}` : job.tok && job.tries.every((t) => t.free) ? 'free' : '',
    end && job.files.length ? `changed ${job.files.slice(0, 4).join(', ')}${job.files.length > 4 ? ` +${job.files.length - 4}` : ''}` : '',
  ].filter(Boolean).join(' · ')
}
const say = (s, line) => s.ui.print(line)
const event = (s, e) => s.ui.event?.(e)

// One model on the job: its answer, or why it didn't do it (unavailable: no fault of its work). Watched
// while it works (above).
async function attempt(s, job, m, signal, id, root) {
  const label = `${job.description} · ${job.kind}·${SIZES[Math.min(job.level, 3)]}`
  const own = new AbortController()
  const watch = { helper: null, seen: '', life: Date.now(), checked: '', at: Date.now(), busy: false, nudged: false, stopped: null }
  const tick = setInterval(() => look(s, job, m, watch, own).catch((e) => log('orchestrator', `watch: ${e.message}`)), UPDATE_MS)
  tick.unref?.()
  try {
    job.model = m.model
    job.provider = m.provider
    job.self = Boolean(m.self) // the orchestrator doing the job itself
    const onHelper = (h) => ((watch.helper = h), (h.decideStuck = (why, done) => askDirector(s, job, m, why, done, signal)))
    const answer = await s.subagent({ prompt: job.carry ? `${job.prompt}\n\n${job.carry}` : job.prompt, model: name(m), description: label, images: job.imagesGiven, only: true, worker: { provider: m.provider, model: m.model }, root, job, onHelper }, signal ? AbortSignal.any([signal, own.signal]) : own.signal, id)
    if (root === s.root) for (const f of watch.helper?.changed ?? []) if (!job.files.includes(f)) job.files.push(f)
    const bad = !String(answer ?? '').trim() ? 'no reply' : failed(answer) ? clip(answer.replace(/^error: /, ''), 200) : answer.includes(prompt('agent/no-final-answer', { model: m.model }).split('.')[0]) ? 'it stopped without a final answer' : resultBlock(answer)?.failed ? 'its result says it failed' : null
    return bad ? { m, why: bad } : { m, answer }
  } catch (e) {
    if (signal?.aborted) throw e
    if (e.progress || watch.helper) job.carry = prompt('agent/helper-progress', { model: m.model, why: clip(watch.stopped ?? e.message, 150), done: e.progress ?? progressOf(watch.helper) })
    if (watch.stopped) return { m, why: watch.stopped } // the watch stopped it: its work, not its provider
    if (e.name === 'AbortError') throw e
    return { m, why: clip(e.message, 200), unavailable: cantRun(e), error: e }
  } finally {
    clearInterval(tick)
    own.abort() // a watch check still asking (look) stops with the try: nothing of this job goes on after it
  }
}

// A worker looks stuck: the orchestrator's model decides, in a short request of its own, whether it keeps
// going or stops (the job then runs again on the next model, going on from what was done). With no other
// model to take the job, it keeps going (told again to change its approach). true: keep going.
export async function askDirector(s, job, m, why, done, signal) {
  const others = next({ ...job, tried: new Set([...job.tried, key(m)]) }, s.orchestrator.pool()).filter((x) => key(x) !== key(m))
  if (others.length && (job.keptOn ??= new Set()).has(key(m))) return false // asked once already for this worker: stuck again, the next model takes it
  if (!others.length) {
    note(s, job, `${m.model} looks stuck (${clip(why, 80)}); no other model: told to change its approach`)
    return true
  }
  const said = (await asPurpose(s.client, 'director', () => s.client.chat({ messages: [{ role: 'user', content: prompt('agent/director-stuck', { task: clip(job.prompt, 1500), why, done: String(done ?? '').slice(-1500), next: others[0].model }) }] }, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000), once: true }))).content.trim()
  const keep = /^\W*keep\b/i.test(said)
  if (keep) job.keptOn.add(key(m))
  log('orchestrator', `job #${job.n}: ${m.model} stuck (${why}); the orchestrator says ${keep ? 'keep going' : 'stop and run it again'}`, said)
  note(s, job, `${m.model} looks stuck (${clip(why, 80)}): the orchestrator says ${keep ? 'keep going' : `stop, ${others[0].model} takes it`}`)
  return keep
}

const note = (s, job, text) => {
  job.watch.push({ at: Date.now(), text })
  say(s, `  ${c.faint(`⏸ watch: ${text}`)}`)
  event(s, { subtype: 'job_watch', job: job.n, note: text })
}

// What a worker has to show for itself: the files it changed, and its commands that worked (not ones that only read:
// ls, git status). More of them than at the last check is a sign of progress that needs no model's opinion.
export function proofOf(h) {
  const commands = new Map()
  for (const m of h.messages ?? []) for (const t of m.tool_calls ?? []) if (t.function?.name === 'run_command') commands.set(t.id, /"command"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(t.function.arguments ?? '')?.[1] ?? '')
  const worked = (h.messages ?? []).filter((m) => m.role === 'tool' && commands.has(m.tool_call_id) && /^exit code 0\b/.test(String(m.content)) && !readOnlyCommand(commands.get(m.tool_call_id))).length
  return (h.changed?.size ?? 0) + worked
}

// One look of the watch (every 30 s): what's new since the last look; quiet too long: a nudge, then
// stopped; every minute, with something new, a cheap model says whether it's on track
async function look(s, job, m, w, own) {
  if (!w.helper || w.stopped) return
  const now = progressOf(w.helper)
  if (now !== w.seen) [w.seen, w.life] = [now, Date.now()]
  const quiet = Date.now() - w.life
  if (quiet >= KILL_MS) {
    w.stopped = `no sign of life for ${Math.round(KILL_MS / 60_000) || `${KILL_MS / 1000} s`}${KILL_MS >= 60_000 ? ' minutes' : ''}: stopped`
    log('orchestrator', `job #${job.n}: ${m.model} ${w.stopped}`)
    note(s, job, `${m.model}: ${w.stopped}`)
    return own.abort()
  }
  if (quiet >= WARN_MS && !w.nudged) {
    w.nudged = true
    w.helper.nudge = prompt('agent/watch-quiet')
    log('orchestrator', `job #${job.n}: ${m.model} quiet for 7 minutes: nudged`)
    note(s, job, `${m.model} quiet for ${Math.round(WARN_MS / 60_000) || `${WARN_MS / 1000} s`}${WARN_MS >= 60_000 ? ' minutes' : ''}: nudged`)
  }
  if (w.busy || Date.now() - w.at < CHECK_MS || w.seen === w.checked) return
  // it changed another file or ran another command that worked since the last check: that is getting somewhere, and
  // no model is asked to say so (a request a minute for every job, however well it went). No such sign: asked, as before
  const proof = proofOf(w.helper)
  if (proof > (w.proof ?? 0)) {
    ;[w.proof, w.at, w.checked] = [proof, Date.now(), w.seen]
    return log('orchestrator', `job #${job.n}: ${m.model} is getting somewhere (files changed, commands that worked: ${proof}); not asked about`)
  }
  // a cheap model (the best of the lowest level by score, Quick, that isn't this one; Unrated aside) reads what it did
  const lad = ladder(s.orchestrator.pool())
  const checker = SIZES.flatMap((l) => lad[l]).find((x) => key(x) !== key(m)) ?? m // no other model: the same one judges, in a fresh short request
  ;[w.busy, w.at, w.checked] = [true, Date.now(), w.seen]
  try {
    const { client } = await s.engineFor(checker)
    const said = (await asPurpose(client, 'watch', () => client.chat({ messages: [{ role: 'user', content: prompt('agent/watch-check', { task: clip(job.prompt, 3000), done: clip(w.seen, 6000) }) }] }, { signal: AbortSignal.any([own.signal, AbortSignal.timeout(60_000)]), once: true }))).content.trim() // stopped with the job (Esc), or after a minute
    if (own.signal.aborted && !w.stopped) return // the job ended (or Esc) meanwhile: no verdict to give
    const no = /^\W*no\b[\s:.,-]*(.*)/is.exec(said)
    log('orchestrator', `job #${job.n}: ${checker.model} says ${m.model} is ${no ? 'off track' : 'on track'}`, said)
    note(s, job, no ? `off track (${checker.model}: ${clip(no[1].split('\n')[0] || 'not doing the job', 100)}): stopped` : `on track (checked by ${checker.model})`)
    if (no && !w.stopped) {
      w.stopped = `off track (${checker.model}: ${clip(no[1].split('\n')[0] || 'not doing the job', 150)}): stopped`
      own.abort()
    }
  } catch (e) {
    log('orchestrator', `watch check by ${checker.model}: ${e.message}`) // no verdict: it goes on
  } finally {
    w.busy = false
  }
}

// The agent tool for the orchestrator: a job by kind and size, given to the best model for it (and on,
// as above, until one does it). retry_of: a job whose result wasn't good enough: it goes on to the next
// in its sequence (that try counts as failed).
export async function runJob(s, args, signal, id) {
  const kind = String(args.kind ?? '').trim().toLowerCase()
  if (!WORK[kind]) return `error: "kind" is one of ${Object.keys(WORK).join(', ')}`
  const given = String(args.size ?? '').trim().toLowerCase()
  const asked = SIZES.find((l) => l.toLowerCase() === given) ?? OLD_SIZES[given]
  if (!asked) return `error: "size" is one of ${SIZES.join(', ')}`
  const jobs = (s.jobs ??= [])
  const levelWhy = clip(String(args.level_why ?? '').replace(/\s+/g, ' ').trim(), 100)
  let job
  if (args.retry_of !== undefined && args.retry_of !== null && args.retry_of !== '') {
    job = jobs[Number(String(args.retry_of).replace('#', '')) - 1]
    if (!job) return `error: no job #${args.retry_of}`
    const was = job.by
    if (was) record(was, args.unhappy ? 'unhappy' : 'failed', job.category, job.kind) // its result wasn't good enough
    job.by = null
    if (job.stage === 'single') job.stage = 'pair'
    else [job.level, job.stage] = [job.level + 1, 'single']
    if (args.prompt) job.prompt = String(args.prompt)
    Object.assign(job, { started: Date.now(), ended: null, steps: 0, tok: 0, cost: 0, files: [], log: [], watch: [], thoughts: '', answer: '' })
    say(s, `${c.job(`▸ Job #${job.n} again`)} ${c.faint(`· ${job.kind} · its result wasn't good enough${args.unhappy ? ' (you said so)' : ''}: the next model`)}`)
  } else {
    const task = String(args.prompt ?? '').trim()
    if (!task) return 'error: give the job in "prompt": everything the worker needs (it sees nothing of this conversation)'
    job = { n: jobs.length + 1, kind, size: asked, levelWhy, category: WORK[kind], prompt: task, description: clip(args.description || task.split('\n')[0], 40), level: SIZES.indexOf(asked), stage: 'single', tried: new Set(), tries: [], images: Boolean(args.images?.length), imagesGiven: args.images, carry: '', turn: s.chat.turns.length, started: Date.now(), steps: 0, tok: 0, cost: 0, files: [], log: [], watch: [], thoughts: '', answer: '' }
    jobs.push(job)
  }
  s.ui.jobs?.set(job.n, job) // the live line above the input while it works
  const opened = { done: false }
  const pool = s.orchestrator.pool()
  try {
  for (;;) {
    let ms = next(job, pool)
    // only one model can take it and its try failed: the same model twice at once, each in a copy, the better kept
    // (two fresh tries of a weak model, judged, often beat one more)
    const able = pool.filter((m) => m.tools !== false && (!job.images || m.images))
    if (!ms.length && able.length === 1 && job.tries.some((t) => !/left out/.test(t.why)) && !job.twice) (job.twice = true), (ms = [{ ...able[0] }, { ...able[0], twin: true }])
    // no worker left (none can take it, or all failed it): the orchestrator does the job itself, with its own tools
    const me = { provider: s.client.provider, model: s.client.model, self: true, why: job.tries.length ? 'every worker failed it: done by the orchestrator' : 'no worker could take it: done by the orchestrator' }
    if (!ms.length && !job.tried.has(key(me))) ms = [me]
    if (!ms.length) break
    const level = SIZES[Math.min(job.level, 3)]
    for (const m of ms) if (!m.self) m.why = ms.length === 2 ? whyOf(m, job, 'next best two') : job.tries.length ? whyOf(m, job, 'next best') : whyOf(m, job)
    if (!opened.done) {
      opened.done = true
      say(s, `${c.job(`▸ Job #${job.n}`)} ${c.faint('·')} ${job.kind} ${c.faint('·')} ${level} ${c.faint('—')} ${c.info(modelName(ms[0].provider, ms[0].model))}  ${c.faint(job.description)}\n  ${c.faint(`why: ${ms[0].why}`)}`)
      event(s, { subtype: 'job_start', job: job.n, kind: job.kind, size: level, ...(job.levelWhy && { level_why: job.levelWhy }), role: ms[0].self ? 'orchestrator' : 'worker', model: `${ms[0].provider}/${ms[0].model}`, why: ms[0].why, task: clip(job.prompt, 500) })
    } else if (ms.length === 1) {
      const last = job.tries.at(-1)
      say(s, `  ${c.warn(`↻ ${modelName(ms[0].provider, ms[0].model)} takes over · ${last ? `${last.model} ${/left out/.test(last.why) ? last.why.replace(/ \(left out for now\)$/, '') : last.why}` : 'the next'}${last?.out ? ` (left out for ${last.out})` : ''}`)}  ${c.faint(`why: ${ms[0].why}`)}`)
      event(s, { subtype: 'job_switch', job: job.n, role: ms[0].self ? 'orchestrator' : 'worker', from: last?.model, to: `${ms[0].provider}/${ms[0].model}`, why: last?.why, chose: ms[0].why })
    }
    let results
    if (ms.length === 1) {
      results = [await attempt(s, job, ms[0], signal, id, s.root)]
    } else {
      say(s, `  ${c.warn(`⇉ two at once, each in a copy of the project: ${ms.map((m) => modelName(m.provider, m.model)).join(' and ')}`)}  ${c.faint(`why: ${ms[0].why}`)}`)
      event(s, { subtype: 'job_switch', job: job.n, from: job.tries.at(-1)?.model, to: ms.map((m) => `${m.provider}/${m.model}`), why: job.tries.at(-1)?.why, chose: ms[0].why })
      // two at once, each in a copy of the project (Esc stops both)
      const copies = []
      try {
        const made = await Promise.allSettled(ms.map(() => copyProject(s.root, signal))) // copied in workers
        for (const c of made) if (c.status === 'fulfilled') copies.push(c.value)
        const bad = made.find((c) => c.status === 'rejected')
        if (bad) throw bad.reason // the copies made are removed below
        results = await Promise.all(ms.map((m, i) => attempt(s, job, m, signal, id, copies[i])))
        // both did it: the better one is kept, judged on what each changed and said (not just whichever came first)
        const done = results.filter((r) => r.answer)
        const good = done.length > 1 ? await better(s, job, done, done.map((r) => copies[results.indexOf(r)]), signal) : done[0]
        if (good) good.files = await bringBack(s, copies[ms.indexOf(good.m)])
        for (const r of results) say(s, `    ${r.answer ? c.ok(`✓ ${modelName(r.m.provider, r.m.model)}: done`) : c.err(`✗ ${modelName(r.m.provider, r.m.model)}: ${r.why}`)}`)
        if (good) {
          for (const f of good.files) if (!job.files.includes(f)) job.files.push(f)
          say(s, `  ${c.ok(`✓ kept ${good.m.twin ? 'the second try' : modelName(good.m.provider, good.m.model)}'s`)}${good.judged ? c.faint(` (${good.judged})`) : results.length > 1 ? c.faint(` (${results.filter((r) => r !== good).map((r) => `${r.m.model}: ${r.answer ? 'also done' : r.why}`).join('; ')})`) : ''}`)
        }
      } finally {
        for (const d of copies) fs.rmSync(d, { recursive: true, force: true })
      }
    }
    for (const r of results) {
      job.tried.add(key(r.m))
      if (r.unavailable) {
        markOut(r.m, r.error) // no fault of its work: later in the order for a while, never out
        job.tries.push({ model: r.m.model, provider: r.m.provider, chose: r.m.why, why: `${r.why} (left out for now)`, out: span(outFor(r.error)), free: freeOf(r.m.provider, r.m.model) })
        continue
      }
      job.tries.push({ model: r.m.model, provider: r.m.provider, chose: r.m.why, why: r.why ?? 'done', free: freeOf(r.m.provider, r.m.model) })
      if (!r.answer) record(r.m, 'failed', job.category, job.kind)
      if (!r.answer && ms.length === 1) say(s, `  ${c.err(`✗ ${modelName(r.m.provider, r.m.model)}: ${r.why}`)}`)
    }
    const good = results.find((r) => r.answer)
    if (good) {
      markIn(good.m) // it runs again
      record(good.m, job.tries.filter((t) => !/left out/.test(t.why)).length > 1 ? 'retried' : 'done', job.category, job.kind)
      job.by = good.m
      if (job.kind === 'research') s.researchedTurn = s.chat.turns.length // the coding jobs of this message may go
      log('orchestrator', `job #${job.n} (${job.kind}) done by ${key(good.m)} after ${job.tries.length} tr${job.tries.length === 1 ? 'y' : 'ies'}`)
      job.ended = Date.now()
      const after = job.tries.slice(0, -1).map((t) => modelName(t.provider, t.model))
      say(s, `${c.ok(`✓ Job #${job.n} done by ${modelName(good.m.provider, good.m.model)}`)}${after.length ? c.warn(` (after ${[...new Set(after)].join(', ')})`) : ''} ${c.faint(`· ${jobNumbers(job, true)}`)}`)
      event(s, { subtype: 'job_end', job: job.n, ok: true, role: good.m.self ? 'orchestrator' : 'worker', model: key(good.m), secs: Math.round((job.ended - job.started) / 1000), steps: job.steps, tokens: job.tok, cost: job.priced ? job.cost : null, files: job.files })
      const before = job.tries.slice(0, -1).filter((t) => t.why !== 'done')
      // what it did, not only what it says: the commands it ran and its changes (the orchestrator checks them without reading again)
      const ran = job.log.filter((l) => l.name === 'Run' || l.name === 'Run in background').map((l) => `- ${l.detail}`)
      const diff = job.files.length ? changesOf(s, job.files) : ''
      return `Job #${job.n} (${job.kind}, ${SIZES[Math.min(job.level, 3)]}) done by ${name(good.m)}${before.length ? ` (before it: ${before.map((t) => `${t.model}: ${t.why}`).join('; ')})` : ''}${job.files.length ? `\nFiles it changed: ${job.files.join(', ')}` : ''}${ran.length ? `\nCommands it ran:\n${ran.join('\n')}` : ''}${diff ? `\nIts changes:\n${diff}` : ''}\n\nIts answer:\n${good.answer}`
    }
    // all of this step failed: on to the next (a single that failed: two at its level; two: one level up)
    if (results.every((r) => r.unavailable)) continue
    if (job.stage === 'single') job.stage = 'pair'
    else [job.level, job.stage] = [job.level + 1, 'single']
  }
  } finally {
    s.ui.jobs?.delete(job.n)
    s.ui.render?.()
  }
  log('orchestrator', `job #${job.n} (${job.kind}): every model failed`, job.tries)
  job.ended = Date.now()
  say(s, `${c.err(`✗ Job #${job.n} stopped`)} ${c.faint(`· every model that could take it failed · ${jobNumbers(job, true)}`)}`)
  event(s, { subtype: 'job_end', job: job.n, ok: false, secs: Math.round((job.ended - job.started) / 1000), steps: job.steps, tokens: job.tok, cost: job.priced ? job.cost : null, files: job.files, tries: job.tries.map((t) => ({ model: t.model, why: t.why })) })
  // research is the orchestrator's call (a hint, never a block): said when a coding job failed with none done this message
  const hint = CODING.has(job.kind) && s.researchedTurn !== s.chat.turns.length ? `\n${prompt('agent/research-first')}` : ''
  return prompt('agent/job-stopped', { n: job.n, kind: job.kind, tries: job.tries.map((t) => `- ${t.model}: ${t.why}`).join('\n') || '- (no model of yours can take this job: none calls tools, or all are left out for now)' }) + hint
}
