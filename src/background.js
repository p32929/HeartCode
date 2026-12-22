// Every command run_command runs: started here, waited on for as long as the model chose, and if
// it's still running then, it carries on in the background (nothing ever blocks HeartCode); the
// background tool (and /background) reads what it printed since, waits on it, lists them, stops
// one. Each runs in its own process group, its output going to a file; all of them are stopped when
// HeartCode exits.
import { guarded } from './guard.js'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { HOME } from './config.js'
import { log } from './log.js'
import { killTree } from './spawn.js'

const DIR = path.join(HOME, 'outputs', 'background')
const jobs = new Map() // id → { id, command, root, pid, file, started, code, read, exited }
let made = 0

const plain = (t) => t.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n').replace(/\x1b|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x9b]/g, '')
const group = process.platform !== 'win32'
const kill = (job, sig) => killTree(job.pid, sig, group)

// Started (it runs on; waitFor waits on it).
export function startJob(root, command) {
  fs.mkdirSync(DIR, { recursive: true })
  const id = ++made
  const file = path.join(DIR, `${process.pid}-${id}.log`)
  const fd = fs.openSync(file, 'w')
  const safe = guarded(command, { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }) // it can't stop HeartCode (guard.js)
  const child = spawn(safe.command, { cwd: root, shell: true, detached: group, stdio: ['ignore', fd, fd], env: safe.env })
  fs.closeSync(fd)
  const job = { id, command, root, pid: child.pid, file, started: Date.now(), code: null, read: 0, exited: false, told: false }
  jobs.set(id, job)
  job.over = new Promise((r) => {
    const end = (code) => r(Object.assign(job, { code, exited: true, ended: Date.now() }))
    child.on('error', (e) => (fs.appendFileSync(file, `\n${e.message}\n`), end('error')))
    child.on('exit', (code, sig) => end(code ?? sig))
  })
  child.unref()
  keepLogs()
  log('background', `#${id} started: ${command} (pid ${child.pid})`)
  return job
}

// A command still running keeps its log however quiet it is: its log's time is set to now every hour, so the cleanup
// (snapstore.js: a log nothing wrote to for three days goes) leaves it. The cleanup once went by whether this
// HeartCode's process number was still in use, and another program's reuse of it kept a log for good.
let keeper = null
function keepLogs() {
  keeper ??= setInterval(() => {
    const live = [...jobs.values()].filter((j) => !j.exited)
    if (!live.length) return void (clearInterval(keeper), (keeper = null))
    const now = new Date()
    for (const j of live) try { fs.utimesSync(j.file, now, now) } catch {}
  }, 3_600_000)
  keeper.unref()
}

// Until it exits, `ms` pass or `signal` aborts, whichever comes first.
export function waitFor(job, ms, signal) {
  if (job.exited || signal?.aborted) return Promise.resolve()
  return new Promise((r) => {
    const done = () => (clearTimeout(t), signal?.removeEventListener('abort', done), r())
    const t = setTimeout(done, ms)
    job.over.then(done)
    signal?.addEventListener('abort', done, { once: true })
  })
}

// Output made smaller for the model: no escape codes, a progress line (\r) only as it ended, runs of
// the same line (digits aside: "retry 1", "retry 2") as one with (×N), no blank lines. A line that
// reads as an error is only joined with an exactly equal one, never dropped.
const BAD = /\b(error|exception|failed|fail|fatal|panic|traceback|assert\w*|cannot|not found|denied|ERR!)\b/i
export function shrink(text) {
  const out = []
  let n = 1
  let key = ''
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = plain(raw.slice(raw.lastIndexOf('\r') + 1) || raw.replace(/\r/g, '')).trimEnd()
    if (!line.trim()) continue
    const k = BAD.test(line) ? line : line.replace(/\d+/g, '#')
    if (k === key) out[out.length - 1] = `${line}  (×${++n})`
    else (out.push(line), (n = 1), (key = k))
  }
  return out.join('\n')
}

