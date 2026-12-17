// Each model's track record from real work: what it finished and what it failed at, kept across
// projects in ~/.heart/records.json. On unless config.json's "trackRecord" is false (the settings
// page: General). Where HeartCode picks a model by ranking (the next one after a failure, a
// handover, helpers by score), a model that keeps doing well moves up and one that keeps failing
// moves down; a model that has failed most of its work doesn't start a message while another can.
import fs from 'node:fs'
import path from 'node:path'
import { HOME, readJson, writeJson } from './config.js'
import { log } from './log.js'

const FILE = path.join(HOME, 'records.json')
// what each event adds: [good, bad]
const WEIGHT = { done: [1, 0], retried: [1, 0], unhappy: [0, 1], helped: [1, 0], 'review-no': [0, 1], handover: [0, 1], 'helper-failed': [0, 1], 'bad-reply': [0, 0.5], 'not-proven': [0, 1], 'no-answer': [0, 1], failed: [0, 1] }
// and how well it did, -0.5 to 1: right first time 1, right after retries 0.8, failed 0, you unhappy with it -0.5
export const QUALITY = { done: 1, helped: 1, retried: 0.8, 'review-no': 0, handover: 0, 'helper-failed': 0, 'bad-reply': 0, 'not-proven': 0, 'no-answer': 0, failed: 0, unhappy: -0.5 }
export const records = { on: true }
export const useRecords = (cfg) => (records.on = cfg.trackRecord !== false)
const key = (t) => `${t.provider}/${t.model}`

