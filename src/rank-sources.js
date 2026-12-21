// Where the model scores come from, all free and keyless (LMArena and models.dev are in rankings.js):
//   Terminal-Bench (agents on terminal tasks), Aider's polyglot leaderboard, BigCodeBench, SWE-bench
//   Verified, EQ-Bench 3 and its creative writing list, Epoch AI's Capabilities Index, BenchLM.
// Each is kept in ~/.heart/rankings/<source>.json (what it gave, when, and how the last try went) and
// fetched again when a day old; a failed fetch keeps the old data. Ported from Nibedita's internal/rank
// (sources.go, sources2.go). Artificial Analysis (needs a key) is not used.
import fs from 'node:fs'
import path from 'node:path'
import { HOME } from './config.js'
import { log } from './log.js'
import { readParquet } from './parquet.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { words } from './rank-match.js'

export const DAY = 24 * 3600_000
const V = 1 // an older file is fetched again
const RETRY = 3600_000 // after a failure, not asked again for an hour
const DIR = path.join(HOME, 'rankings')
const file = (key) => path.join(DIR, `${key}.json`)

export const TITLES = { arena: 'LMArena', tb: 'Terminal-Bench', aider: 'Aider polyglot', bcb: 'BigCodeBench', swe: 'SWE-bench', eq: 'EQ-Bench', epoch: 'Epoch AI', benchlm: 'BenchLM', dev: 'models.dev' }
// the keys fetched here, in the order they are listed
export const KEYS = ['tb', 'aider', 'bcb', 'swe', 'eq', 'epoch', 'benchlm']

const URLS = {
  tbList: 'https://api.github.com/repos/harbor-framework/terminal-bench/contents/leaderboard/submissions',
  tbRaw: 'https://raw.githubusercontent.com/harbor-framework/terminal-bench/main/leaderboard/submissions/',
  aider: 'https://raw.githubusercontent.com/Aider-AI/aider/main/aider/website/_data/polyglot_leaderboard.yml',
  bcb: 'https://huggingface.co/api/datasets/bigcode/bigcodebench-results/parquet',
  swe: 'https://raw.githubusercontent.com/SWE-bench/swe-bench.github.io/master/data/leaderboards.json',
  sweHF: 'https://huggingface.co/api/datasets/SWE-bench/SWE-bench_Verified/leaderboard',
  eq3: 'https://eqbench.com/eqbench3.js',
  eqCW: 'https://eqbench.com/creative_writing.js',
  epoch: 'https://epoch.ai/data/eci_scores.csv',
  benchlm: 'https://benchlm.ai/data/leaderboard.json',
}

// ---- lists: a ranking as { names, pct, kinds }, pct 0..1 (1 the best)

// names ranked by val (higher is better) as percentiles; models with the same value share theirs
export function newList(names, vals, kinds) {
  const n = names.length
  const order = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b])
  const pct = new Array(n)
  for (let i = 0; i < n; ) {
    let j = i
    while (j < n && vals[order[j]] === vals[order[i]]) j++
    const p = (i + (j - i - 1) / 2) / Math.max(n - 1, 1) // below it: i; the equal ones share the middle
    for (let k = i; k < j; k++) pct[order[k]] = p
    i = j
  }
  return { names, pct, kinds }
}

// Entries ({ names: [shown name, aliases…], val }) as one list: the best of those with the same first name
// (as words) counts; the other names are aliases that share the model's place.
function listOf(es, kinds) {
  const names = []
  const vals = []
  const at = new Map()
  const alias = new Map()
  for (const e of es) {
    if (!e.names.length || !String(e.names[0]).trim()) continue
    const k = words(e.names[0]).join(' ') || e.names[0].toLowerCase()
    let i = at.get(k)
    if (i === undefined) {
      i = names.length
      at.set(k, i)
      names.push(e.names[0])
      vals.push(e.val)
    } else if (e.val > vals[i]) vals[i] = e.val
    for (const a of e.names.slice(1)) if (a && a.toLowerCase() !== names[i].toLowerCase()) (alias.get(i) ?? alias.set(i, []).get(i)).push(a)
  }
  if (!names.length) return null
  const l = newList(names, vals, kinds)
  for (const [i, as] of alias) for (const a of as) l.names.push(a), l.pct.push(l.pct[i])
  return l
}
const one = (l) => {
  if (!l) throw new Error('no model with a score in it')
  return [l]
}

