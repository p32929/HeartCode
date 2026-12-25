// The snapshots kept for /rewind, kept small: what isn't saved (a cheap model's decision, a program's run, a temp
// folder) and the cleanup (git's leftovers, deleted sessions, packing, what's newly left out, the locks, the
// settings page's endpoints). src/snapshots.js and src/snapstore.js for real, on real git repos in the sandbox.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import { fake, project, heart, started, sleep, KEY, FAKE, manual, fresh, sh, pty, json } from './lib.mjs'

const HOME = process.env.HEART_HOME
const { snapshot, restore, snapshotOf, shadowDir, forget, adopt, haveGit, keepInSnapshots, parseDecision, cleanSoon } = await import('../src/snapshots.js')
const { clean, sizes, lock, sweep, isTemp, readInfo, writeInfo } = await import('../src/snapstore.js')
const skip = !haveGit() && 'needs git'
const git = (dir, ...a) => execFileSync('git', ['--git-dir', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const has = (dir, id) => {
  try {
    return git(dir, 'cat-file', '-e', id), true
  } catch {
    return false
  }
}
const du = (p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + du(path.join(p, f)), 0) : fs.statSync(p).size)
const put = (dir, f, data) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), data))
// a session's file, where sessions.js keeps it: the cleanup keeps the snapshots of sessions that are there
const session = (dir, id) => put(dir, `.heartcode/sessions/${id}.json`, '{}')
const says = (text) => Object.assign(async (m) => (says.asked.push(m[0].content), text), {})
says.asked = []
const junk = (n) => crypto.randomBytes(n) // doesn't compress away
const treeOf = (dir, commit) => git(dir, 'ls-tree', '-r', '--name-only', commit).trim().split('\n')

