// A command HeartCode runs can't stop HeartCode (src/guard.js): the dangerous forms are refused with a
// way to do it safely, a legit kill of a program the test started still works, and a SIGTERM from a
// command's script doesn't end HeartCode.
// SAFE BY DESIGN: these tests must never be able to hit anything outside their own processes, even if
// the guard is broken. So no broad command (pkill node, killall node, pkill -f heartcode) ever runs:
// those are checked by wouldStop() alone, which only looks (pgrep, ps), never kills. The commands that do
// run are scoped: HeartCode is started from a path with a unique word in it (pkill -f <that word>), in a
// process group of its own (kill 0 reaches only it), and the fake server it's a client of is this
// test's own child (lsof -ti:PORT | xargs kill).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { after, test } from 'node:test'
import { project, sleep, sh, resultsOf, answerOf, stream, FAKE, BIN } from './lib.mjs'
import { writeConfig } from './fake.mjs'

const FAKE_JS = path.join(path.dirname(new URL(import.meta.url).pathname), 'fake.mjs')
const REPO = path.dirname(path.dirname(BIN))
const WORD = `heartsentinel${process.pid}x${Date.now()}` // only this test's HeartCode has it on its command line
const LINK = path.join(fs.realpathSync(os.tmpdir()), WORD)
fs.symlinkSync(REPO, LINK, 'dir')
const kids = []
const spawnNode = (args, opts = {}) => {
  const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'ignore'], ...opts })
  kids.push(p)
  return p
}
after(() => {
  kids.forEach((p) => { try { p.kill('SIGKILL') } catch {} })
  for (const f of [LINK, REC, RECORDER]) fs.rmSync(f, { force: true })
})
// HeartCode's kill, pkill and killall send nothing here: they write the pids they'd signal to REC (HEART_KILL_BIN)
const REC = path.join(fs.realpathSync(os.tmpdir()), `${WORD}.rec`)
const RECORDER = path.join(fs.realpathSync(os.tmpdir()), `${WORD}-kill`)
fs.writeFileSync(RECORDER, `#!/bin/sh\necho "$@" >> '${REC}'\n`, { mode: 0o755 })
const recorded = () => (fs.existsSync(REC) ? fs.readFileSync(REC, 'utf8').split(/\s+/).filter((w) => /^\d+$/.test(w)).map(Number) : [])
const alive = (pid) => { try { return process.kill(pid, 0) } catch { return false } }

// the fake AI server as a program of its own (its pid and URL), scripted over HTTP
async function otherFake() {
  const p = spawnNode(['--input-type=module', '-e', `import { start } from ${JSON.stringify(FAKE_JS)}; const s = await start(); console.log(s.url + ' ' + s.root + ' ' + process.pid)`])
  const line = await new Promise((r) => p.stdout.once('data', (d) => r(String(d).trim())))
  const [url, root, pid] = line.split(' ')
  writeConfig(process.env.HEART_HOME, url) // HeartCode asks this one now
  const script = (replies) => fetch(`${root}/__script`, { method: 'POST', body: JSON.stringify(replies) })
  return { url, root, pid: Number(pid), port: Number(new URL(root).port), script }
}