// ---- small parsers

// A CSV as rows of cells (quotes, doubled quotes, newlines in a quoted cell)
export function csv(text) {
  const rows = []
  let row = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') text[i + 1] === '"' ? (cell += '"', i++) : (q = false)
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') row.push(cell), (cell = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.length > 1 || row[0] !== '') rows.push(row)
  return rows
}
const col = (head, name) => head.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase())

// The polyglot leaderboard's runs: its model and pass_rate_2 (the share of the exercises solved within two
// tries). ponytail: reads just those two keys of the YAML's flat list of runs, not YAML; a nested form would need a parser.
export function parseAider(text) {
  const es = []
  let run = null
  const end = () => run?.model && run.pass !== undefined && es.push({ names: [run.model], val: run.pass })
  const plain = (v) => v.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2')
  for (const line of text.split(/\r?\n/)) {
    if (/^-\s/.test(line)) (end(), (run = {}))
    const m = /^(?:-\s+|\s+)(model|pass_rate_2):\s*(.*)$/.exec(line)
    if (!m || !run) continue
    if (m[1] === 'model') run.model = plain(m[2])
    else if (plain(m[2]) !== '' && plain(m[2]) !== 'null' && Number.isFinite(Number(plain(m[2])))) run.pass = Number(plain(m[2]))
  }
  end()
  if (!es.length) throw new Error('no run with pass_rate_2 in it')
  return listOf(es, ['coding'])
}

// BigCodeBench's rows: pass@1 on its complete tasks (the instruct column is empty for half the models)
export const parseBCB = (buf) => readParquet(buf, ['model', 'complete']).filter((r) => r.model && typeof r.complete === 'number').map((r) => ({ names: [r.model], val: r.complete }))

// swebench.com's Verified board: agent and model systems, each named by its model where the data says one
// ("Model: claude-opus-4-5" in its tags, or its model_display). A system with several models, or an undisclosed one, is left out.
export function parseSWEBench(text) {
  const board = JSON.parse(text).leaderboards?.find((b) => b.name === 'Verified')
  if (!board) throw new Error('no Verified board in it')
  const es = []
  for (const r of board.results ?? []) {
    if (typeof r.resolved !== 'number') continue
    const tagged = (r.tags ?? []).filter((t) => t.startsWith('Model: ')).map((t) => t.slice(7).trim())
    const disp = String(r.model_display ?? '').trim()
    if (tagged.length > 1 || /^(multiple|undisclosed)$/i.test(disp)) continue
    if (tagged.length === 1) es.push({ names: [tagged[0], disp], val: r.resolved })
    else if (disp) es.push({ names: [disp], val: r.resolved })
  }
  return es
}
// Hugging Face's leaderboard of the benchmark: model cards that report a score, each with its model's id
export const parseSWEHF = (text) => JSON.parse(text).filter((r) => typeof r.value === 'number' && r.modelId).map((r) => ({ names: [r.modelId], val: r.value }))

// The CSV a page of eqbench.com keeps in a template string in its script (leaderboardData… = `model_name,...`),
// by the column col. A leading * marks a small model.
export function parseEQ(text, column) {
  let i = text.indexOf('leaderboardData')
  if (i < 0) throw new Error('no leaderboard data in the script')
  i = text.indexOf('`', i)
  const j = text.indexOf('`', i + 1)
  if (i < 0 || j < 0) throw new Error('the leaderboard data is not where it was')
  const rows = csv(text.slice(i + 1, j).trim())
  const name = Math.max(col(rows[0], 'model_name'), col(rows[0], 'model'))
  const val = col(rows[0], column)
  if (rows.length < 2 || name < 0 || val < 0) throw new Error(`no ${column} column`)
  return rows.slice(1).filter((r) => r.length > Math.max(name, val) && r[val].trim() !== '' && Number.isFinite(Number(r[val]))).map((r) => ({ names: [r[name].trim().replace(/^\*/, '')], val: Number(r[val]) }))
}

