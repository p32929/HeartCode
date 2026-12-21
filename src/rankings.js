// What each model is good at, from public rankings. LMArena (people comparing two models' answers to the
// same prompt, by skill: overall, coding, web apps, images) is kept in ~/.heart/rankings.json and shown on Your
// models; with the other sources (rank-sources.js: Terminal-Bench, Aider, BigCodeBench, SWE-bench, EQ-Bench,
// Epoch AI, BenchLM) it makes each model's score per category (categoryScore) and level (levelOf). Each source is
// fetched again when a day old, in the background: what's kept is used meanwhile. A model is matched to its
// entry by name (rank-match.js). Ported from Nibedita's internal/rank.
import fs from 'node:fs'
import path from 'node:path'
import { HOME, readJson, writeJson } from './config.js'
import { log } from './log.js'
import { readParquet } from './parquet.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { match, familyVersions, guess } from './rank-match.js'
import { newList, keptSources, sourceStatus, refreshSources, DAY, TITLES } from './rank-sources.js'
import { priceOf, loadPrices } from './usage.js'
import { ownOf } from './record.js'

const FILE = path.join(HOME, 'rankings.json')
const VERSION = 3 // 2: with each model's score; 3: with the agent ranking and hard prompts; an older file is fetched again
const FILES = 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset/resolve/main' // one Parquet file per ranking: text, webdev, vision, agent

// The lists kept (ranking:category): shown on Your models; the helpers picked for you go by them too
// (agent: long real tasks, done by the model with tools; hard prompts: the hardest questions)
const LISTS = ['text:overall', 'text:coding', 'text:hard_prompts', 'webdev:webdev', 'vision:overall', 'agent:overall']

// read again only when the file changed (the team list in the system prompt asks at every step)
let cache = { at: null, data: null }
export function loadRankings() {
  const st = fs.statSync(FILE, { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (cache.at !== at) cache = { at, data: st ? readJson(FILE, null) : null }
  return cache.data
}

// One ranking (text, webdev…), every category in it: { 'text:coding': [{ name, rank, score, votes }], … } (score: its rating there)
async function fetchRanking(config, signal) {
  const res = await fetch(`${FILES}/${config}/latest-00000-of-00001.parquet`, { signal: AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]) })
  if (!res.ok) throw new Error(`rankings ${config}: HTTP ${res.status}`)
  const out = {}
  for (const r of readParquet(Buffer.from(await res.arrayBuffer()), ['model_name', 'rank', 'category', 'rating', 'vote_count'])) (out[`${config}:${r.category}`] ??= []).push({ name: r.model_name, rank: r.rank, score: Math.round(r.rating), votes: r.vote_count })
  return out
}

// The rankings: fetched when there are none or they're a day old (then the old ones are used
// meanwhile, refreshed behind). null when there are none and fetching failed.
let refreshing = null
export async function rankings({ signal, onWait, now = false } = {}) {
  const have = loadRankings()
  if (have && have.v === VERSION && Date.now() - have.fetched < DAY && !now) return have
  refreshing ??= (async () => {
    const wanted = new Set(LISTS)
    const all = Object.assign({}, ...(await Promise.all([...new Set([...wanted].map((p) => p.split(':')[0]))].map((c) => fetchRanking(c, have ? undefined : signal)))))
    const lists = Object.fromEntries(Object.entries(all).filter(([k]) => wanted.has(k)))
    const out = { v: VERSION, fetched: Date.now(), source: 'LMArena (huggingface.co/datasets/lmarena-ai/leaderboard-dataset)', lists }
    writeJson(FILE, out)
    log('fit', `rankings fetched: ${Object.entries(lists).map(([k, v]) => `${k} ${v.length}`).join(', ')}`)
    return out
  })().finally(() => (refreshing = null))
  if (have && !now) {
    refreshing.catch((e) => log('fit', `rankings not refreshed: ${e.message}`))
    return have
  }
  onWait?.()
  try {
    return await refreshing
  } catch (e) {
    if (signal?.aborted) throw e
    log('fit', `no rankings: ${e.message}`)
    return null
  }
}