// HeartCode headless, from the sentinel path, in a process group (and session) of its own
function run(task, cwd = project()) {
  return new Promise((done) => {
    const p = spawn(process.execPath, [path.join(LINK, 'bin', 'heartcode.js'), '-p', '-m', FAKE, ...stream, task], { cwd, env: { ...process.env, HEART_KILL_BIN: RECORDER }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    kids.push(p)
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    const t = setTimeout(() => p.kill('SIGKILL'), 40_000)
    p.on('close', (code) => (clearTimeout(t), done({ code, out, err })))
  })
}

test('broad kills (pkill node, killall node, pkill -f heartcode, kill -1) are seen as stopping HeartCode, without running anything', async () => {
  const { wouldStop } = await import('../src/guard.js')
  for (const cmd of ['pkill node', 'pkill -f node', 'killall node', 'kill -9 -1', 'kill 0', `kill ${process.pid}`, `kill -9 $PPID`])
    assert.match(wouldStop(cmd, process.cwd()), /^Not run: .*-sTCP:LISTEN/s, cmd)
  for (const cmd of ['ls -la', 'kill -l', 'pkill -f no-such-program-anywhere-31337']) assert.equal(wouldStop(cmd, process.cwd()), '', cmd)
})

test('commands that would stop HeartCode are refused with the safe way, and HeartCode finishes the task', async () => {
  const srv = await otherFake()
  await srv.script([sh(`pkill -f ${WORD}`), sh(`lsof -ti:${srv.port} | xargs kill -9`), sh('kill 0'), sh('kill $PPID'), { text: 'finished' }])
  const r = await run('Free the port')
  assert.equal(r.code, 0, r.err.slice(-300) + r.out.slice(-500))
  assert.equal(answerOf(r.out), 'finished')
  const res = resultsOf(r.out)
  assert.equal(res.filter((t) => /^Not run: /.test(t)).length, 4, res.join('\n---\n'))
  assert.ok(res.every((t) => /-sTCP:LISTEN/.test(t)), 'each refusal says how to do it safely')
  assert.ok(alive(srv.pid), 'the server on the port was not stopped either: nothing ran')
})

test("a kill of a program the test started goes to it alone: by pid, by name pattern, and a port's listener only (recorded, not sent)", async () => {
  const srv = await otherFake()
  fs.rmSync(REC, { force: true })
  const sleeper = spawnNode(['-e', 'setTimeout(()=>{}, 300000)'])
  const named = spawnNode(['-e', `setTimeout(()=>{}, 300000) // ${WORD}-named`])
  const web = spawnNode(['-e', "const s = require('http').createServer().listen(0, () => console.log(s.address().port))"])
  const port = await new Promise((r) => web.stdout.once('data', (d) => r(Number(String(d).trim()))))
  await srv.script([sh(`kill ${sleeper.pid}`), sh(`pkill -f ${WORD}-named`), sh(`lsof -ti:${port} -sTCP:LISTEN | xargs echo WOULD-KILL`), sh('command -v kill pkill xargs; type kill'), { text: 'stopped them' }])
  const r = await run('Stop my programs')
  assert.equal(r.code, 0, r.err.slice(-300) + r.out.slice(-500))
  assert.equal(answerOf(r.out), 'stopped them')
  assert.ok(!resultsOf(r.out).some((t) => /^Not run: /.test(t)), resultsOf(r.out).join('\n---\n'))
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => t.includes(`WOULD-KILL ${web.pid}`) && !new RegExp(`WOULD-KILL.*\\b(?!${web.pid}\\b)\\d+`).test(t)), 'the port lists its listener only: ' + res.join('\n---\n'))
  assert.deepEqual(recorded().sort(), [sleeper.pid, named.pid].sort(), `would have signalled: ${fs.existsSync(REC) ? fs.readFileSync(REC, 'utf8') : '(nothing)'} (sleeper ${sleeper.pid}, named ${named.pid}, web ${web.pid})\n` + res.join('\n---\n'))
})

test("a SIGTERM sent to HeartCode by a command's script is ignored once; a second one within 5 seconds ends it", async () => {
  const srv = await otherFake()
  // the script signals only a process whose command line has this test's word: never anything else
  const cwd = project({ 'hit.mjs': `import { execFileSync } from 'node:child_process'
let p = process.ppid, found = 0
for (let i = 0; i < 6 && p > 1; i++) {
  const [ppid, ...cmd] = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(p)], { encoding: 'utf8' }).trim().split(/\\s+/)
  if (cmd.join(' ').includes(${JSON.stringify(WORD)})) { found = p; break }
  p = Number(ppid)
}
if (!found) { console.log('HeartCode not found: nothing sent'); process.exit(1) }
for (let i = 0; i < Number(process.argv[2]); i++) { process.kill(found, 'SIGTERM'); await new Promise((r) => setTimeout(r, 200)) }
await new Promise((r) => setTimeout(r, 1000))
console.log('script done')
` })
  await srv.script([sh('node hit.mjs 1'), { text: 'still here' }])
  const once = await run('Run the script', cwd)
  assert.equal(once.code, 0, once.err.slice(-300) + once.out.slice(-500))
  assert.equal(answerOf(once.out), 'still here')
  assert.ok(resultsOf(once.out).some((t) => /script done/.test(t)), 'the command ran to its end')
  await srv.script([sh('node hit.mjs 2'), { text: 'not reached' }])
  const twice = await run('Run the script again', cwd)
  assert.equal(twice.code, 143, 'twice in a row is meant')
})