test('the decision: a cheap model looks at the folder once and says what to leave out, each with its reason; nothing left out is ever taken in', { skip }, async () => {
  const dir = project({ 'src/app.js': 'console.log(1)\n', 'README.md': '# app\n', 'game.iso': junk(300_000), 'out/app.bin': junk(200_000, 3), 'notes/keep.txt': 'mine\n', '.gitignore': 'secret.env\n', 'secret.env': 'x\n' })
  session(dir, 'c1')
  says.asked = []
  const notes = []
  const ask = says('Sure!\nSNAPSHOTS: yes - a JavaScript project being worked on\nLEAVE OUT: game.iso - a downloaded game image\nLEAVE OUT: `out/` — build output\nLEAVE OUT: * - everything\nLEAVE OUT: ../other - outside\nLEAVE OUT: C:/Windows - outside')
  const c = await snapshot(dir, 'c1', 't1', { ask, say: (m) => notes.push(m) })
  assert.match(c, /^[0-9a-f]{40}$/)
  assert.equal(says.asked.length, 1)
  // what the model was shown: the folder's entries with sizes, the file types, the .gitignore; not what .gitignore leaves out
  assert.match(says.asked[0], /game\.iso {2}\(300 kB\)/)
  assert.match(says.asked[0], /src\/ {2}\(1 file, /)
  assert.match(says.asked[0], /\.iso {2}\(300 kB\)/)
  assert.match(says.asked[0], /Its \.gitignore[^\n]*\nsecret\.env/)
  assert.ok(!/secret\.env {2}\(/.test(says.asked[0]))
  const shadow = shadowDir(dir)
  assert.deepEqual(treeOf(shadow, c).sort(), ['.gitignore', 'README.md', 'notes/keep.txt', 'src/app.js'])
  const exclude = fs.readFileSync(path.join(shadow, 'info', 'exclude'), 'utf8')
  assert.match(exclude, /# a downloaded game image\n\/game\.iso\n# build output\n\/out\/\n/) // the reason above each, for the user
  assert.ok(!/^\/?\*$|other|Windows/m.test(exclude), 'not everything, nothing outside the folder')
  const info = readInfo(shadow)
  assert.equal(info.worth, true)
  assert.equal(info.root, dir)
  assert.deepEqual(info.exclude, [{ path: 'game.iso', reason: 'a downloaded game image' }, { path: 'out/', reason: 'build output' }])
  assert.match(notes.join('\n'), /left out of the \/rewind snapshots: game\.iso \(a downloaded game image\), out\/ \(build output\)/)
  // the next message: nothing new and big, the model isn't asked again
  put(dir, 'src/b.js', '2\n')
  const c2 = await snapshot(dir, 'c1', 't2', { ask })
  assert.equal(says.asked.length, 1)
  assert.ok(treeOf(shadow, c2).includes('src/b.js'))
  // something new and big: it looks again, only at what's new, before it's taken in
  put(dir, 'data/train.csv', junk(11 << 20, 5))
  put(dir, 'src/c.js', '3\n')
  const again = says('LEAVE OUT: data/ - a dataset')
  const c3 = await snapshot(dir, 'c1', 't3', { ask: again, say: (m) => notes.push(m) })
  assert.equal(says.asked.length, 2)
  assert.match(says.asked[1], /New files appeared/)
  assert.match(says.asked[1], /data\/train\.csv {2}\(11\.5 MB\)/)
  assert.match(says.asked[1], /Left out already: game\.iso, out\//)
  assert.ok(!/README/.test(says.asked[1]), 'only what is new')
  assert.deepEqual(treeOf(shadow, c3).filter((f) => f.startsWith('data/')), [])
  assert.ok(treeOf(shadow, c3).includes('src/c.js'))
  assert.deepEqual(readInfo(shadow).exclude.map((e) => e.path), ['game.iso', 'out/', 'data/'])
  // what the user says to keep is kept, whatever the model said
  assert.match(keepInSnapshots(dir, 'out/app.bin, game.iso'), /out\/app\.bin, game\.iso/)
  const c4 = await snapshot(dir, 'c1', 't4', { ask })
  assert.ok(treeOf(shadow, c4).includes('game.iso') && treeOf(shadow, c4).includes('out/app.bin'))
  assert.match(keepInSnapshots(dir), /out\/app\.bin, game\.iso/)
  await cleanSoon()
})

test('the decision: a folder with nothing to work on gets no snapshots and its store is removed; no model reachable: the defaults; a reply that is no answer changes nothing', { skip }, async () => {
  const dir = project({ 'movie.mp4': junk(400_000), 'setup.dmg': junk(300_000, 2) })
  says.asked = []
  const notes = []
  const no = says('SNAPSHOTS: no - downloads, no code or documents to work on')
  assert.equal(await snapshot(dir, 'c1', 't1', { ask: no, say: (m) => notes.push(m) }), '')
  assert.match(notes[0], /this folder isn't saved for \/rewind: downloads, no code or documents to work on/)
  await cleanSoon()
  const shadow = shadowDir(dir)
  assert.deepEqual(fs.readdirSync(shadow), ['heart.json'], 'the store is gone, what was decided stays')
  assert.equal(readInfo(shadow).worth, false)
  assert.equal(await snapshot(dir, 'c1', 't2', { ask: no }), '')
  assert.equal(says.asked.length, 1, 'decided once')
  assert.ok(!fs.existsSync(path.join(shadow, 'HEAD')))
  // the user wants it anyway
  keepInSnapshots(dir, 'all')
  assert.match(await snapshot(dir, 'c1', 't3', { ask: no }), /^[0-9a-f]{40}$/)

  // no model answers (null), or says something that isn't an answer: HeartCode's own defaults, a snapshot all the same
  for (const reply of [null, 'OK', 'I think it is fine.']) {
    const p = project({ 'a.js': '1\n', 'node_modules/x/i.js': 'm\n', 'big.zip': junk(100_000) })
    const c = await snapshot(p, 'c1', 't1', { ask: async () => reply })
    assert.deepEqual(treeOf(shadowDir(p), c).sort(), ['a.js', 'big.zip'])
    assert.equal(readInfo(shadowDir(p)).worth, undefined)
  }
  // an empty folder: nothing to decide yet, nobody asked
  const empty = project()
  let n = 0
  await snapshot(empty, 'c1', 't1', { ask: async () => (n++, 'SNAPSHOTS: no - empty') })
  assert.equal(n, 0)
  // the reply, read
  assert.deepEqual(parseDecision('**SNAPSHOTS:** YES — code\n- LEAVE OUT: *.iso - images\nLEAVE OUT: build/\n'), { worth: true, reason: 'code', exclude: [{ path: '*.iso', reason: 'images' }, { path: 'build/', reason: 'not worth keeping' }] })
  assert.equal(parseDecision('OK'), null)
  assert.deepEqual(parseDecision('NONE', { again: true }), { worth: true, reason: '', exclude: [] })
  assert.deepEqual(parseDecision('SNAPSHOTS: no - media\nLEAVE OUT: a - b').exclude, [])
})

test('a tool that wants to run never waits for the decision: the snapshot is taken with the defaults, and what the model then leaves out goes out of it', { skip }, async () => {
  const dir = project({ 'a.js': '1\n', 'dump.bin': junk(200_000) })
  session(dir, 'c1')
  let answer
  const slow = () => new Promise((r) => (answer = r)) // the model takes its time
  let go
  const hurry = new Promise((r) => (go = r))
  const p = snapshot(dir, 'c1', 't1', { ask: slow, hurry })
  await sleep(300)
  go()
  const c = await p
  const shadow = shadowDir(dir)
  assert.deepEqual(treeOf(shadow, c).sort(), ['a.js', 'dump.bin'])
  const blob = git(shadow, 'rev-parse', `${c}:dump.bin`).trim()
  answer('SNAPSHOTS: yes - code\nLEAVE OUT: dump.bin - a memory dump')
  await sleep(200)
  await cleanSoon()
  const now = await snapshotOf(dir, 'c1', { id: 't1', snap: c })
  assert.notEqual(now, c, 'made again without it, under the same name')
  assert.deepEqual(treeOf(shadow, now), ['a.js'])
  assert.ok(!has(shadow, blob), 'and gone from the store')
})

test('no snapshots in a temp folder, the home folder or a run by a program (-p); the conversation is still saved', { skip }, async () => {
  assert.equal(isTemp(project()), false) // (the tests' own switch: their sandbox is in the temp folder)
  delete process.env.HEART_SNAP_TEMP
  try {
    const dir = project({ 'a.js': '1\n' })
    assert.equal(isTemp(dir), true)
    assert.equal(isTemp(path.join(process.platform === 'win32' ? 'C:\\Users\\me' : '/home/me', 'code')), false)
    assert.equal(await snapshot(dir, 'c1', 't1'), '')
    assert.ok(!fs.existsSync(shadowDir(dir)))
    // one made by an older HeartCode: the cleanup removes it
    process.env.HEART_SNAP_TEMP = '1'
    session(dir, 'c1')
    await snapshot(dir, 'c1', 't1')
    assert.ok(fs.existsSync(path.join(shadowDir(dir), 'HEAD')))
    delete process.env.HEART_SNAP_TEMP
    const did = await clean({ home: HOME, only: path.basename(shadowDir(dir)) })
    assert.equal(did.repos[0].removed, true)
    assert.ok(!fs.existsSync(shadowDir(dir)))
  } finally {
    process.env.HEART_SNAP_TEMP = '1'
  }
  // headless: files change, the session is saved (--continue works), nothing is snapshotted
  const cwd = manual(project({ 'a.txt': 'one\n' }))
  await fresh(sh('echo two > a.txt'), { text: 'done' })
  const r = await heart(['-p', 'change a.txt with a command', '-m', FAKE, ...json], { cwd })
  assert.equal(r.code, 0, r.err)
  assert.equal(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8').trim(), 'two')
  assert.ok(!fs.existsSync(path.join(shadowDir(cwd), 'HEAD')), 'no snapshot of a run by a program')
  const saved = fs.readdirSync(path.join(cwd, '.heartcode', 'sessions')).filter((f) => f.endsWith('.json') && !f.startsWith('.'))
  assert.ok(saved.length >= 1, 'the conversation is saved')
  assert.equal((await fake.sideRequests()).length, 0, 'and nobody is asked about it')
  await fresh({ text: 'it was a.txt' })
  const again = await heart(['-p', 'which file was it?', '-c', '-m', FAKE, ...json], { cwd })
  assert.equal(again.code, 0, again.err)
  assert.match(JSON.stringify((await fake.requests()).at(-1).body.messages), /change a\.txt with a command/)
})

test("git's leftover temp files (a git killed while packing): the old ones go, one still being written stays", { skip }, async () => {
  const dir = project({ 'a.js': '1\n' })
  session(dir, 'c1')
  const c = await snapshot(dir, 'c1', 't1')
  const shadow = shadowDir(dir)
  const old = new Date(Date.now() - 2 * 3600_000)
  const mk = (f, when) => (put(shadow, f, junk(50_000)), when && fs.utimesSync(path.join(shadow, f), when, when))
  mk('objects/pack/tmp_pack_OLD111', old)
  mk('objects/pack/.tmp-123-pack-old', old)
  mk('objects/ab/tmp_obj_OLD', old)
  mk('index.lock', old)
  mk('objects/pack/tmp_pack_NEW222', null) // a git that is writing it now
  assert.equal(sweep(shadow, 3600_000, true).tmp, 4)
  const did = await clean({ home: HOME, only: path.basename(shadow) })
  assert.equal(did.repos[0].tmp, 4)
  assert.ok(did.freed >= 200_000)
  for (const f of ['objects/pack/tmp_pack_OLD111', 'objects/pack/.tmp-123-pack-old', 'objects/ab/tmp_obj_OLD', 'index.lock']) assert.ok(!fs.existsSync(path.join(shadow, f)), f)
  assert.ok(fs.existsSync(path.join(shadow, 'objects/pack/tmp_pack_NEW222')))
  assert.ok(has(shadow, c) && (await snapshotOf(dir, 'c1', { id: 't1', snap: c })) === c)
  fs.rmSync(path.join(shadow, 'objects/pack/tmp_pack_NEW222'))
  assert.equal(await clean({ home: HOME, only: path.basename(shadow) }).then((d) => d.repos.length), 0, 'nothing to do: only a look')
})

test('a deleted session: its snapshots go and what only they held is really gone; the other sessions keep theirs and /rewind works', { skip }, async () => {
  const dir = project({ 'a.txt': 'one\n' })
  session(dir, 'gone1')
  session(dir, 'stay1')
  put(dir, 'only-then.bin', junk(400_000, 9))
  const a = await snapshot(dir, 'gone1', 't1')
  fs.rmSync(path.join(dir, 'only-then.bin'))
  const b = await snapshot(dir, 'stay1', 't1')
  const shadow = shadowDir(dir)
  const blob = git(shadow, 'rev-parse', `${a}:only-then.bin`).trim()
  const before = du(shadow)
  fs.rmSync(path.join(dir, '.heartcode/sessions/gone1.json')) // deleted by hand: nobody told HeartCode
  const did = await clean({ home: HOME, only: path.basename(shadow) })
  assert.equal(did.repos[0].forgot, 1)
  assert.equal(git(shadow, 'for-each-ref', '--format=%(refname)', 'refs/heart/').trim(), 'refs/heart/stay1/t1')
  assert.ok(!has(shadow, blob) && !has(shadow, a), 'pruned, not only unnamed')
  assert.ok(before - du(shadow) > 350_000, `${before} → ${du(shadow)}`)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n')
  const r = await restore(dir, await snapshotOf(dir, 'stay1', { id: 't1', snap: b }))
  assert.deepEqual(r.restored, ['a.txt'])
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\n')
  // deleted by HeartCode itself (forget): the same, at once; a fork keeps its copy of them
  put(dir, 'second.bin', junk(300_000, 4))
  session(dir, 'gone2')
  const c = await snapshot(dir, 'gone2', 't1')
  await adopt(dir, 'gone2', 'fork2')
  session(dir, 'fork2')
  fs.rmSync(path.join(dir, 'second.bin'))
  await snapshot(dir, 'stay1', 't2')
  fs.rmSync(path.join(dir, '.heartcode/sessions/gone2.json'))
  await forget(dir, 'gone2')
  await cleanSoon()
  assert.ok(has(shadow, c), 'the fork still names it')
  assert.equal(await snapshotOf(dir, 'fork2', { id: 't1', snap: c }), c)
  fs.rmSync(path.join(dir, '.heartcode/sessions/fork2.json'))
  await forget(dir, 'fork2')
  await cleanSoon()
  assert.ok(!has(shadow, c))
  assert.equal(await snapshotOf(dir, 'fork2', { id: 't1', snap: c }), '', 'a snapshot that is gone is known to be')
  // every session gone: the whole store
  fs.rmSync(path.join(dir, '.heartcode/sessions/stay1.json'))
  await clean({ home: HOME, only: path.basename(shadow) })
  assert.deepEqual(fs.readdirSync(shadow), ['heart.json'])
  // a store from an older HeartCode (nothing says whose it is): found from where its sessions are kept
  const older = project({ 'a.txt': '1\n' })
  const { newChat, saveChat } = await import('../src/sessions.js')
  const chat = newChat(older)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), files: {} })
  saveChat(chat)
  await snapshot(older, chat.id, 't1')
  fs.rmSync(path.join(shadowDir(older), 'heart.json'))
  fs.rmSync(path.join(older, '.heartcode/sessions', `${chat.id}.json`))
  assert.equal((await clean({ home: HOME, only: path.basename(shadowDir(older)) })).repos[0].removed, true)
  // a session whose folder can't be looked at (an unplugged drive) is not "deleted"
  const far = project({ 'a.txt': '1\n' })
  session(far, 'c1')
  await snapshot(far, 'c1', 't1')
  const info = readInfo(shadowDir(far))
  writeInfo(shadowDir(far), { ...info, root: process.platform === 'win32' ? 'Q:\\nowhere\\proj' : '/Volumes/heartcode-test-unplugged/proj' })
  assert.equal((await clean({ home: HOME, only: path.basename(shadowDir(far)), force: true })).repos[0].forgot, 0)
  assert.equal(git(shadowDir(far), 'for-each-ref', '--format=%(refname)', 'refs/heart/').trim(), 'refs/heart/c1/t1')
})

test('packing: many versions of a text file take a fraction of the room afterwards, and every one can still be restored', { skip }, async () => {
  const dir = project({})
  session(dir, 'c1')
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i}: ${junk(40).toString('hex')}`)
  const commits = []
  for (let v = 0; v < 30; v++) {
    lines[(v * 97) % lines.length] = `changed in version ${v}`
    fs.writeFileSync(path.join(dir, 'big.txt'), lines.join('\n'))
    commits.push(await snapshot(dir, 'c1', `t${v}`))
  }
  const shadow = shadowDir(dir)
  const before = du(shadow)
  const did = await clean({ home: HOME, only: path.basename(shadow), force: true })
  const after = du(shadow)
  console.log(`      packing 30 versions of a ${Math.round(lines.join('\n').length / 1000)} kB text file: ${Math.round(before / 1000)} kB → ${Math.round(after / 1000)} kB`)
  assert.ok(did.repos[0].packed)
  assert.ok(after < before / 4, `${before} → ${after}`)
  assert.equal(sweep(shadow, 0, true).loose, 0)
  const r = await restore(dir, await snapshotOf(dir, 'c1', { id: 't3', snap: commits[3] }))
  assert.deepEqual(r.restored, ['big.txt'])
  assert.match(fs.readFileSync(path.join(dir, 'big.txt'), 'utf8'), /changed in version 3/)
  assert.ok(!/changed in version 4/.test(fs.readFileSync(path.join(dir, 'big.txt'), 'utf8')))
  // loose objects pile up no more: enough of them and the next pass packs them by itself (no force)
  for (let v = 0; v < 70; v++) (fs.writeFileSync(path.join(dir, `f${v}.txt`), `v${v}`), await snapshot(dir, 'c1', `u${v}`))
  assert.ok(sweep(shadow, 0, true).loose >= 200)
  await clean({ home: HOME, only: path.basename(shadow) })
  assert.equal(sweep(shadow, 0, true).loose, 0)
})

test('newly left out: dropped from the snapshots already stored, and /rewind still puts back everything that is kept', { skip }, async () => {
  const dir = project({ 'a.txt': 'one\n', 'sub/b.txt': 'b1\n', 'cache/blob.bin': junk(300_000, 6), 'video.mov': junk(200_000, 8) })
  session(dir, 'c1')
  const c1 = await snapshot(dir, 'c1', 't1')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  const c2 = await snapshot(dir, 'c1', 't2')
  const shadow = shadowDir(dir)
  const blobs = ['cache/blob.bin', 'video.mov'].map((f) => git(shadow, 'rev-parse', `${c1}:${f}`).trim())
  assert.ok(treeOf(shadow, c1).includes('cache/blob.bin'))
  // the model's word comes later (new big things), as look() writes it
  writeInfo(shadow, { ...readInfo(shadow), worth: true, at: Date.now(), exclude: [{ path: 'cache/', reason: "another tool's cache" }, { path: '*.mov', reason: 'video' }], rewrite: true })
  const size = du(shadow)
  const did = await clean({ home: HOME, only: path.basename(shadow) })
  assert.equal(did.repos[0].rewrote, 2)
  assert.ok(size - du(shadow) > 400_000, `${size} → ${du(shadow)}`)
  const [n1, n2] = [await snapshotOf(dir, 'c1', { id: 't1', snap: c1 }), await snapshotOf(dir, 'c1', { id: 't2', snap: c2 })]
  assert.ok(n1 !== c1 && n2 !== c2)
  assert.deepEqual(treeOf(shadow, n1).sort(), ['a.txt', 'sub/b.txt'])
  assert.ok(blobs.every((b) => !has(shadow, b)) && !has(shadow, c1), 'really gone')
  assert.equal(readInfo(shadow).rewrite, undefined)
  // /rewind to the first message: what's kept comes back, what's left out is left alone (as node_modules is)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'three\n')
  fs.rmSync(path.join(dir, 'sub'), { recursive: true })
  put(dir, 'made.txt', 'new\n')
  fs.writeFileSync(path.join(dir, 'video.mov'), 'edited')
  const r = await restore(dir, n1)
  assert.deepEqual([...r.restored].sort(), ['a.txt', 'sub/b.txt'])
  assert.deepEqual(r.removed, ['made.txt'])
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\n')
  assert.equal(fs.readFileSync(path.join(dir, 'video.mov'), 'utf8'), 'edited')
  assert.ok(fs.existsSync(path.join(dir, 'cache/blob.bin')))
  // and the next snapshot doesn't take them in again
  const c3 = await snapshot(dir, 'c1', 't3')
  assert.deepEqual(treeOf(shadow, c3).sort(), ['a.txt', 'sub/b.txt'])
  assert.equal(await clean({ home: HOME, only: path.basename(shadow) }).then((d) => d.repos.length), 0)
})

test('one thing at a time per store: no cleanup while a snapshot or /rewind holds it; a lock left by a dead process is taken over; a waiting message stops a cleanup', { skip }, async () => {
  const dir = project({ 'a.txt': 'one\n' })
  session(dir, 'c1')
  put(dir, 'x.bin', junk(200_000))
  const c = await snapshot(dir, 'c1', 't1')
  const shadow = shadowDir(dir)
  const id = path.basename(shadow)
  const blob = git(shadow, 'rev-parse', `${c}:x.bin`).trim()
  fs.rmSync(path.join(dir, '.heartcode/sessions/c1.json')) // its session is gone: a cleanup would prune it
  const held = await lock(shadow, 'snapshot')
  assert.ok(held)
  assert.equal(await lock(shadow, 'clean'), null, 'held: not given twice')
  assert.deepEqual((await clean({ home: HOME, only: id })).repos, [{ id, busy: true }])
  assert.ok(has(shadow, blob), 'nothing pruned under a snapshot')
  // the snapshot and /rewind wait their turn instead (and ask a cleanup to stop)
  const other = await lock(shadow, 'clean').then((r) => r ?? 'busy')
  assert.equal(other, 'busy')
  const waiting = lock(shadow, 'restore', { wait: 5000, urgent: true })
  await sleep(150)
  assert.equal(held.wanted(), true, 'the holder is told someone waits')
  held()
  const got = await waiting
  assert.ok(got, 'the one waiting gets it')
  assert.equal(got.wanted(), false)
  got()
  assert.ok(!fs.existsSync(path.join(shadow, 'heart.lock')))
  // a holder that is gone, the git it started still at work (a HeartCode closed during a cleanup): not taken over
  fs.writeFileSync(path.join(shadow, 'heart.lock'), `999999999 clean x ${process.pid}`)
  assert.equal(await lock(shadow, 'snapshot', { wait: 300 }), null)
  // a lock left behind by a process that is gone
  fs.writeFileSync(path.join(shadow, 'heart.lock'), '999999999 snapshot x')
  const taken = await lock(shadow, 'clean', { wait: 2000 })
  assert.ok(taken, 'taken over')
  taken()
  // …or by a thread that stopped touching it
  fs.writeFileSync(path.join(shadow, 'heart.lock'), `${process.pid} snapshot x`)
  assert.equal(await lock(shadow, 'clean'), null, 'a live one is respected')
  const long = new Date(Date.now() - 10 * 60_000)
  fs.utimesSync(path.join(shadow, 'heart.lock'), long, long)
  const stale = await lock(shadow, 'clean', { wait: 2000 })
  assert.ok(stale)
  stale()
  // many at once: one winner at a time, never two
  let inside = 0
  let worst = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    const r = await lock(shadow, 'snapshot', { wait: 10_000 })
    worst = Math.max(worst, ++inside)
    await sleep(5)
    inside--
    r()
  }))
  assert.equal(worst, 1)
  // free again: the cleanup does its work
  assert.equal((await clean({ home: HOME, only: id })).repos[0].removed, true)
  // snapshots of two sessions at the same moment, and a cleanup between them: both there, both whole
  const two = project({ 'a.txt': '1\n' })
  session(two, 's1')
  session(two, 's2')
  const all = await Promise.all([snapshot(two, 's1', 't1'), snapshot(two, 's2', 't1'), clean({ home: HOME, only: path.basename(shadowDir(two)), force: true }), snapshot(two, 's1', 't2')])
  for (const k of [0, 1, 3]) assert.ok(has(shadowDir(two), all[k]), `snapshot ${k}`)
  assert.equal(git(shadowDir(two), 'fsck', '--connectivity-only').trim(), '')
})

test('saved tool outputs and screenshots go with their session', async () => {
  const { newChat, saveChat } = await import('../src/sessions.js')
  const dir = project({ 'a.txt': '1\n' })
  const out = (id, age = 0) => {
    put(HOME, `outputs/${id}/call-1.txt`, 'long output')
    put(HOME, `outputs/${id}/browser-screenshot.png`, junk(1000))
    if (age) fs.utimesSync(path.join(HOME, 'outputs', id), new Date(Date.now() - age), new Date(Date.now() - age))
  }
  // deleted by HeartCode: at once
  const chat = newChat(dir)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), files: {} })
  saveChat(chat)
  out(chat.id)
  chat.turns = []
  saveChat(chat) // nothing left of it: the session goes
  assert.ok(!fs.existsSync(path.join(HOME, 'outputs', chat.id)))
  // its file deleted by hand: the cleanup
  const b = newChat(dir)
  b.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), files: {} })
  saveChat(b)
  const kept = newChat(dir)
  kept.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), files: {} })
  saveChat(kept)
  out(b.id)
  out(kept.id)
  out('nobody-knows-new') // a helper's, of a run going on now
  out('nobody-knows-old', 9 * 86_400_000)
  put(HOME, 'outputs/pastes/p1.txt', 'pasted')
  put(HOME, `outputs/background/${process.pid}-1.log`, 'of a process number still in use (another program\'s by now): no reason to keep it')
  put(HOME, 'outputs/background/999999999-1.log', 'new')
  put(HOME, 'outputs/background/999999999-2.log', 'old, its HeartCode gone')
  for (const f of [`${process.pid}-1.log`, '999999999-2.log']) fs.utimesSync(path.join(HOME, 'outputs/background', f), new Date(Date.now() - 5 * 86_400_000), new Date(Date.now() - 5 * 86_400_000))
  fs.rmSync(path.join(dir, '.heartcode/sessions', `${b.id}.json`))
  const did = await clean({ home: HOME, force: true })
  assert.ok(did.outputs > 1000)
  assert.deepEqual(['background', kept.id, 'nobody-knows-new', 'pastes'].filter((d) => !fs.existsSync(path.join(HOME, 'outputs', d))), [])
  assert.deepEqual([b.id, 'nobody-knows-old'].filter((d) => fs.existsSync(path.join(HOME, 'outputs', d))), [])
  assert.deepEqual(['999999999-1.log', `${process.pid}-1.log`, '999999999-2.log'].map((f) => fs.existsSync(path.join(HOME, 'outputs/background', f))), [true, false, false], 'background logs: the ones nothing wrote to for days go, whoever has that process number now (a command still running has its log kept fresh)')
})

test("the settings page: each project's snapshots and their size, Clean now, Delete this project's snapshots", { skip }, async () => {
  const { startSettings } = await import('../src/settings.js')
  const s = await startSettings({ cfg: { providers: { fake: { baseUrl: fake.url, apiKey: 'x' } } } })
  try {
    const u = new URL(s.url)
    const api = (at, body) => fetch(`${u.origin}${at}`, { method: body ? 'POST' : 'GET', headers: { 'x-heart-token': u.searchParams.get('t'), 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, ...(await r.json()) }))
    const dir = project({ 'a.txt': 'one\n', 'pic.raw': junk(300_000) })
    session(dir, 'c1')
    await snapshot(dir, 'c1', 't1', { ask: says('SNAPSHOTS: yes - notes\nLEAVE OUT: *.tmp - scratch files') })
    fs.rmSync(path.join(dir, 'pic.raw'))
    await snapshot(dir, 'c1', 't2')
    const id = path.basename(shadowDir(dir))
    put(shadowDir(dir), 'objects/pack/tmp_pack_LEFT', junk(100_000))
    const old = new Date(Date.now() - 5 * 3600_000)
    fs.utimesSync(path.join(shadowDir(dir), 'objects/pack/tmp_pack_LEFT'), old, old)
    const list = await api('/api/snapshots')
    assert.equal(list.status, 200)
    const mine = list.repos.find((r) => r.id === id)
    assert.deepEqual({ root: mine.root, snapshots: mine.snapshots, sessions: mine.sessions, worth: mine.worth, exclude: mine.exclude }, { root: dir, snapshots: 2, sessions: 1, worth: true, exclude: [{ path: '*.tmp', reason: 'scratch files' }] })
    assert.ok(mine.size > 400_000 && list.total >= mine.size)
    assert.equal(typeof list.outputs, 'number')
    const cleaned = await api('/api/snapshots/clean', {})
    assert.equal(cleaned.status, 200)
    assert.ok(cleaned.freed >= 90_000, `freed ${cleaned.freed}`)
    const now = cleaned.repos.find((r) => r.id === id)
    assert.ok(now.size < mine.size - 90_000 && now.snapshots === 2)
    assert.ok(!fs.existsSync(path.join(shadowDir(dir), 'objects/pack/tmp_pack_LEFT')))
    assert.equal((await api('/api/snapshots/delete', { id: '../../etc' })).status, 400)
    const gone = await api('/api/snapshots/delete', { id })
    assert.equal(gone.status, 200)
    assert.ok(gone.freed > 0 && !gone.repos.some((r) => r.id === id))
    assert.ok(!fs.existsSync(shadowDir(dir)))
    assert.ok(fs.existsSync(path.join(dir, 'a.txt')), "the project's own files are never touched")
    assert.equal((await fetch(`${u.origin}/api/snapshots`, { headers: { 'x-heart-token': 'wrong' } })).status, 403)
  } finally {
    s.close()
  }
})

test("Disk use: every kind of HeartCode's data with its size; saved outputs, finished background commands' logs and pastes deleted; a running command's log stays", async () => {
  const { startSettings } = await import('../src/settings.js')
  const { grewText, DISK_SAY } = await import('../src/snapshots.js')
  const s = await startSettings({ cfg: { providers: { fake: { baseUrl: fake.url, apiKey: 'x' } } } })
  try {
    const u = new URL(s.url)
    const api = (at, body) => fetch(`${u.origin}${at}`, { method: body ? 'POST' : 'GET', headers: { 'x-heart-token': u.searchParams.get('t'), 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, ...(await r.json()) }))
    put(HOME, 'outputs/c9/call-1.txt', junk(50_000))
    put(HOME, 'outputs/background/999999999-dead.log', junk(20_000)) // a pid no process has
    put(HOME, `outputs/background/${process.pid}-running.log`, 'still going')
    put(HOME, 'outputs/pastes/p1.txt', junk(30_000))
    const d = await api('/api/disk-use')
    assert.equal(d.status, 200)
    assert.deepEqual(Object.keys(d.kinds).sort(), ['background', 'logs', 'other', 'outputs', 'pastes', 'research', 'sessions', 'snapshots'])
    assert.ok(d.kinds.outputs >= 50_000 && d.kinds.background >= 20_000 && d.kinds.pastes >= 30_000)
    assert.equal(d.total, Object.values(d.kinds).reduce((a, b) => a + b, 0))
    const bg = await api('/api/disk-drop', { kind: 'background' })
    assert.ok(bg.freed >= 20_000 && bg.kinds.background < 1000)
    assert.ok(fs.existsSync(path.join(HOME, `outputs/background/${process.pid}-running.log`)), "a running command's log stays")
    const o = await api('/api/disk-drop', { kind: 'outputs' })
    assert.ok(o.freed >= 50_000 && o.kinds.outputs === 0 && o.kinds.pastes >= 30_000, 'only saved outputs went')
    const p = await api('/api/disk-drop', { kind: 'pastes' })
    assert.ok(p.freed >= 30_000 && p.kinds.pastes === 0)
    assert.equal((await api('/api/disk-drop', { kind: '../snapshots' })).status, 400)
    // Show, View, Open folder: what's in a kind, biggest first; a folder in it; a file's text (a compressed part opened); an image
    put(HOME, 'outputs/c8/big.txt', 'x'.repeat(5000))
    put(HOME, 'outputs/c8/shot.png', junk(100))
    put(HOME, 'outputs/c7/small.txt', 'hello')
    put(HOME, 'outputs/c8/part.json.gz', (await import('node:zlib')).gzipSync(JSON.stringify({ a: [1, 2] })))
    const kinds = await api('/api/disk-list', { kind: 'outputs' })
    assert.deepEqual(kinds.items.map((x) => [x.name, x.dir]), [['c8', true], ['c7', true]])
    const c8 = await api('/api/disk-list', { kind: 'outputs', dir: kinds.items[0].path })
    assert.deepEqual(c8.items.map((x) => x.name), ['big.txt', 'shot.png', 'part.json.gz'])
    assert.equal((await api('/api/disk-file', { file: c8.items[0].path })).text, 'x'.repeat(5000))
    assert.match((await api('/api/disk-file', { file: c8.items[1].path })).image, /^data:image\/png;base64,/)
    assert.equal((await api('/api/disk-file', { file: c8.items[2].path })).text, JSON.stringify({ a: [1, 2] }, null, 2))
    assert.ok((await api('/api/disk-list', { kind: 'other' })).items.every((x) => !['snapshots', 'outputs', 'sessions'].includes(x.name)))
    const opened = await api('/api/disk-open', { file: c8.items[0].path })
    assert.deepEqual([opened.status, opened.opened], [200, false], 'no file manager in the tests (HEART_NO_BROWSER): said, not pretended')
    // nothing outside HeartCode's own folders: not listed, shown or opened, a link out of them neither
    const outside = project({ 'secret.txt': 'mine' })
    fs.symlinkSync(outside, path.join(HOME, 'outputs/c7/link'), 'junction')
    for (const [at, body] of [['/api/disk-list', { kind: 'outputs', dir: outside }], ['/api/disk-file', { file: path.join(outside, 'secret.txt') }], ['/api/disk-file', { file: path.join(HOME, 'outputs/c7/link/secret.txt') }], ['/api/disk-open', { file: outside }], ['/api/disk-list', { kind: 'outputs', dir: path.join(HOME, 'outputs/../..') }]]) {
      const r = await api(at, body)
      assert.equal(r.status, 400, `${at} ${JSON.stringify(body)}`)
    }
  } finally {
    s.close()
  }
  // the terminal's notice: past 2 GB, then only once it has doubled since it was last said
  assert.equal(grewText(DISK_SAY - 1, 0), null)
  assert.match(grewText(2.5e9, 0), /2\.5 GB .*Disk use/)
  assert.equal(grewText(3e9, 2.5e9), null)
  assert.match(grewText(5e9, 2.5e9), /5\.0 GB/)
})

test('in a session: the model is asked about the folder beside the first message, the note says what is left out, /rewind puts back the rest; the pass at the start cleans', { skip: skip || pty }, async () => {
  const cwd = manual(project({ 'app.js': 'console.log(1)\n', 'old.txt': 'keep me\n', 'installer.pkg': junk(150_000) }), 'fake-main', 'fake-b')
  // an older store with a git's leftovers: the pass a moment after the start removes them
  const left = project({ 'a.txt': '1\n' })
  session(left, 'c1')
  await snapshot(left, 'c1', 't1')
  put(shadowDir(left), 'objects/pack/tmp_pack_KILLED', junk(80_000))
  const old = new Date(Date.now() - 3 * 3600_000)
  fs.utimesSync(path.join(shadowDir(left), 'objects/pack/tmp_pack_KILLED'), old, old)
  fs.rmSync(path.join(shadowDir(left), '..', 'cleaned'), { force: true })
  await fresh(sh('rm old.txt'), { text: 'done' })
  await fake.script([{ match: 'HeartCode copies', text: 'SNAPSHOTS: yes - a small script being worked on\nLEAVE OUT: installer.pkg - a downloaded installer' }])
  process.env.HEART_CLEAN_AFTER = '300'
  const t = await started([], { cwd }).finally(() => delete process.env.HEART_CLEAN_AFTER)
  t.send('Run the shell command `rm old.txt` with the run_command tool, then reply done.' + KEY.enter)
  const end = Date.now() + 20_000
  while (Date.now() < end && fs.existsSync(path.join(cwd, 'old.txt'))) await sleep(100)
  assert.ok(!fs.existsSync(path.join(cwd, 'old.txt')), 'the command ran')
  await t.settle({ quiet: 1500, max: 20_000 })
  const asked = await fake.sideRequests()
  assert.equal(asked.length, 1)
  assert.match(asked[0].last, /installer\.pkg {2}\(150 kB\)/)
  assert.notEqual(asked[0].model, 'fake-main', 'a cheaper model of yours, not the one doing the work')
  const shadow = shadowDir(fs.realpathSync(cwd))
  assert.match(fs.readFileSync(path.join(shadow, 'info', 'exclude'), 'utf8'), /# a downloaded installer\n\/installer\.pkg/)
  assert.match(t.all(), /left out of the \/rewind snapshots: installer\.pkg \(a downloaded installer\)/)
  const ref = git(shadow, 'for-each-ref', '--format=%(objectname)', 'refs/heart/').trim().split('\n')[0]
  assert.deepEqual(treeOf(shadow, ref).sort(), ['app.js', 'old.txt'])
  t.mark()
  t.send('/rewind' + KEY.enter)
  await t.waitFor('Go back to before which message?', 20_000)
  t.send(KEY.enter)
  await t.waitFor('Restore what?', 20_000)
  assert.match(t.since(), /every file as it was then/)
  t.send(KEY.down + KEY.down + KEY.enter) // Restore code
  const back = Date.now() + 15_000
  while (Date.now() < back && !fs.existsSync(path.join(cwd, 'old.txt'))) await sleep(100)
  assert.equal(fs.readFileSync(path.join(cwd, 'old.txt'), 'utf8'), 'keep me\n')
  assert.ok(fs.existsSync(path.join(cwd, 'installer.pkg')))
  const until = Date.now() + 10_000
  while (Date.now() < until && fs.existsSync(path.join(shadowDir(left), 'objects/pack/tmp_pack_KILLED'))) await sleep(100)
  assert.ok(!fs.existsSync(path.join(shadowDir(left), 'objects/pack/tmp_pack_KILLED')), 'cleaned a moment after the start')
  await t.close()
})

test('only one model: it is asked about the folder after its answer, never beside it; the snapshot taken meanwhile loses what it then leaves out', { skip: skip || pty }, async () => {
  const cwd = manual(project({ 'app.js': 'console.log(1)\n', 'dump.core': junk(120_000) })) // fake-main alone
  await fresh({ text: 'a slow answer', delay: 1200 })
  await fake.script([{ match: 'HeartCode copies', text: 'SNAPSHOTS: yes - a script\nLEAVE OUT: dump.core - a crash dump' }])
  const t = await started([], { cwd })
  t.send('Say something.' + KEY.enter)
  await t.waitFor('a slow answer', 20_000)
  const shadow = shadowDir(fs.realpathSync(cwd))
  const end = Date.now() + 15_000
  let side = []
  while (Date.now() < end && !(side = await fake.sideRequests()).length) await sleep(100)
  const main = (await fake.requests('fake-main')).find((q) => /Say something/.test(q.last))
  assert.equal(side.length, 1)
  assert.equal(side[0].model, 'fake-main')
  assert.ok(side[0].at >= main.end, `asked ${side[0].at - main.end} ms after the answer ended`)
  const t0 = Date.now()
  while (Date.now() < end && !(readInfo(shadow)?.at && readInfo(shadow).rewrite === undefined)) await sleep(100)
  assert.ok(Date.now() - t0 < 10_000, 'and the cleanup that follows is done')
  const ref = git(shadow, 'for-each-ref', '--format=%(objectname)', 'refs/heart/').trim()
  assert.deepEqual(treeOf(shadow, ref), ['app.js'])
  await t.close()
})