// Where a model stands in a list, 0 (best) to 1 (last); null when it isn't in it. Its entry: the
// same words, or those followed only by its size ("nemotron 3 super" = "Nemotron 3 Super 120B A12B"),
// maybe after the maker's name; of several (High, Low…), the best.
// A model's place in one list ('text:coding'…), for showing: { rank, of, as, score, votes } (as: its name there); null when not in it
// looked up once per rankings loaded (the settings page asks for every model, in every list, often)
const seen = new WeakMap()
export function rankIn(model, key, data) {
  if (!data) return null
  const memo = seen.get(data) ?? seen.set(data, new Map()).get(data)
  const k = `${key}\n${model}`
  if (!memo.has(k)) memo.set(k, lookUpRank(model, key, data))
  return memo.get(k)
}
function lookUpRank(model, key, data) {
  const list = data?.lists[key]
  if (!list?.length) return null
  const at = match(model, list.map((e) => e.name)).map((i) => list[i])
  if (!at.length) return null
  const best = at.reduce((a, b) => (b.rank < a.rank ? b : a))
  return { rank: best.rank, of: list.length, as: best.name, score: best.score, votes: best.votes }
}

// How good a model is, by its best share of the rankings that matter for coding work (coding, web
// apps, long real tasks, hard prompts): #5 of 200 is 0.025; lower is better, Infinity when it's in none
export function scoreOf(model, data = loadRankings()) {
  return Math.min(...['text:coding', 'webdev:webdev', 'agent:overall', 'text:hard_prompts'].map((l) => rankIn(model, l, data)).filter(Boolean).map((r) => r.rank / r.of), Infinity)
}

// ---- Scores per category, from all the sources, blended with the model's own results

export const CATEGORIES = ['coding', 'webui', 'agentic', 'research', 'writing']
// the kinds of ranking that score a model for a category: the mean of those it has, or with `first` the first it has;
// none: its overall prior
const KINDS_OF = { coding: { kinds: ['coding'] }, webui: { kinds: ['web', 'coding'], first: true }, agentic: { kinds: ['agentic'] }, research: { kinds: ['general'] }, writing: { kinds: ['writing', 'general'] } }
export const LEVELS = ['small', 'medium', 'big', 'hardest']
const BOUNDS = [40, 60, 80] // points (0 to 100): medium starts at 40, big at 60, hardest at 80
const MARGIN = 5 // a model keeps its level unless it's more than this many points past a boundary
const CLOSE = 0.05 // two scores this near: the free one first
const OWN_WEIGHT = 5 // jobs it takes for its own results to count as much as the rankings

// LMArena's lists (rankings.json) as percentile lists; each kind of ranking its lists measure
const ARENA_KINDS = { 'text:overall': ['general'], 'text:hard_prompts': ['general'], 'text:coding': ['coding'], 'webdev:webdev': ['coding', 'web'], 'agent:overall': ['agentic'] }
const arenaLists = (data) => Object.entries(ARENA_KINDS).flatMap(([k, kinds]) => (data?.lists?.[k]?.length ? [newList(data.lists[k].map((e) => e.name), data.lists[k].map((e) => -e.rank), kinds)] : []))

// models.dev's prices, from usage.js's file (prices.json): which models are free (true) or cost (false); free only when
// every provider that prices it says so (a model free on one provider's trial and paid elsewhere is not free)
const PRICES = path.join(HOME, 'prices.json')
const MODEL_LISTS = path.join(HOME, 'model-lists.json')
const stamp = (f) => ((st) => (st ? `${st.mtimeMs}:${st.size}` : ''))(fs.statSync(f, { throwIfNoEntry: false }))
let devCache = { at: null, free: new Map(), fetched: 0 }
function dev() {
  const at = stamp(PRICES)
  if (devCache.at !== at) {
    const table = at ? readJson(PRICES, null) : null
    const free = new Map()
    for (const p of Object.values(table?.providers ?? {})) {
      for (const [id, m] of Object.entries(p.models ?? {})) {
        if (m.input === undefined && m.output === undefined) continue
        const isFree = !m.input && !m.output
        for (const k of new Set([id.toLowerCase(), id.slice(id.lastIndexOf('/') + 1).toLowerCase()])) free.set(k, free.has(k) ? free.get(k) && isFree : isFree)
      }
    }
    devCache = { at, free, fetched: table?.at ?? 0 }
  }
  return devCache
}
const devFree = (model) => {
  const m = model.toLowerCase()
  for (const k of [m, m.slice(m.lastIndexOf('/') + 1)]) if (dev().free.has(k)) return dev().free.get(k)
  return null
}

