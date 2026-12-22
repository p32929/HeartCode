// What each model is good at, from public rankings. LMArena (people comparing two models' answers to the
// same prompt, by skill: overall, coding, web apps, images) is kept in ~/.heart/rankings.json and shown on Your
// models; with the other sources (rank-sources.js: Terminal-Bench, Aider, BigCodeBench, SWE-bench, EQ-Bench,
// Epoch AI, BenchLM) it makes each model's score (categoryScore) and level (levelOf). Each source is
// fetched again when a day old, in the background: what's kept is used meanwhile. A model is matched to its
// entry by name (rank-match.js). Ported from Nibedita's internal/rank.
import fs from 'node:fs'
import path from 'node:path'
import { HOME, CONFIG_FILE, readJson, writeJson } from './config.js'
import { log } from './log.js'
import { readParquet } from './parquet.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { match, familyVersions, guess } from './rank-match.js'
import { newList, keptSources, sourcesStamp, sourceStatus, refreshSources, DAY, TITLES } from './rank-sources.js'
import { priceOf, loadPrices } from './usage.js'

const FILE = path.join(HOME, 'rankings.json')
const RANKINGS = FILE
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

// ---- Scores and levels (ported from Nibedita's internal/rank: blend.go, category.go)
// One category for every kind of job: a model's score is its overall one (the rankings' alone: its own results
// don't move it; the orchestrator weighs those apart, record.js byStrength). Each list says what it measures (its
// kinds); the prior is the mean, over the kinds a model has (but web), of each kind's mean. BenchLM's list is of the
// 'overall' kind: absolute scores, not percentiles (see infoOf).
export const CATEGORY = 'all'
// Unrated: no ranking knows the model (its score is a guess from its name, kept apart); then four by score
export const LEVELS = ['Unrated', 'Quick', 'Everyday', 'Build', 'Expert']
export const DEFAULT_RANGES = [35, 60, 80] // points (0 to 100): Everyday starts at 35, Build at 60, Expert at 80
const MARGIN = 5 // a model keeps its level unless it's more than this many points past a boundary
const CLOSE = 0.05 // two scores this near: the free one first
const MIN_FIT = 8 // models both BenchLM and the other sources know, for the others to be put on its scale

// Whole numbers 0 to 100 in steps of 5, each above the one before (Nibedita's ValidRanges)
export const validRanges = (r) => Array.isArray(r) && r.length === 3 && r.every((x, i) => Number.isInteger(x) && x >= 0 && x <= 100 && x % 5 === 0 && (i === 0 || x > r[i - 1]))
// the boundaries in use: yours (config.json's levelRanges, set on the Mode page) or the defaults; read again when the file changed
let rangesCache = { at: null, r: DEFAULT_RANGES }
export function rangesOf() {
  const st = fs.statSync(CONFIG_FILE, { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (rangesCache.at !== at) {
    const mine = st ? readJson(CONFIG_FILE, {}).levelRanges : null
    rangesCache = { at, r: validRanges(mine) ? mine : DEFAULT_RANGES }
  }
  return rangesCache.r
}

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
  const at = lists().at // the models the line is fitted on
  if (state && state.arena === arena && state.listsAt === at && state.sources.length === sources.length && sources.every((s, i) => s.lists === state.sources[i].lists)) return ((state.checked = now), state)
  const all = [...(arena ? [{ key: 'arena', lists: arenaLists(arena) }] : []), ...sources]
  const none = !all.some((s) => s.lists.some((l) => l.kinds?.includes('overall'))) // no BenchLM: nothing to put the others on the scale of
  return (state = { checked: now, arena, listsAt: at, sources: all, memo: new Map(), key: `${stamp(RANKINGS)}|${sourcesStamp()}|${at}`, line: none ? null : undefined })
}
// the rankings forgotten, to be read again (tests; refreshRankings)
export const forgetRankings = () => ((state = null), (levels = null))

// What the sources say of a model, before BenchLM's scale: { src: { key: 0..1 }, kind: { kind: 0..1 }, mean, n, overall }
// src: its place at each source that knows it (the mean of that source's lists it is in; BenchLM: its score);
// kind: the same for each kind of ranking; mean: the mean of the kinds it has but web (n of them); overall: its
// BenchLM score (0..1), or undefined. A list that measures speed is no quality: left out.
function rawOf(model, st = engine()) {
  const src = {}
  const sum = {}
  const cnt = {}
  let overall
  for (const s of st.sources) {
    let a = 0
    let b = 0
    for (const l of s.lists) {
      if (l.kinds?.includes('speed')) continue // how fast, not how good
      const at = match(model, l.names)
      if (!at.length) continue
      const r = Math.max(...at.map((i) => l.pct[i]))
      if (l.kinds?.includes('overall')) {
        overall = r
        src[s.key] = r
        continue
      }
      a += r
      b++
      for (const k of l.kinds ?? ['general']) (sum[k] = (sum[k] ?? 0) + r), (cnt[k] = (cnt[k] ?? 0) + 1)
    }
    if (b) src[s.key] = a / b
  }
  const kind = Object.fromEntries(Object.keys(sum).map((k) => [k, sum[k] / cnt[k]]))
  const base = Object.entries(kind).filter(([k]) => k !== 'web')
  return { src, kind, n: base.length, mean: base.length ? base.reduce((x, [, v]) => x + v, 0) / base.length : 0, overall }
}

// The least-squares line y = a·x + b through the points; null with fewer than MIN_FIT, or a line that does not rise
// (the others would say the opposite of BenchLM). ponytail: a straight line; a monotone fit if the two scales bend apart.
export function fitLine(xs, ys) {
  const n = xs.length
  if (n < MIN_FIT) return null
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < n; i++) (sx += xs[i]), (sy += ys[i]), (sxx += xs[i] * xs[i]), (sxy += xs[i] * ys[i])
  const d = n * sxx - sx * sx
  if (d === 0) return null
  const a = (n * sxy - sx * sy) / d
  return a > 0 ? { a, b: (sy - a * sx) / n } : null
}

