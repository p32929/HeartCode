// The orchestrator (interactive mode, and -p with --orchestrate): one model plans, looks things up and
// checks the work; every change, command and check is a job for a worker model. A job has a kind of work
// and a size; HeartCode picks the model for it from your list, by the rankings (rankings.js: each
// category's points and level) and the track record, as Nibedita's ladder does:
//   the best model at that level → it fails: the next two of the level at once (each in a copy of the
//   project, after asking) → both fail: the best one level up → … → the top fails too: stopped, with
//   what each model ran into, for the orchestrator to tell you.
// A model that's rate-limited, down or out of credit is no failure: the next of the level takes the
// job, and that model is left out for a while. A coding job waits for a research job first.
import fs from 'node:fs'
import path from 'node:path'
import { bestFirst, levelOf } from './rankings.js'
import { record, failedTest, unreliable } from './record.js'
import { copyProject, listFilesAsync, askUser, failed } from './tools.js'
import { resultBlock } from './result.js'
import { progressOf } from './agent.js'
import { prompt } from './prompts.js'
import { log } from './log.js'

// kind of work → the category its model is ranked by
export const WORK = { code: 'coding', bugfix: 'coding', review: 'coding', ui: 'webui', shell: 'agentic', research: 'research', data: 'research', other: 'research', writing: 'writing' }
export const SIZES = ['small', 'medium', 'big', 'hardest']
const CODING = new Set(['code', 'bugfix', 'ui'])
// what the orchestrator doesn't do itself: workers do (it reads, searches, plans, asks and checks)
export const ORCHESTRATOR_DENY = ['write_file', 'edit_file', 'apply_patch', 'run_command', 'background', 'mcp']
const OUT_MS = 30 * 60_000 // a model that's out (rate limit, down, no credit): left out this long
// The watch on a worker (as Nibedita's): every 30 s what it did is written down; every 60 s a cheap model
// reads it and says whether it's on track (not: stopped, the next model takes the job); no sign of life
// for 7 minutes: nudged; for 10: stopped
// HEART_WATCH="update,check,warn,stop" (seconds) shortens them, to try the watch out; not a setting
const [UPDATE_MS, CHECK_MS, WARN_MS, KILL_MS] = ((w) => (w.length === 4 && w.every((x) => x > 0) ? w.map((x) => x * 1000) : [30_000, 60_000, 7 * 60_000, 10 * 60_000]))(String(process.env.HEART_WATCH ?? '').split(',').map(Number))
const out = new Map() // 'provider/model' → until
const key = (m) => `${m.provider}/${m.model}`
const name = (m) => `${m.provider} ${m.model}`
const clip = (t, n) => (String(t ?? '').length > n ? `${String(t).slice(0, n - 1)}…` : String(t ?? ''))