// each provider's model list (settings.js keeps it): { name: { baseUrl, models, details } }, read again when it changed
let listsCache = { at: null, all: {}, versions: null }
function lists() {
  const at = stamp(MODEL_LISTS)
  if (listsCache.at !== at) listsCache = { at, all: at ? readJson(MODEL_LISTS, {}) : {}, versions: null }
  return listsCache
}
// every model name any provider lists: "the newest of its family" is judged among these
const familiesOf = () => (lists().versions ??= familyVersions(Object.values(lists().all).flatMap((l) => l.models ?? [])))

// Is a model free at a provider? What the provider's own list says first (a price of zero: blockrun's billing_mode
// "free", grexlabs' and murakumo's free: true, a "free" tier; or a CLI's paid mark), then ":free" or "free" in the id,
// then what models.dev says of it (the provider's own price, else all that price it agreeing).
export function freeOf(provider, model) {
  const l = lists().all[provider]
  const d = l?.details?.[model]
  if (d?.paid) return false
  if (d?.price && (d.price.input !== undefined || d.price.output !== undefined)) return !d.price.input && !d.price.output
  if (/(^|[^a-z0-9])free([^a-z0-9]|$)/i.test(model)) return true
  const p = priceOf(provider, l?.baseUrl, model)
  if (p && (p.input !== undefined || p.output !== undefined)) return !p.input && !p.output
  return devFree(model) === true
}

// what the sources say, rebuilt when what's kept changed (checked at most every few seconds: the lookups are in hot paths)
let state = null
function engine() {
  const now = Date.now()
  if (state && now - state.checked < 3000) return state
  const arena = loadRankings()
  const sources = keptSources()
  if (state && state.arena === arena && state.sources.length === sources.length && sources.every((s, i) => s.lists === state.sources[i].lists)) return ((state.checked = now), state)
  return (state = { checked: now, arena, sources: [...(arena ? [{ key: 'arena', lists: arenaLists(arena) }] : []), ...sources], memo: new Map() })
}

// What the sources say of a model: { src: { key: 0..1 }, kind: { kind: 0..1 }, prior, guessed, hit: number of lists }
// src: its percentile at each source that knows it (the mean of that source's lists it is in); kind: the same for each
// kind of ranking; prior: the mean of the kinds it has but web, or the name guess when none knows it.
function infoOf(model) {
  const st = engine()
  if (st.memo.has(model)) return st.memo.get(model)
  const src = {}
  const sum = {}
  const n = {}
  let hit = 0
  for (const s of st.sources) {
    let a = 0
    let b = 0
    for (const l of s.lists) {
      const at = match(model, l.names)
      if (!at.length) continue
      const r = Math.max(...at.map((i) => l.pct[i]))
      a += r
      b++
      for (const k of l.kinds ?? ['general']) (sum[k] = (sum[k] ?? 0) + r), (n[k] = (n[k] ?? 0) + 1)
    }
    if (b) (src[s.key] = a / b), (hit += b)
  }
  const kind = Object.fromEntries(Object.keys(sum).map((k) => [k, sum[k] / n[k]]))
  const base = Object.entries(kind).filter(([k]) => k !== 'web')
  const guessed = !base.length
  const prior = guessed ? guess(model, familiesOf()) : base.reduce((a, [, v]) => a + v, 0) / base.length
  const info = { src, kind, prior, guessed, hit }
  st.memo.set(model, info)
  return info
}

const nameOf = (m) => (typeof m === 'string' ? m : m.model)
const clamp01 = (x) => Math.max(0, Math.min(1, x))

// a prior with the model's own results blended in, weight jobs/(jobs+5); a run score is -0.5 to 1
export function mix(prior, own) {
  if (!own || !(own.jobs > 0)) return prior
  const w = own.jobs / (own.jobs + OWN_WEIGHT)
  return (1 - w) * prior + w * clamp01((own.score + 0.5) / 1.5)
}

// A model's prior over all the rankings: { score: 0..1, guessed } (guessed: no ranking knows it, so its name says)
// model: its name, or { provider, model }
export function priorOf(model) {
  const { prior, guessed } = infoOf(nameOf(model))
  return { score: prior, guessed }
}