// The line that puts the other sources on BenchLM's scale, fitted on the models both know among every model any
// provider lists (the same set whichever models you ask about, as Nibedita's one Blend pass over every usable model).
// That is a pass over thousands of names (about 0.8 s for 5,500): never in front of a caller. It runs in the
// background in slices, is kept in rankings/fit.json (for the sources and lists it was made from) and meanwhile the
// others' mean stands as it is (such a score is provisional: no level is kept for it). undefined: not made yet.
const FIT_FILE = path.join(HOME, 'rankings', 'fit.json')
function lineOf(st) {
  if (st.line === undefined) {
    const kept = readJson(FIT_FILE, null)
    if (kept?.key === st.key) st.line = kept.line
    else st.fitting ??= fit(st)
  }
  return st.line
}
async function fit(st) {
  const names = [...new Map(Object.values(lists().all).flatMap((l) => l.models ?? []).map((m) => [m.toLowerCase(), m])).values()]
  const xs = []
  const ys = []
  for (let i = 0; i < names.length; i += 50) {
    for (const m of names.slice(i, i + 50)) {
      const r = rawOf(m, st)
      if (r.overall !== undefined && r.n > 0) xs.push(r.mean), ys.push(r.overall)
    }
    await new Promise((done) => setImmediate(done))
    if (state !== st) return // the sources changed meanwhile: the new state fits its own
  }
  st.line = fitLine(xs, ys)
  st.memo.clear()
  writeJson(FIT_FILE, { key: st.key, line: st.line })
}
// resolves when the line for the sources as they are is made (tests; refreshRankings)
export const fitted = async () => {
  const st = engine()
  lineOf(st)
  await st.fitting
}

// What the sources say of a model: { src, kind, prior, guessed }. prior: a model BenchLM has is its score there;
// any other is the mean of its kinds put on BenchLM's scale by the line (clamped; the mean as it is with too few
// models to fit); one no source knows is the name guess (guessed).
function infoOf(model) {
  const st = engine()
  if (st.memo.has(model)) return st.memo.get(model)
  const r = rawOf(model, st)
  let prior = r.overall
  let guessed = false
  let provisional = false
  if (prior === undefined) {
    if (r.n > 0) {
      const line = lineOf(st)
      provisional = line === undefined
      prior = line ? clamp01(line.a * r.mean + line.b) : r.mean
    } else (prior = guess(model, familiesOf())), (guessed = true)
  }
  const info = { src: r.src, kind: r.kind, prior, guessed, provisional }
  if (!provisional) st.memo.set(model, info)
  return info
}

const nameOf = (m) => (typeof m === 'string' ? m : m.model)
const clamp01 = (x) => Math.max(0, Math.min(1, x))

// A model's prior over all the rankings: { score: 0..1, guessed } (guessed: no ranking knows it, so its name says)
// model: its name, or { provider, model }
export function priorOf(model) {
  const { prior, guessed } = infoOf(nameOf(model))
  return { score: prior, guessed }
}

