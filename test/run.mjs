#!/usr/bin/env node
// HeartCode's tests, for real, but with no real model: HeartCode itself is run (headless, and in full screen
// on a pseudo-terminal with keys typed and the screen read) against a scripted fake AI server (test/fake.mjs,
// an OpenAI-compatible one on a free port: each test file starts its own and writes the provider config for
// it into its own sandbox). A test scripts the replies and then checks what is on disk, in the events, and
// in what HeartCode sent (the fake records every request). Nothing leaves this machine, nothing is slow.
// The only addresses besides the fake: a closed port (a model that is down).
//
//   npm test                         everything: the test files run at the same time, each in its own sandbox
//   npm test -- --only tui           only the test files whose name has "tui" (--name: only matching tests)
//   npm test -- --keep               keep the sandbox folder afterwards (to look at its logs)
//   node test/fake.mjs               the fake server by hand: prints its URL (the old free providers: test/free_apis.txt)
//
// Safety: every file runs in a fresh sandbox folder. HeartCode's folder (HEART_HOME), the home folder
// (HOME, so "~" too) and the logs point into it; your ~/.heart is never read, and is checked to be unchanged
// at the end.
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

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'heartcode-test-'))
const only = flag('--only')
const name = flag('--name') // only the tests whose name matches
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.mjs') && (!only || f.includes(only))).sort()
console.log(`\nHeartCode tests · a scripted fake AI server, ${files.length} file${files.length === 1 ? '' : 's'} at once · sandbox: ${ROOT}\n`)
const t0 = Date.now()

// one node --test per file, all at once: each in its own sandbox (its HEART_HOME, HOME, logs, projects), with its own fake server
const run = (f, i) => new Promise((done) => {
  const start = Date.now()
  const dir = path.join(ROOT, `f${i}`)
  const HOME = path.join(dir, 'heart')
  const USER = path.join(dir, 'home')
  for (const d of [HOME, USER, path.join(dir, 'logs'), path.join(dir, 'projects')]) fs.mkdirSync(d, { recursive: true })
  // no test ever sends a real signal from a model's command: HeartCode's kill, pkill and killall write what they'd stop here
  const rec = path.join(dir, 'kill-recorder')
  fs.writeFileSync(rec, `#!/bin/sh\necho "$@" >> '${path.join(dir, 'kills.txt')}'\n`, { mode: 0o755 })
  const env = { ...process.env, HEART_KILL_BIN: rec, HEART_HOME: HOME, HOME: USER, USERPROFILE: USER, HEART_LOGS: path.join(dir, 'logs'), HEART_TEST_ROOT: dir, FORCE_COLOR: '0', HEART_NO_BROWSER: '1', HEART_NO_PRICES: '1', HEART_RETRY_SCALE: '0.02', HEART_SNAP_TEMP: '1', HEART_NO_TIDY: '1' } // HEART_SNAP_TEMP: the sandbox is in the temp folder, where nothing is snapshotted otherwise
  for (const k of ['HEART_LOG', 'HEART_LOG_DIR', 'HEART_BASE_URL', 'HEART_MODEL', 'HEART_API_KEY', 'OPENAI_API_KEY', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) delete env[k]
  const p = spawn(process.execPath, ['--test', '--test-timeout=120000', '--test-reporter=spec', ...(name ? [`--test-name-pattern=${name}`] : []), path.join(DIR, f)], { cwd: path.join(dir, 'projects'), env })
  let out = ''
  p.stdout.on('data', (d) => (out += d))
  p.stderr.on('data', (d) => (out += d))
  p.on('close', (c) => done({ f, code: c ?? 1, out, secs: (Date.now() - start) / 1000 }))
})
// the speed file measures time: it runs alone, after the others (busy neighbours would blur it)
const speed = files.filter((f) => /speed/.test(f))
const results = await Promise.all(files.filter((f) => !speed.includes(f)).map((f) => run(f, files.indexOf(f))))
for (const f of speed) results.push(await run(f, files.indexOf(f)))
let pass = 0
let fail = 0
let skipped = 0
for (const r of results) {
  console.log(`━━ ${r.f} · ${r.secs.toFixed(1)} s ${'━'.repeat(Math.max(2, 60 - r.f.length))}\n${r.out.trimEnd()}\n`)
  const n = (k) => Number(new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(r.out)?.[1] ?? 0)
  pass += n('pass')
  fail += n('fail')
  skipped += n('skipped')
}
const code = results.some((r) => r.code) ? 1 : 0
console.log(`Tests: ${pass} passed, ${fail} failed, ${skipped} skipped · ${((Date.now() - t0) / 1000).toFixed(1)} s`)

// --- after: your settings untouched, no crash logged ---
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
    else if (e.name.endsWith('.log') && f.includes(`${path.sep}logs${path.sep}`)) for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l.includes('[crash]')) crashed.push(l.slice(0, 400))
  }
}
walk(ROOT)
if (crashed.length) {
  console.error(`\n✗ HeartCode logged ${crashed.length} crash(es) of its own during the tests:\n${crashed.slice(0, 10).map((l) => `  ${l}`).join('\n')}`)
  bad = 1
} else console.log('✓ No crash logged')
if (args.includes('--keep')) console.log(`The sandbox is kept: ${ROOT}`)
else fs.rmSync(ROOT, { recursive: true, force: true })
process.exit(bad)