// A model's score for a category (coding | webui | agentic | research | writing), 0..1: what the kinds of ranking for it
// say (its overall prior when none knows it), with its own results in that category blended in
// (its overall ones when it has none in it): its record, when model is { provider, model } and the track record is on.
export function categoryScore(model, category) {
  const c = KINDS_OF[category]
  if (!c) throw new Error(`no category "${category}"`)
  const { kind, prior } = infoOf(nameOf(model))
  const have = c.kinds.filter((k) => k in kind)
  const base = !have.length ? prior : c.first ? kind[have[0]] : have.reduce((a, k) => a + kind[k], 0) / have.length
  return typeof model === 'string' ? base : mix(base, ownOf(model, category))
}

// ---- Levels: small, medium, big, hardest (the points 40, 60, 80 between them). A model keeps the level it had unless it is
// more than 5 points past a boundary, so levels don't flicker as results come in; the last ones are kept in levels.json.
const LEVEL_FILE = path.join(HOME, 'levels.json')
let levels = null // { category: { 'provider/model' or 'model': level } }
let dirty = false
const levelKey = (m) => (typeof m === 'string' ? m : `${m.provider}/${m.model}`)
export function levelOf(model, category) {
  const pts = categoryScore(model, category) * 100
  let l = BOUNDS.filter((b) => Math.round(pts) >= b).length
  levels ??= readJson(LEVEL_FILE, {})
  const k = levelKey(model)
  const prev = levels[category]?.[k]
  const lo = (x) => (x === 0 ? -Infinity : BOUNDS[x - 1])
  const hi = (x) => (x === LEVELS.length - 1 ? Infinity : BOUNDS[x])
  if (Number.isInteger(prev) && prev !== l && pts >= lo(prev) - MARGIN && pts < hi(prev) + MARGIN) l = prev
  if (prev !== l) {
    ;(levels[category] ??= {})[k] = l
    if (!dirty) (dirty = true), setImmediate(() => ((dirty = false), writeJson(LEVEL_FILE, levels)))
  }
  return LEVELS[l]
}

// the models best first by a category's score (a free one before one within 0.05 of it)
export function bestFirst(models, category) {
  const s = models.map((m) => ({ m, score: categoryScore(m, category), free: typeof m === 'string' ? false : freeOf(m.provider, m.model) }))
  s.sort((a, b) => b.score - a.score)
  for (let i = 0; i < s.length; ) {
    let j = i + 1
    while (j < s.length && s[i].score - s[j].score <= CLOSE) j++
    const g = s.slice(i, j).sort((a, b) => Number(b.free) - Number(a.free))
    s.splice(i, j - i, ...g)
    i = j
  }
  return s.map((x) => x.m)
}

// What a model looks like to the sources, for showing: each category's points and level, the sources that know it, guessed, free
export function viewOf(t) {
  const info = infoOf(t.model)
  return {
    cats: Object.fromEntries(CATEGORIES.map((c) => [c, [Math.round(categoryScore(t, c) * 100), levelOf(t, c)]])),
    src: Object.fromEntries(Object.entries(info.src).map(([k, v]) => [k, Math.round(v * 100)])),
    guessed: info.guessed,
    free: freeOf(t.provider, t.model),
  }
}

// ---- Fetching and how each source went

// Every source that is a day old, fetched in the background (force: all, now); LMArena and models.dev too. Never throws.
export async function refreshRankings({ force = false, signal } = {}) {
  const done = await Promise.allSettled([rankings({ now: force, signal }), refreshSources({ force, signal }), loadPrices()])
  state = null
  return done[0].status === 'fulfilled' ? done[0].value : null
}
export const refreshInBackground = () => {
  if (process.env.HEART_NO_PRICES) return // tests: no network
  refreshRankings().catch((e) => log('fit', `rankings not refreshed: ${e.message}`))
}

// How each source went: [{ key, title, ok, at, entries, err }]: LMArena and models.dev too
export function sourceReport() {
  const a = loadRankings()
  const d = dev()
  return [
    { key: 'arena', title: TITLES.arena, ok: Boolean(a), at: a?.fetched, entries: new Set(Object.entries(a?.lists ?? {}).filter(([k]) => k !== 'vision:overall').flatMap(([, l]) => l.map((e) => e.name.toLowerCase()))).size },
    ...sourceStatus(),
    { key: 'dev', title: TITLES.dev, ok: d.free.size > 0, at: d.fetched || undefined, entries: d.free.size },
  ]
}