// The Epoch Capabilities Index: one general score ("eci") for each model, by its display name and its model name
export function parseEpoch(text) {
  const rows = csv(text)
  if (rows.length < 2) throw new Error('not a table')
  const [disp, model, eci] = [col(rows[0], 'Display name'), col(rows[0], 'Model'), col(rows[0], 'eci')]
  if (eci < 0 || (disp < 0 && model < 0)) throw new Error('no eci column')
  const es = []
  for (const r of rows.slice(1)) {
    const v = Number(r[eci])
    if (r[eci] === undefined || r[eci].trim() === '' || !Number.isFinite(v)) continue
    es.push({ names: [disp, model].filter((c) => c >= 0 && r[c]?.trim()).map((c) => r[c].trim()), val: v })
  }
  return es
}

// BenchLM: one overall score (0 to 100) for each model, kept as is as a list of the 'overall' kind (0..1, not
// percentiles; see rankings.js infoOf), each model by its name, slug and key (the first row with a name keeps it)
export function parseBenchLM(text) {
  const d = JSON.parse(text)
  const l = { names: [], pct: [], kinds: ['overall'] }
  for (const r of Array.isArray(d.items) ? d.items : []) {
    if (!r?.model || typeof r.displayScore !== 'number') continue
    const v = Math.min(Math.max(r.displayScore / 100, 0), 1)
    for (const n of [r.model, r.slug, r.canonicalModelKey]) if (n && !l.names.includes(n)) (l.names.push(n), l.pct.push(v))
  }
  if (!l.names.length) throw new Error('no model with a score in it')
  return [l]
}

// ---- fetching

async function get(url, { headers, signal, text = true } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': 'heartcode', ...headers }, signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return text ? res.text() : Buffer.from(await res.arrayBuffer())
}

// each of the parts run side by side; one that fails is said in `failed`, all failing throws
async function parts(named) {
  const done = await Promise.allSettled(named.map(([, f]) => f()))
  const lists = done.flatMap((d) => (d.status === 'fulfilled' ? d.value : []))
  const failed = done.flatMap((d, i) => (d.status === 'rejected' ? [`${named[i][0]}: ${d.reason?.message ?? d.reason}`] : [])).join('; ')
  if (!lists.length) throw new Error(failed)
  return { lists, failed }
}

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

async function fetchTB(signal) {
  const files = JSON.parse(await get(URLS.tbList, { headers: { accept: 'application/vnd.github+json' }, signal }))
  const names = files.map((f) => f.name).filter((n) => n.endsWith('.json'))
  const subs = new Array(names.length).fill(null)
  let next = 0
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let i = next++; i < names.length; i = next++) {
        try {
          const s = JSON.parse(await get(URLS.tbRaw + encodeURIComponent(names[i]), { signal }))
          if (s.metadata?.model_display?.label) subs[i] = s
        } catch {}
      }
    }),
  )
  // The best accuracy for each model, by its label ("Fable 5"). Its file's name without the date, agent and
  // effort ("anthropic-claude-fable-5") is another name for it, as a ranking's entry may be either.
  const es = []
  subs.forEach((s, i) => {
    if (!s) return
    let name = names[i].replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.json$/, '')
    for (const x of [slug(s.metadata.agent_display?.label), slug(s.metadata.reasoning_effort)]) if (x && name.endsWith(`-${x}`)) name = name.slice(0, -x.length - 1)
    es.push({ names: [s.metadata.model_display.label, name], val: Number(s.metrics?.accuracy) || 0 })
  })
  if (!es.length) throw new Error('no submission could be read')
  return { lists: [listOf(es, ['coding', 'agentic'])] }
}

async function fetchAider(signal) {
  return { lists: [parseAider(await get(URLS.aider, { signal }))] }
}

async function fetchBCB(signal) {
  // {"default": {"train": [url, ...]}}: the files of its one table
  const tables = JSON.parse(await get(URLS.bcb, { signal }))
  const files = Object.values(tables).flatMap((splits) => Object.values(splits).flat())
  if (!files.length) throw new Error("no file in the dataset's list")
  const es = []
  for (const u of files) es.push(...parseBCB(await get(u, { signal, text: false })))
  return { lists: one(listOf(es, ['coding'])) }
}