// a failure that says nothing about the model's work: it couldn't be reached, was busy or unpaid
const unavailable = (e) => e?.status === 429 || e?.status === 402 || e?.status === 408 || e?.status >= 500 || e?.name === 'TimeoutError' || (!e?.status && /fetch failed|ECONN|ENOTFOUND|socket|network|didn't start|not answering|stalled/i.test(e?.message ?? ''))

// The models that can take a job: tool calls (and sight, for images), not left out, no fresh failed test,
// not failing most of their work; per level, best first (free first when nearly as good)
export function ladder(pool, category, images = false) {
  const now = Date.now()
  const able = pool.filter((m) => m.tools !== false && (!images || m.images) && !(out.get(key(m)) > now) && !failedTest(m) && !unreliable(m))
  const by = Object.fromEntries(SIZES.map((l) => [l, []]))
  for (const m of able) by[levelOf(m, category)].push(m)
  for (const l of SIZES) by[l] = bestFirst(by[l], category)
  return by
}

// The next model(s) for a job: one at its level; after one failed there, the next two at once; after
// those, one level up. Nothing left above: the rest, best first, one at a time. [] when none is left.
function next(job, pool) {
  const lad = ladder(pool, job.category, job.images)
  const fresh = (l) => lad[l].filter((m) => !job.tried.has(key(m)))
  while (job.level < SIZES.length) {
    const at = fresh(SIZES[job.level])
    if (at.length) return job.stage === 'pair' ? at.slice(0, 2) : at.slice(0, 1)
    ;[job.level, job.stage] = [job.level + 1, 'single'] // an empty level (or all tried): the one above
  }
  const rest = bestFirst(SIZES.flatMap(fresh), job.category)
  return rest.slice(0, 1)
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

// One model on the job: its answer, or why it didn't do it (unavailable: no fault of its work). Watched
// while it works (above).
async function attempt(s, job, m, signal, id, root) {
  const label = `${job.description} · ${job.kind}·${SIZES[Math.min(job.level, 3)]}`
  const own = new AbortController()
  const watch = { helper: null, seen: '', life: Date.now(), checked: '', at: Date.now(), busy: false, nudged: false, stopped: null }
  const tick = setInterval(() => look(s, job, m, watch, own).catch((e) => log('orchestrator', `watch: ${e.message}`)), UPDATE_MS)
  tick.unref?.()
  try {
    const answer = await s.subagent({ prompt: job.carry ? `${job.prompt}\n\n${job.carry}` : job.prompt, model: name(m), description: label, images: job.imagesGiven, only: true, root, onHelper: (h) => (watch.helper = h) }, signal ? AbortSignal.any([signal, own.signal]) : own.signal, id)
    const bad = !String(answer ?? '').trim() ? 'no reply' : failed(answer) ? clip(answer.replace(/^error: /, ''), 200) : answer.includes(prompt('agent/no-final-answer', { model: m.model }).split('.')[0]) ? 'it stopped without a final answer' : resultBlock(answer)?.failed ? 'its result says it failed' : null
    return bad ? { m, why: bad } : { m, answer }
  } catch (e) {
    if (signal?.aborted) throw e
    if (e.progress || watch.helper) job.carry = prompt('agent/helper-progress', { model: m.model, why: clip(watch.stopped ?? e.message, 150), done: e.progress ?? progressOf(watch.helper) })
    if (watch.stopped) return { m, why: watch.stopped } // the watch stopped it: its work, not its provider
    if (e.name === 'AbortError') throw e
    return { m, why: clip(e.message, 200), unavailable: unavailable(e) }
  } finally {
    clearInterval(tick)
  }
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
    return own.abort()
  }
  if (quiet >= WARN_MS && !w.nudged) {
    w.nudged = true
    w.helper.nudge = prompt('agent/watch-quiet')
    log('orchestrator', `job #${job.n}: ${m.model} quiet for 7 minutes: nudged`)
  }
  if (w.busy || Date.now() - w.at < CHECK_MS || w.seen === w.checked) return
  // a cheap model (the best of the lowest research level that isn't this one) reads what it did
  const checker = Object.values(ladder(s.orchestrator.pool(), 'research')).flat().find((x) => key(x) !== key(m))
  if (!checker) return
  ;[w.busy, w.at, w.checked] = [true, Date.now(), w.seen]
  try {
    const { client } = await s.engineFor(checker)
    const said = (await client.chat({ messages: [{ role: 'user', content: prompt('agent/watch-check', { task: clip(job.prompt, 3000), done: clip(w.seen, 6000) }) }] }, { signal: AbortSignal.timeout(60_000), once: true })).content.trim()
    const no = /^\W*no\b[\s:.,-]*(.*)/is.exec(said)
    log('orchestrator', `job #${job.n}: ${checker.model} says ${m.model} is ${no ? 'off track' : 'on track'}`, said)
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
  const asked = String(args.size ?? '').trim().toLowerCase()
  if (!SIZES.includes(asked)) return `error: "size" is one of ${SIZES.join(', ')}`
  const jobs = (s.jobs ??= [])
  let job
  if (args.retry_of !== undefined && args.retry_of !== null && args.retry_of !== '') {
    job = jobs[Number(String(args.retry_of).replace('#', '')) - 1]
    if (!job) return `error: no job #${args.retry_of}`
    const was = job.by
    if (was) record(was, args.unhappy ? 'unhappy' : 'failed', job.category) // its result wasn't good enough
    job.by = null
    if (job.stage === 'single') job.stage = 'pair'
    else [job.level, job.stage] = [job.level + 1, 'single']
    if (args.prompt) job.prompt = String(args.prompt)
  } else {
    const task = String(args.prompt ?? '').trim()
    if (!task) return 'error: give the job in "prompt": everything the worker needs (it sees nothing of this conversation)'
    // research first: a coding job waits until a research job did its part in this message
    if (CODING.has(kind) && s.researchedTurn !== s.chat.turns.length) return prompt('agent/research-first')
    // a new job starts at most at "big": "hardest" is for what failed below it
    job = { n: jobs.length + 1, kind, category: WORK[kind], prompt: task, description: clip(args.description || task.split('\n')[0], 40), level: Math.min(SIZES.indexOf(asked), 2), stage: 'single', tried: new Set(), tries: [], images: Boolean(args.images?.length), imagesGiven: args.images, carry: '' }
    jobs.push(job)
  }
  const pool = s.orchestrator.pool()
  for (;;) {
    const ms = next(job, pool)
    if (!ms.length) break
    let results
    if (ms.length === 1) {
      results = [await attempt(s, job, ms[0], signal, id, s.root)]
    } else {
      // two at once, each in a copy of the project; asked first (one after the other if not)
      const said = await askUser(s, { question: `Job #${job.n} didn't work on ${job.tries.at(-1)?.model ?? 'its first model'}. Try ${ms.map((m) => m.model).join(' and ')} at the same time (each in a copy of the project)?`, header: 'Two at once', options: [{ label: 'Both at once', description: 'faster: the first good result is kept' }, { label: 'One after the other', description: 'one model at a time' }] })
      const copies = ms.map(() => copyProject(s.root))
      try {
        results = /One after/.test(said) ? [] : await Promise.all(ms.map((m, i) => attempt(s, job, m, signal, id, copies[i])))
        if (/One after/.test(said)) for (const [i, m] of ms.entries()) if (!results.some((r) => r.answer)) results.push(await attempt(s, job, m, signal, id, copies[i]))
        const good = results.find((r) => r.answer)
        if (good) good.files = await bringBack(s, copies[ms.indexOf(good.m)])
      } finally {
        for (const d of copies) fs.rmSync(d, { recursive: true, force: true })
      }
    }
    for (const r of results) {
      job.tried.add(key(r.m))
      if (r.unavailable) {
        out.set(key(r.m), Date.now() + OUT_MS) // no fault of its work: left out a while, the level goes on without it
        job.tried.delete(key(r.m))
        job.tries.push({ model: r.m.model, why: `${r.why} (left out for now)` })
        continue
      }
      job.tries.push({ model: r.m.model, why: r.why ?? 'done' })
      if (!r.answer) record(r.m, 'failed', job.category)
    }
    const good = results.find((r) => r.answer)
    if (good) {
      record(good.m, job.tries.filter((t) => !/left out/.test(t.why)).length > 1 ? 'retried' : 'done', job.category)
      job.by = good.m
      if (job.kind === 'research') s.researchedTurn = s.chat.turns.length // the coding jobs of this message may go
      log('orchestrator', `job #${job.n} (${job.kind}) done by ${key(good.m)} after ${job.tries.length} tr${job.tries.length === 1 ? 'y' : 'ies'}`)
      const before = job.tries.slice(0, -1).filter((t) => t.why !== 'done')
      return `Job #${job.n} (${job.kind}, ${SIZES[Math.min(job.level, 3)]}) done by ${name(good.m)}${before.length ? ` (before it: ${before.map((t) => `${t.model}: ${t.why}`).join('; ')})` : ''}${good.files ? `\nFiles it changed: ${good.files.join(', ') || 'none'}` : ''}\n\n${good.answer}`
    }
    // all of this step failed: on to the next (a single that failed: two at its level; two: one level up)
    if (results.every((r) => r.unavailable)) continue
    if (job.stage === 'single') job.stage = 'pair'
    else [job.level, job.stage] = [job.level + 1, 'single']
  }
  log('orchestrator', `job #${job.n} (${job.kind}): every model failed`, job.tries)
  return prompt('agent/job-stopped', { n: job.n, kind: job.kind, tries: job.tries.map((t) => `- ${t.model}: ${t.why}`).join('\n') || '- (no model of yours can take this job: none calls tools, or all are left out for now)' })
}
