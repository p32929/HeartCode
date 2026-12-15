#!/usr/bin/env node
// HeartCode's tests, for real: HeartCode itself is run (headless, and in full screen on a pseudo-
// terminal with keys typed and the screen read), and the model tests send real requests. Nothing is
// mocked. The models are free providers that need no key (built in here, never added to your settings),
// the ones that fail today included, plus two that always fail (a dead address, a model that doesn't
// exist), so failing models are tested for real too.
//
//   npm test                         everything, on the free providers
//   npm test -- --model groq/qwen/qwen3.8-27b   also one of your own models (its provider and key copied in)
//   npm test -- --ui                 no model: everything that works without one
//   npm test -- --only tui           only the test files whose name has "tui" (--name: only matching tests)
//   npm test -- --keep               keep the sandbox folder afterwards (to look at its logs)
//
// Safety: everything runs in a fresh sandbox folder. HeartCode's folder (HEART_HOME), the home folder
// (HOME, so "~" too) and the logs point into it; your ~/.heart is only read (with --model) and is checked
// to be unchanged at the end.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? (args[i + 1] ?? '') : null
}
const REAL = path.resolve(process.env.HEART_REAL_HOME || path.join(os.homedir(), '.heart'))
const realConfig = path.join(REAL, 'config.json')
const read = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'))
  } catch {
    return d
  }
}
const cfg = read(realConfig, { providers: {} })

// --- the free providers (no key needed), and two that always fail ---
export const FREE = {
  apiaifree: ['https://api.apiaifree.com/v1', ['free-ai']],
  apillmfree: ['https://api.apillmfree.com/v1', ['free-ai']],
  freekeyaiapi: ['https://api.freekeyaiapi.com/v1', ['free-ai']],
  flm: ['https://flm.stonech.at/v1', ['auto']],
  vireonix: ['https://vireonix.ai/v1', ['auto']],
  blockrun: ['https://blockrun.ai/api/v1', ['nvidia/nemotron-3.5-lightning', 'nvidia/nemotron-3-super-120b']],
  grexlabs: ['https://www.grexlabs.in/api/v1', ['nvidia/nemotron-3-ultra-550b:free', 'inclusionai/ling-3.2-flash:free', 'no-such-model-for-tests']], // the last: a model it doesn't have (a real failure)
  murakumo: ['https://api.murakumo.cloud/v1', ['murakumo/free']],
  ovh: ['https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', ['Qwen3.6-27B']],
  dead: ['http://127.0.0.1:9/v1', ['kimi-k3.1-pro']], // nothing listens there: a model that's down (named like a strong one, so it's tried first)
}
const id = (t) => `${t.provider}/${t.model}`
let model = args.includes('--ui') ? '' : flag('--model') || ''
if (model) {
  const [p] = model.split('/')
  if (!cfg.providers?.[p]) {
    console.error(`No provider "${p}" in your settings: ${Object.keys(cfg.providers ?? {}).join(', ') || '(none)'}`)
    process.exit(2)
  }
}

// --- the sandbox ---
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'heartcode-test-'))
const HOME = path.join(ROOT, 'heart')
const USER = path.join(ROOT, 'home')
const LOGS = path.join(ROOT, 'logs')
for (const d of [HOME, USER, LOGS, path.join(ROOT, 'projects')]) fs.mkdirSync(d, { recursive: true })
// the sandbox's settings: the free providers (and your model when asked: its provider and key only), every
// log on (a crash anywhere is caught), nothing that reaches you (no sound, popup, Telegram, update check)
const list = Object.entries(FREE).flatMap(([provider, [, models]]) => models.map((m) => ({ provider, model: m })))
const sand = {
  providers: Object.fromEntries(Object.entries(FREE).map(([n, [baseUrl]]) => [n, { baseUrl }])),
  provider: list[0].provider,
  model: list[0].model,
  rotation: { then: list.slice(1) },
  logs: Object.fromEntries(['tools', 'models', 'agent', 'errors', 'conversation', 'debug', 'requests'].map((k) => [k, true])),
  alerts: { sound: false, popup: false },
  updateCheck: false,
  replyStart: 60,
}
if (model) {
  const [p, ...m] = model.split('/')
  sand.providers[p] = { baseUrl: cfg.providers[p].baseUrl, ...(cfg.providers[p].apiKey && { apiKey: cfg.providers[p].apiKey }) }
  sand.rotation.then.unshift({ provider: p, model: m.join('/') })
}
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify(sand, null, 2))
// models.dev and the rankings, when you have them (read only): saves fetching them again
for (const f of ['prices.json', 'rankings.json']) if (fs.existsSync(path.join(REAL, f))) fs.copyFileSync(path.join(REAL, f), path.join(HOME, f))
if (fs.existsSync(path.join(REAL, 'rankings'))) fs.cpSync(path.join(REAL, 'rankings'), path.join(HOME, 'rankings'), { recursive: true })