async function fetchSWE(signal) {
  // both are one list: a model is in whichever knows it, the better score counting
  const es = []
  const done = await Promise.allSettled([get(URLS.swe, { signal }).then(parseSWEBench), get(URLS.sweHF, { signal }).then(parseSWEHF)])
  const names = ['swebench.com', 'Hugging Face']
  const failed = []
  done.forEach((d, i) => (d.status === 'fulfilled' ? es.push(...d.value) : failed.push(`${names[i]}: ${d.reason?.message ?? d.reason}`)))
  const l = listOf(es, ['coding', 'agentic'])
  if (!l) throw new Error(failed.join('; '))
  return { lists: [l], failed: failed.join('; ') }
}

const board = (url, column, signal) => async () => one(listOf(parseEQ(await get(url, { signal }), column), ['writing']))
const fetchEQ = (signal) =>
  parts([
    ['EQ-Bench 3', board(URLS.eq3, 'elo_norm', signal)],
    ['creative writing', board(URLS.eqCW, 'elo_score', signal)],
  ])

async function fetchEpoch(signal) {
  return { lists: one(listOf(parseEpoch(await get(URLS.epoch, { signal })), ['general'])) }
}

const fetchBenchLM = async (signal) => ({ lists: parseBenchLM(await get(URLS.benchlm, { signal })) })

const FETCH = { tb: fetchTB, aider: fetchAider, bcb: fetchBCB, swe: fetchSWE, eq: fetchEQ, epoch: fetchEpoch, benchlm: fetchBenchLM }

// ---- what is kept

const seen = new Map() // key → { at: 'mtime:size', s } read again only when the file changed
function kept(key) {
  const st = fs.statSync(file(key), { throwIfNoEntry: false })
  const at = st ? `${st.mtimeMs}:${st.size}` : ''
  if (seen.get(key)?.at !== at) {
    let s = null
    try {
      s = st ? JSON.parse(fs.readFileSync(file(key), 'utf8')) : null
    } catch {}
    seen.set(key, { at, s: s?.v === V && !(key === 'benchlm' && s.lists?.every((l) => l.kinds?.includes('overall')) === false) ? s : null }) // BenchLM's first form (percentile lists) is fetched again
  }
  return seen.get(key).s
}
function keep(key, s) {
  try {
    fs.mkdirSync(DIR, { recursive: true })
    fs.writeFileSync(file(key), JSON.stringify({ v: V, ...s }), { mode: 0o600 })
  } catch (e) {
    log('fit', `ranking source ${key} not kept: ${e.message}`)
  }
}

export const entriesOf = (lists) => new Set((lists ?? []).flatMap((l) => l.names.map((n) => n.toLowerCase()))).size

// where each kept file stands (changes when one is fetched again)
export const sourcesStamp = () => KEYS.map((key) => (kept(key), seen.get(key).at)).join(',')

// What each source gave, from the files (no network): [{ key, lists }]
export const keptSources = () => KEYS.flatMap((key) => ((s) => (s?.lists?.length ? [{ key, lists: s.lists }] : []))(kept(key)))

// How each went: { key, title, ok (its data is in use), at (when it was fetched), entries, err (why the last try failed, or a part that did) }
export function sourceStatus() {
  return KEYS.map((key) => {
    const s = kept(key)
    return { key, title: TITLES[key], ok: Boolean(s?.lists?.length), at: s?.at || undefined, entries: entriesOf(s?.lists), err: s?.err || s?.failed || undefined }
  })
}

// Fetches each source that has nothing from the last day (force: all), side by side, and keeps what came. A source that
// fails keeps its older data and says why. Never throws.
let running = null
export function refreshSources({ force = false, signal } = {}) {
  running ??= (async () => {
    const now = Date.now()
    await Promise.all(
      KEYS.map(async (key) => {
        const old = kept(key)
        if (!force && old?.at && now - old.at < DAY) return
        if (!force && old?.tried && now - old.tried < RETRY && old.err) return
        try {
          const got = await FETCH[key](signal)
          keep(key, { at: Date.now(), lists: got.lists, failed: got.failed || undefined })
          log('fit', `ranking source ${key}: ${entriesOf(got.lists)} models${got.failed ? ` (${got.failed})` : ''}`)
        } catch (e) {
          if (signal?.aborted) return
          log('fit', `ranking source ${key} not fetched: ${e.message}`)
          keep(key, { at: old?.at ?? 0, lists: old?.lists, tried: Date.now(), err: e.message })
        }
      }),
    )
  })().finally(() => (running = null))
  return running
}