// read again only when the file changed (other tabs and runs write it too)
let cache = { at: null, all: {} }
function all() {
  const st = fs.statSync(FILE, { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (cache.at !== at) cache = { at, all: readJson(FILE, {}) }
  return cache.all
}

// A provider renamed: its models' records go with it
export function renameRecords(from, to) {
  const now = readJson(FILE, {})
  let moved = 0
  for (const k of Object.keys(now)) if (k.startsWith(`${from}/`)) (now[`${to}/${k.slice(from.length + 1)}`] = now[k]), delete now[k], moved++
  if (moved) writeJson(FILE, now)
}

// A faded count of results and their summed quality: { n, sum } (score = sum / n)
const addQuality = (q, quality) => ({ n: (q?.n ?? 0) * 0.97 + 1, sum: (q?.sum ?? 0) * 0.97 + quality })

// One event for a model ({ provider, model }); category (coding, webui, agentic, research, writing) says what kind of
// work it was, so its score there is its own. Older events fade (each new one counts a little more
// than the last: after about 25 more, an event counts half), so a model that got better shows it.
export function record(t, what, category, kind) {
  if (!records.on || !t?.model || !WEIGHT[what]) return
  const [good, bad] = WEIGHT[what]
  if (good && failedTest(t)) { // real work succeeded: the model works, whatever its test said
    const mine = readJson(TESTS, {})
    delete mine[key(t)]
    writeJson(TESTS, mine)
  }
  log('agent', `track record: ${key(t)} ${what}`)
  try {
    const now = readJson(FILE, {})
    const r = now[key(t)] ?? { good: 0, bad: 0 }
    now[key(t)] = { ...r, good: r.good * 0.97 + good, bad: r.bad * 0.97 + bad, at: Date.now() }
    if (QUALITY[what] !== undefined) {
      now[key(t)].q = addQuality(r.q, QUALITY[what])
      if (category) now[key(t)].cats = { ...r.cats, [category]: addQuality(r.cats?.[category], QUALITY[what]) }
      if (kind) now[key(t)].kinds = { ...r.kinds, [kind]: addQuality(r.kinds?.[kind], QUALITY[what]) } // per kind of job (code, bugfix, ui…), for the orchestrator's routing
    }
    writeJson(FILE, now)
  } catch {}
}

// A settings file's records (another device's) merged in: the larger count of each kept, the later time (so importing the same file twice changes nothing)
export function mergeRecords(theirs) {
  const now = readJson(FILE, {})
  let n = 0
  for (const [k, r] of Object.entries(theirs ?? {})) {
    if (!r || !(r.good >= 0) || !(r.bad >= 0)) continue
    const m = now[k] ?? { good: 0, bad: 0 }
    now[k] = { good: Math.max(m.good, r.good), bad: Math.max(m.bad, r.bad), at: Math.max(m.at ?? 0, r.at ?? 0) }
    const more = (a, b) => ((a?.n ?? 0) >= (b?.n ?? 0) ? a : b) // the one with more results
    if (m.q || r.q) now[k].q = more(m.q, r.q)
    const cats = Object.fromEntries([...new Set([...Object.keys(m.cats ?? {}), ...Object.keys(r.cats ?? {})])].map((c) => [c, more(m.cats?.[c], r.cats?.[c])]))
    if (Object.keys(cats).length) now[k].cats = cats
    const kinds = Object.fromEntries([...new Set([...Object.keys(m.kinds ?? {}), ...Object.keys(r.kinds ?? {})])].map((c) => [c, more(m.kinds?.[c], r.kinds?.[c])]))
    if (Object.keys(kinds).length) now[k].kinds = kinds
    const tools = Object.fromEntries([...new Set([...Object.keys(m.tools ?? {}), ...Object.keys(r.tools ?? {})])].map((x) => [x, Math.max(m.tools?.[x] ?? 0, r.tools?.[x] ?? 0)]))
    if (Object.keys(tools).length) now[k].tools = tools
    n++
  }
  if (n) writeJson(FILE, now)
  return n
}
// A tool this model called with arguments that didn't fit, counted per tool: its later sessions show
// it how to call that tool (agent.js, the how-to-call prompt)
export function fumble(t, tool) {
  if (!records.on || !t?.model || !tool) return
  try {
    const now = readJson(FILE, {})
    const r = now[key(t)] ?? { good: 0, bad: 0 }
    now[key(t)] = { ...r, tools: { ...r.tools, [tool]: (r.tools?.[tool] ?? 0) + 1 }, at: Date.now() }
    writeJson(FILE, now)
  } catch {}
}
export const fumbled = (t) => (records.on && t?.provider ? Object.keys(recordOf(t)?.tools ?? {}) : [])
export const allRecords = () => all()
export const recordOf = (t) => all()[key(t)] ?? null
// Its own results as { jobs, score } (score -0.5 to 1) for the ranking blend: in that category, else all its work; null with none
export function ownOf(t, category) {
  const r = records.on && t?.provider ? recordOf(t) : null
  const q = r?.cats?.[category]?.n > 0 ? r.cats[category] : r?.q
  return q?.n > 0 ? { jobs: q.n, score: q.sum / q.n } : null
}
// Its own results in one kind of job as { jobs, score } (score -0.5 to 1), null with none: what the orchestrator routes by
export function strengthOf(t, kind) {
  const q = records.on && t?.provider ? recordOf(t)?.kinds?.[kind] : null
  return q?.n > 0 ? { jobs: q.n, score: q.sum / q.n } : null
}
// Models best by their own results in this kind of job first (3 or more results, doing well: score 0.6 or up), then the
// ones with none or too few (in the order given: the rankings'), then the ones that do badly at it (under 0.3)
export function byStrength(models, kind) {
  const grade = (m) => {
    const x = kind ? strengthOf(m, kind) : null
    return !x || x.jobs < 3 ? 1 : x.score >= 0.6 ? 0 : x.score < 0.3 ? 2 : 1
  }
  const best = (m) => strengthOf(m, kind)?.score ?? 0
  return models.map((m, i) => ({ m, i, g: grade(m) })).sort((a, b) => a.g - b.g || (a.g === 0 ? best(b.m) - best(a.m) : 0) || a.i - b.i).map((x) => x.m)
}
export const forgetRecords = () => fs.rmSync(FILE, { force: true })

// Its latest model test (the settings page's Test) failed: later in the order, never out. A real success
// clears it (record, below). (model-tests.json, read again only when it changed)
const TESTS = path.join(HOME, 'model-tests.json')
let tested = { at: null, all: {} }
export function failedTest(t) {
  const st = fs.statSync(TESTS, { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (tested.at !== at) tested = { at, all: readJson(TESTS, {}) }
  const r = tested.all[key(t)]
  return r?.ok === false
}

// How often it failed, from 0 to 1 (0.5 with no record either way); null: too little to tell, or off
function failRate(t) {
  const r = records.on ? recordOf(t) : null
  if (!r || r.good + r.bad < 3) return null
  return (r.bad + 1) / (r.good + r.bad + 2)
}
// failed most of its work (3.5 events' worth after fading: about 4 recent ones): last wherever
// HeartCode picks
export const unreliable = (t) => (failRate(t) ?? 0) >= 0.7 && recordOf(t).good + recordOf(t).bad >= 3.5

// A ranking score (scoreOf: lower is better, Infinity: not ranked) moved by the record: a model
// that never failed ×0.3, one that always does ×1.7, no record ×1. A model not ranked with a good
// record comes before the other unranked ones.
export function withRecord(t, rank) {
  const f = failRate(t)
  if (f === null) return rank
  if (rank === Infinity) return f < 0.5 ? 1 + f : Infinity
  return rank * (0.3 + 1.4 * f)
}

// Sorts [{ t, score }] (score: scoreOf's) best first: the unreliable last, then by score with the record
export const byRecord = (a, b) => {
  const ua = unreliable(a.t)
  const ub = unreliable(b.t)
  if (ua !== ub) return ua ? 1 : -1
  const x = withRecord(a.t, a.score)
  const y = withRecord(b.t, b.score)
  return x === y ? 0 : x < y ? -1 : 1
}