// A model's score, 0..1: what the rankings say of it (the one category: every job)
export const categoryScore = (model) => infoOf(nameOf(model)).prior

// ---- Levels: Unrated, then Quick, Everyday, Build, Expert by the three boundaries (rangesOf). A model keeps the level
// it had unless it is more than 5 points past a boundary, so levels don't flicker as scores move; the last ones are
// kept in levels.json (with the boundaries they were made for: others, and they start again, the new ones exact).
const LEVEL_FILE = path.join(HOME, 'levels.json')
const LEVELS_V = 2 // 1 (per category, by name) is not read
let levels = null // { v, ranges: 'a,b,c', models: { 'provider/model' or 'model': level index } }
let dirty = false
const levelKey = (m) => (typeof m === 'string' ? m : `${m.provider}/${m.model}`)
export function levelIndex(model) {
  const { prior, guessed, provisional } = infoOf(nameOf(model))
  const bounds = rangesOf()
  levels ??= readJson(LEVEL_FILE, null)
  if (levels?.v !== LEVELS_V || levels.ranges !== String(bounds)) levels = { v: LEVELS_V, ranges: String(bounds), models: {} }
  const k = levelKey(model)
  const prev = levels.models[k]
  let l = 0 // Unrated
  if (!guessed) {
    const pts = prior * 100
    // lo and hi are level x's range in points; Quick has no floor, Expert no top
    const lo = (x) => (x <= 1 ? -Infinity : bounds[x - 2])
    const hi = (x) => (x === LEVELS.length - 1 ? Infinity : bounds[x - 1])
    l = 1
    while (l < LEVELS.length - 1 && Math.round(pts) >= hi(l)) l++
    if (Number.isInteger(prev) && prev !== l && prev !== 0 && pts >= lo(prev) - MARGIN && pts < hi(prev) + MARGIN) l = prev
  }
  if (prev !== l && !provisional) {
    levels.models[k] = l
    if (!dirty) (dirty = true), setImmediate(() => ((dirty = false), writeJson(LEVEL_FILE, levels)))
  }
  return l
}
export const levelOf = (model) => LEVELS[levelIndex(model)]
// Quick, or a model no ranking knows (Unrated) unless its name's guess says Build or better: one that gets the short tool
// list (HeartCode's own check: Nibedita has none; an unknown big model must not be trimmed like a small one)
export const isSmall = (model) => ((l) => l === 1 || (l === 0 && categoryScore(model) * 100 < rangesOf()[1]))(levelIndex(model))

// the models best first by their score (a free one before one within 0.05 of it)
// How fast each model really writes here (tokens a second, measured on every reply, kept in ~/.heart/speeds.json):
// between two models about as good, the faster goes first
const SPEED_FILE = path.join(HOME, 'speeds.json')
let speeds = null
let speedsDirty = false
export function noteSpeed(provider, model, tokens, ms) {
  if (!provider || !model || !(tokens > 20) || !(ms > 0)) return // a few tokens say nothing of its speed
  speeds ??= readJson(SPEED_FILE, {})
  const k = `${provider}/${model}`
  const tps = tokens / (ms / 1000)
  speeds[k] = Math.round(speeds[k] ? speeds[k] * 0.8 + tps * 0.2 : tps) // the recent replies count most
  if (!speedsDirty) (speedsDirty = true), setImmediate(() => ((speedsDirty = false), writeJson(SPEED_FILE, speeds)))
}
export const speedOf = (m) => (typeof m === 'string' ? 0 : ((speeds ??= readJson(SPEED_FILE, {}))[`${m.provider}/${m.model}`] ?? 0))

export function bestFirst(models) {
  const s = models.map((m) => ({ m, score: categoryScore(m), free: typeof m === 'string' ? false : freeOf(m.provider, m.model), tps: speedOf(m) }))
  s.sort((a, b) => b.score - a.score)
  for (let i = 0; i < s.length; ) {
    let j = i + 1
    while (j < s.length && s[i].score - s[j].score <= CLOSE) j++
    const g = s.slice(i, j).sort((a, b) => Number(b.free) - Number(a.free) || b.tps - a.tps)
    s.splice(i, j - i, ...g)
    i = j
  }
  return s.map((x) => x.m)
}

// What a model looks like to the sources, for showing: its points and level, the sources that know it, guessed, free
export function viewOf(t) {
  const info = infoOf(t.model)
  return {
    points: Math.round(info.prior * 100),
    level: levelOf(t),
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
  lineOf(engine()) // the line for what came, made now in the background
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