// the model the tests pin when they need one that answers: the first free one answering right now (free
// providers come and go: out of capacity, rate-limited, down)
let fast = ''
if (!args.includes('--ui')) {
  for (const [p, m] of [['apillmfree', 'free-ai'], ['freekeyaiapi', 'free-ai'], ['apiaifree', 'free-ai'], ['grexlabs', 'inclusionai/ling-3.2-flash:free'], ['blockrun', 'nvidia/nemotron-3.5-lightning'], ['vireonix', 'auto'], ['flm', 'auto']]) {
    try {
      const r = await fetch(`${FREE[p][0]}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m, messages: [{ role: 'user', content: 'Reply with just the word OK.' }] }), signal: AbortSignal.timeout(20_000) })
      if (r.ok && /ok/i.test((await r.json()).choices?.[0]?.message?.content ?? '')) {
        fast = `${p}/${m}`
        break
      }
    } catch {}
  }
  console.log(fast ? `A free model answering now: ${fast}` : 'No free model answers right now: the tests that need one will fail')
}

// your ~/.heart as it is now, to check it's untouched at the end
const fingerprint = () => {
  const out = {}
  if (!fs.existsSync(REAL)) return out
  for (const f of fs.readdirSync(REAL)) {
    const p = path.join(REAL, f)
    const st = fs.statSync(p)
    out[f] = st.isFile() ? crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex') : `dir:${st.mtimeMs}`
  }
  return out
}
const before = fingerprint()

const only = flag('--only')
const name = flag('--name') // only the tests whose name matches
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.mjs') && (!only || f.includes(only))).sort().map((f) => path.join(DIR, f))
console.log(`\nHeartCode tests · ${args.includes('--ui') ? 'no model (the model tests are skipped)' : `the free providers${model ? ` and ${model}` : ''}`} · sandbox: ${ROOT}\n`)
const env = { ...process.env, HEART_HOME: HOME, HOME: USER, USERPROFILE: USER, HEART_LOGS: LOGS, HEART_TEST_ROOT: ROOT, HEART_TEST_MODELS: args.includes('--ui') ? '' : '1', HEART_TEST_FAST: fast, FORCE_COLOR: '0', HEART_NO_BROWSER: '1' }
for (const k of ['HEART_LOG', 'HEART_LOG_DIR', 'HEART_BASE_URL', 'HEART_MODEL', 'HEART_API_KEY', 'OPENAI_API_KEY', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) delete env[k]
const code = await new Promise((done) => {
  const p = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=180000', '--test-reporter=spec', ...(name ? [`--test-name-pattern=${name}`] : []), ...files], { cwd: path.join(ROOT, 'projects'), env, stdio: 'inherit' })
  p.on('close', (c) => done(c ?? 1))
})

// --- after: your settings untouched, no crash logged ---
// (a HeartCode of yours that's open meanwhile writes its history, tabs and sessions itself: those are
// only said; config.json changed, or anything gone, fails the run)
const after = fingerprint()
let bad = code
const gone = Object.keys(before).filter((f) => !(f in after))
const changed = Object.keys(before).filter((f) => f in after && before[f] !== after[f])
if (gone.length || changed.includes('config.json')) {
  console.error(`\n✗ Your ~/.heart was changed during the tests (it must not be): ${[...gone.map((f) => `${f} (gone)`), ...(changed.includes('config.json') ? ['config.json'] : [])].join(', ')}`)
  bad = 1
} else console.log(`\n✓ Your ~/.heart settings are unchanged${changed.length ? ` (changed meanwhile, by a HeartCode you have open: ${changed.join(', ')})` : ''}`)
const crashed = []
const walk = (d) => {
  for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
    const f = path.join(d, e.name)
    if (e.isDirectory()) walk(f)
    else if (e.name.endsWith('.log')) for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l.includes('[crash]')) crashed.push(l.slice(0, 400))
  }
}
walk(LOGS)
if (crashed.length) {
  console.error(`\n✗ HeartCode logged ${crashed.length} crash(es) of its own during the tests:\n${crashed.slice(0, 10).map((l) => `  ${l}`).join('\n')}`)
  bad = 1
} else console.log('✓ No crash logged')
if (args.includes('--keep')) console.log(`The sandbox is kept: ${ROOT}`)
else fs.rmSync(ROOT, { recursive: true, force: true })
process.exit(bad)