// Text longer than `most`: its start, the error lines of what's left out, and its end (the last part
// is what a command ends with); file: where all of it is.
export function headTail(text, most, file = '') {
  if (text.length <= most) return text
  const lines = text.split('\n')
  const take = (ls, room, fromEnd) => {
    const got = []
    for (const l of fromEnd ? [...ls].reverse() : ls) {
      if (room - l.length - 1 < 0 && got.length) break
      room -= l.length + 1
      got.push(l)
    }
    return fromEnd ? got.reverse() : got
  }
  const head = take(lines, most * 0.25)
  const end = take(lines.slice(head.length), most * 0.5, true)
  const mid = lines.slice(head.length, lines.length - end.length)
  const bad = take(mid.filter((l) => BAD.test(l)), most * 0.25)
  return `${head.join('\n')}\n[… ${mid.length} lines left out${bad.length ? '; the error lines among them follow' : ''}${file ? `; all of it: ${file}` : ''}]\n${bad.length ? bad.join('\n') + '\n[…]\n' : ''}${end.join('\n')}`
}

// What it printed since the last look, shrunk and cut to `most` characters.
export function newOutput(job, most = 4000) {
  let text = ''
  try {
    const all = fs.readFileSync(job.file)
    text = shrink(all.subarray(job.read).toString('utf8'))
    job.read = all.length
  } catch {}
  return headTail(text, most, job.file)
}

// Its last `n` lines, read from the end of its file (a long log isn't read whole).
export function tailLines(job, n) {
  let text = ''
  try {
    const fd = fs.openSync(job.file, 'r')
    const size = fs.fstatSync(fd).size
    const len = Math.min(size, 64 * 1024)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, size - len)
    fs.closeSync(fd)
    text = plain(buf.toString('utf8'))
  } catch {}
  return text.split('\n').filter((l, i, all) => l.trim() || i < all.length - 1).slice(-n)
}

export const listJobs = (root) => [...jobs.values()].filter((j) => !root || j.root === root)
export const getJob = (id) => jobs.get(Number(String(id).replace(/^#/, '')))
// what a command left running has no exit to wait for: it's looked at (gone: marked so)
const settle = (j) => j.left && !j.exited && !kill(j, 0) && Object.assign(j, { exited: true, code: 'gone', ended: Date.now() })
export const runningJobs = (root) => listJobs(root).filter((j) => (settle(j), !j.exited))

export function stopJob(job) {
  if (job.exited) return false
  kill(job, 'SIGTERM')
  setTimeout(() => kill(job, 'SIGKILL'), 2000).unref()
  if (job.left) Object.assign(job, { exited: true, code: 'SIGTERM', ended: Date.now() }) // what a command left running: its shell's exit was long ago, so marked here
  log('background', `#${job.id} stopped: ${job.command}`)
  return true
}

// A command that ended but left processes running (`server &`, `nohup … &`): they're kept, as this
// background command (listed, stoppable, stopped when HeartCode exits), not killed — killing them
// left a model starting server after server. True when there were some.
export function keepLeftovers(job) {
  if (!job.exited || !group || !kill(job, 0)) return false
  Object.assign(job, { exited: false, code: null, left: true })
  log('background', `#${job.id} left processes running: kept (${job.command})`)
  return true
}

// Stopped (if it still runs) and taken off the list; its log file stays.
export function removeJob(job) {
  stopJob(job)
  jobs.delete(job.id)
  log('background', `#${job.id} removed: ${job.command}`)
}

// The ones that ended since they were last told about (for the model's next step).
export function newlyEnded(root) {
  const out = listJobs(root).filter((j) => j.exited && !j.told)
  for (const j of out) j.told = true
  return out
}

export const jobLine = (j) => `#${j.id} ${j.command} · ${j.exited ? `exited with ${j.code}` : 'running'} · ${ago(j)} · output: ${j.file}`
export const ago = (j) => {
  const s = Math.round(((j.ended ?? Date.now()) - j.started) / 1000)
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 360) / 10}h`
}

// Nothing outlives HeartCode.
process.on('exit', () => {
  for (const j of jobs.values()) if (!j.exited) kill(j, 'SIGTERM')
})
