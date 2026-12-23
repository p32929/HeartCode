// A session's parts are kept gzipped (src/parts.js): written plain by the save, compressed beside it in a worker; read
// plain or compressed, for good; and what older versions left is converted on update (src/tidy.js step 5) with
// nothing lost, however it is stopped. Real code, real files in the sandbox.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { project } from './lib.mjs'

const { newChat, saveChat, loadChat, readChatFile, forkChat, exportChat, resolveChat, packed, lazyOfLog, MSG_CHUNK, LOG_CHUNK, PH } = await import('../src/sessions.js')
const { readPart, hasPart, gzipPart, gzipParts, gzDir, MARK, NEWER, plainLeft } = await import('../src/parts.js')
const { tidy, TIDY } = await import('../src/tidy.js')
const { move } = await import('../src/tree.js')

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 24)
const turn = (task, more = {}) => ({ id: Math.random().toString(36).slice(2, 8), task, at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: {}, ...more })
const sizeOf = (p) => (!fs.existsSync(p) ? 0 : fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0) : fs.statSync(p).size)
const filesOf = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
const isMark = (f) => fs.readFileSync(f, 'utf8') === MARK
const OLD = Date.now() - 3 * 86_400_000
const aged = (file) => fs.utimesSync(file, new Date(OLD), new Date(OLD))
// everything a chat holds, read in: what /resume, /rewind, /tree and /export would see
const whole = (chat) => {
  resolveChat(chat)
  const lines = (l) => {
    const lazy = lazyOfLog(l)
    const log = (l ?? []).slice()
    if (lazy) for (let n = 0; n * lazy.size < log.length; n++) if (log[n * lazy.size] === PH) log.splice(n * lazy.size, lazy.size, ...lazy.load(n))
    return log
  }
  const st = (s) => s && { messages: s.messages, history: s.history, turns: s.turns, epoch: s.epoch, snapshots: s.snapshots?.map((x) => x && { messages: x.messages, history: x.history }) }
  return JSON.parse(JSON.stringify({ ...st(chat), id: chat.id, title: chat.title, log: lines(chat.log), branches: chat.branches?.map((b, i) => ({ id: /^b\d/.test(b.id) ? b.id : `made-${i}`, tip: b.tip, state: { ...st(b.state), log: lines(b.state.log) } })) }))
}
const bigChat = (root) => {
  const chat = newChat(root)
  chat.title = 'hello'
  chat.turns.push(turn('hello', { files: { 'a.txt': 'before '.repeat(2000) } }))
  chat.messages = Array.from({ length: MSG_CHUNK * 4 + 3 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i} ${'lorem ipsum dolor '.repeat(300)}` }))
  chat.log = Array.from({ length: LOG_CHUNK * 3 + 10 }, (_, i) => `screen line ${i} ${'x'.repeat(40)}`)
  chat.snapshots = [{ messages: [{ role: 'user', content: 'before the compaction '.repeat(3000) }], history: [{ task: 'a', answer: 'b' }] }]
  chat.epoch = 1
  chat.branches = [{ id: 'b1', left: new Date().toISOString(), state: { messages: [{ role: 'user', content: 'the other way '.repeat(2000) }], history: [], turns: [turn('old way', { files: { 'a.txt': 'older '.repeat(2000) } })], log: Array.from({ length: LOG_CHUNK + 5 }, (_, i) => `branch line ${i}`) }, tip: { 'a.txt': 'tip' } }]
  return chat
}

test('a save writes its parts plain and at once; a worker then gzips them; they read back the same, lazily too, and are never written twice', async () => {
  const root = project()
  const chat = bigChat(root)
  const before = whole(structuredClone(chat))
  const t0 = performance.now()
  saveChat(chat)
  const took = performance.now() - t0
  const file = path.join(root, '.heartcode', 'sessions', `${chat.id}.json`)
  const parts = file.replace(/\.json$/, '.parts')
  assert.ok(filesOf(parts).filter((f) => /^[0-9a-f]{24}\.json$/.test(f)).every((f) => !isMark(path.join(parts, f))), 'right after the save: plain (it did not wait for a compression)')
  assert.deepEqual(whole(loadChat(chat.id, root)), before, 'readable while still plain')
  await packed()
  const gz = filesOf(gzDir(parts))
  assert.ok(gz.length >= 10 && gz.every((f) => /^[0-9a-f]{24}\.json\.gz$/.test(f)), `gzipped, in a folder of their own: ${gz.length}`)
  for (const f of gz) {
    const text = zlib.gunzipSync(fs.readFileSync(path.join(gzDir(parts), f))).toString('utf8')
    assert.equal(sha1(text), f.slice(0, 24), 'named by the hash of its JSON text, as the plain one was')
    assert.ok(isMark(path.join(parts, f.replace('.gz', ''))), 'the plain file is the marker now (its name stays, for older versions)')
  }
  assert.equal(plainLeft(parts), 0)
  assert.ok(sizeOf(gzDir(parts)) + sizeOf(parts) < JSON.stringify(before).length / 4, 'much smaller')
  assert.ok(fs.readFileSync(file, 'utf8').startsWith('{"id"'), 'the session\'s own file stays plain JSON')
  assert.deepEqual(whole(loadChat(chat.id, root)), before, 'read back whole')
  assert.deepEqual(whole(loadChat(chat.id, root, { lazy: true })), before, 'and lazily (the screen\'s older lines, the old conversations, the branches when asked for)')
  assert.deepEqual(JSON.parse(exportChat(loadChat(chat.id, root, { lazy: true }), 'json')).messages, before.messages, '/export')
  // the screen's thread reads a part of the log itself (host.js): the same helper
  const lazy = lazyOfLog(loadChat(chat.id, root, { lazy: true }).log)
  assert.deepEqual(readPart(lazy.dir, lazy.hashes[0], []), before.log.slice(0, LOG_CHUNK))
  // saving again (resumed, a step later): nothing is written twice, plain or compressed
  const times = () => Object.fromEntries([parts, gzDir(parts)].flatMap((d) => filesOf(d).map((f) => [f, fs.statSync(path.join(d, f)).mtimeMs])))
  const was = times()
  const back = loadChat(chat.id, root, { lazy: true })
  back.messages.push({ role: 'user', content: 'go on' })
  saveChat(back)
  await packed()
  assert.deepEqual(times(), was, 'no part written again: found by its hash, compressed')
  // a fork: its own folder, compressed too
  const copy = forkChat(loadChat(chat.id, root))
  saveChat(copy)
  await packed()
  assert.deepEqual(whole(loadChat(copy.id, root)).branches, before.branches)
  // a part let go (rewound past) leaves both places
  back.branches = []
  saveChat(back)
  assert.ok(filesOf(gzDir(parts)).length < gz.length, 'unnamed parts are swept from the compressed folder too')
  console.log(`  SPEED a save of ${(JSON.stringify(before).length / 1e6).toFixed(1)} MB in new parts: ${took.toFixed(1)} ms (plain; compressed after, in a worker)`)
})

// ---- a session as HeartCode 0.1.276 wrote it: every message in its file, plain parts, a branch's screen whole in its part ----
function oldSession(root, { n = 0 } = {}) {
  const chat = bigChat(root)
  chat.id = `2026121000000${n}-old${n}`
  const dir = path.join(root, '.heartcode', 'sessions')
  const parts = path.join(dir, `${chat.id}.parts`)
  fs.mkdirSync(parts, { recursive: true })
  const part = (v) => {
    const text = JSON.stringify(v)
    fs.writeFileSync(path.join(parts, `${sha1(text)}.json`), text)
    return sha1(text)
  }
  const files = (fl) => Object.fromEntries(Object.entries(fl).map(([k, v]) => [k, typeof v === 'string' && v.length >= 4096 ? { $part: part(v) } : v]))
  const turns = (ts) => ts.map((t) => ({ ...t, files: files(t.files) }))
  const log = []
  for (let i = 0; i + LOG_CHUNK <= chat.log.length; i += LOG_CHUNK) log.push({ $log: part(chat.log.slice(i, i + LOG_CHUNK)) })
  log.push(...chat.log.slice(log.length * LOG_CHUNK))
  const b = chat.branches[0]
  const packedChat = { ...chat, turns: turns(chat.turns), log, snapshots: chat.snapshots.map((x) => ({ $part: part(x) })), branches: [{ $branch: part({ ...b, state: { ...b.state, turns: turns(b.state.turns) }, tip: b.tip }) }] }
  const file = path.join(dir, `${chat.id}.json`)
  fs.writeFileSync(file, JSON.stringify(packedChat))
  aged(file)
  return { chat, file, parts, id: chat.id }
}
function world() {
  const top = fs.mkdtempSync(path.join(process.env.HEART_TEST_ROOT ?? os.tmpdir(), 'parts-'))
  const home = path.join(top, 'heart')
  const root = path.join(top, 'work', 'app')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(root, { recursive: true })
  const index = (ids) => fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify(Object.fromEntries(ids.map((id) => [id, path.join(root, '.heartcode', 'sessions')]))))
  const run = (more = {}) => tidy({ home, chunk: LOG_CHUNK, pointer: 'saved at \0', tempOf: () => false, ...more })
  return { top, home, root, index, run }
}

test('from 0.1.276 straight to this version: the cleanup converts the session; resume, /rewind, /tree, /fork and /export give every message and every screen line as before', async () => {
  const w = world()
  const a = oldSession(w.root, { n: 1 }) // converted
  const twin = fs.mkdtempSync(path.join(w.top, 'twin-')) // the same session, never converted: what an old HeartCode would show
  fs.cpSync(path.join(w.root, '.heartcode'), path.join(twin, '.heartcode'), { recursive: true })
  const expected = whole(readChatFile(path.join(twin, '.heartcode', 'sessions', `${a.id}.json`)))
  assert.equal(expected.log.length, LOG_CHUNK * 3 + 10)
  assert.equal(expected.branches[0].state.log.length, LOG_CHUNK + 5)
  w.index([a.id])
  const partsBefore = sizeOf(a.parts)

  const did = await w.run() // no tidy.json: every step, in order
  assert.equal(did.ran, true)
  assert.ok(did.did.parts >= 6, `parts compressed: ${did.did.parts}`)
  assert.equal(did.did.failed, 0)
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.home, 'tidy.json'), 'utf8')).v, TIDY)
  assert.equal(plainLeft(a.parts), 0, 'no plain part left')
  assert.ok(sizeOf(a.parts) + sizeOf(gzDir(a.parts)) < partsBefore / 5, `its parts: ${partsBefore} → ${sizeOf(a.parts) + sizeOf(gzDir(a.parts))}`)

  const open = (lazy) => loadChat(a.id, w.root, lazy ? { lazy: true } : undefined)
  assert.deepEqual(whole(open(false)), expected, 'resumed: identical')
  assert.deepEqual(whole(open(true)), expected, 'resumed lazily (as the screen does): identical')
  assert.deepEqual(JSON.parse(exportChat(open(true), 'json')).messages, expected.messages, '/export')
  // the same things done to the converted session and to its untouched twin give the same
  const both = (what, fn) => {
    const [x, y] = [open(true), readChatFile(path.join(twin, '.heartcode', 'sessions', `${a.id}.json`), { lazy: true })]
    const [gx, gy] = [fn(x), fn(y)]
    assert.deepEqual(whole(gx), { ...whole(gy), id: gx.id, title: gx.title }, what)
    return gx
  }
  both('/rewind to before the first message (through the conversation kept from before the compaction)', (c) => (move(c, null, 0, { code: false }), c))
  both('/tree: over to the other branch', (c) => (move(c, c.branches[0], 1, { code: false }), c))
  const forked = both('/fork', (c) => Object.assign(forkChat(c), { name: 'f' }))
  // and they survive being saved by this version: the fork, and the session itself gone on with
  forked.root = w.root
  forked.log = expected.log.slice() // (as /fork does: the screen's lines, all read in, before the copy is saved)
  saveChat(forked)
  await packed()
  assert.deepEqual(whole(loadChat(forked.id, w.root)), { ...expected, id: forked.id, title: 'f' }, 'the fork, saved and opened')
  const on = open(true)
  on.messages.push({ role: 'user', content: 'one more' })
  saveChat(on)
  await packed()
  assert.deepEqual(whole(loadChat(a.id, w.root)), { ...expected, messages: [...expected.messages, { role: 'user', content: 'one more' }] }, 'gone on with, saved, opened: nothing lost')
})

test('an older HeartCode beside this one can\'t lose a converted session: it never deletes a compressed part, never writes an empty one in its place, and won\'t open what it can\'t read', async () => {
  const w = world()
  const a = oldSession(w.root, { n: 2 })
  const names = filesOf(a.parts)
  w.index([a.id])
  await w.run()
  // its sweep (every save: what's in <id>.parts and not named goes) can't reach the compressed folder
  assert.equal(path.dirname(gzDir(a.parts)), path.dirname(a.parts))
  assert.notEqual(gzDir(a.parts), a.parts)
  // every part it knew still has its name in <id>.parts (so it writes nothing in its place), and that file isn't JSON
  // (so reading it fails loudly: it gets no empty part to save)
  for (const f of names) {
    assert.ok(fs.existsSync(path.join(a.parts, f)), `${f} keeps its name`)
    assert.throws(() => JSON.parse(fs.readFileSync(path.join(a.parts, f), 'utf8')), SyntaxError)
  }
  // opening the session, it reads the last part its log names, lazily or not: that one is only ever a marker
  const raw = JSON.parse(fs.readFileSync(a.file, 'utf8'))
  const logParts = raw.log.filter((l) => l?.$log)
  assert.equal(logParts.at(-1).$log, NEWER, 'the last part of the log: the marker')
  assert.throws(() => JSON.parse(fs.readFileSync(path.join(a.parts, `${NEWER}.json`), 'utf8')), SyntaxError)
  assert.equal(raw.log.findIndex((l) => !l?.$log), logParts.length, 'the lines after the parts are as they were')
  // a session with no parts has no marker: older versions open it as ever
  const small = newChat(w.root)
  small.turns.push(turn('hi'))
  small.messages = [{ role: 'user', content: 'hi' }]
  small.log = ['♥ hi']
  saveChat(small)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.root, '.heartcode', 'sessions', `${small.id}.json`), 'utf8')).log, ['♥ hi'])
  assert.ok(!fs.existsSync(path.join(w.root, '.heartcode', 'sessions', `${small.id}.parts`)))
})

test('the conversion, stopped anywhere, leaves everything readable and goes on the next time; a damaged .gz is never what a plain part is given up for; twice is safe', async () => {
  const w = world()
  const a = oldSession(w.root, { n: 3 })
  w.index([a.id])
  fs.writeFileSync(path.join(w.home, 'tidy.json'), JSON.stringify({ v: TIDY, pending: 1, said: true })) // (a pass that left this one: the compressing alone)
  const expected = whole(readChatFile(a.file))
  const plain = filesOf(a.parts).map((f) => f.slice(0, 24))
  const text = (h) => fs.readFileSync(path.join(a.parts, `${h}.json`))
  const kept = Object.fromEntries(plain.map((h) => [h, text(h)]))
  const gz = (h) => path.join(gzDir(a.parts), `${h}.json.gz`)
  fs.mkdirSync(gzDir(a.parts))
  // stopped while writing a .gz: a temp file, half of it
  fs.writeFileSync(`${gz(plain[0])}.999-1.tmp`, zlib.gzipSync(kept[plain[0]]).subarray(0, 50))
  // stopped after the .gz was in place and before the plain part was given up: both there
  fs.writeFileSync(gz(plain[1]), zlib.gzipSync(kept[plain[1]]))
  // a .gz that is damaged (cut short), and one that is another part's text
  fs.writeFileSync(gz(plain[2]), zlib.gzipSync(kept[plain[2]]).subarray(0, 40))
  fs.writeFileSync(gz(plain[3]), zlib.gzipSync(kept[plain[4]]))
  // stopped while writing the marker: a temp file beside the plain part
  fs.writeFileSync(path.join(a.parts, `${plain[4]}.json.999-2.tmp`), MARK.slice(0, 10))
  assert.deepEqual(whole(readChatFile(a.file)), expected, 'as it was left: every part is read (the plain one when it is there)')
  assert.equal(gzipPart(a.parts, 'f'.repeat(24)), 0, 'a part that isn\'t there: nothing')
  const did = await w.run()
  assert.equal(did.did.failed, 0)
  assert.equal(plainLeft(a.parts), 0)
  for (const h of plain) {
    assert.ok(zlib.gunzipSync(fs.readFileSync(gz(h))).equals(kept[h]), `${h}: the compressed part is the plain one's text, byte for byte`)
    assert.equal(fs.readFileSync(path.join(a.parts, `${h}.json`), 'utf8'), MARK)
  }
  assert.deepEqual(whole(loadChat(a.id, w.root)), expected)
  assert.deepEqual(whole(loadChat(a.id, w.root, { lazy: true })), expected)
  // a .gz that can't be written or read back the same: the plain part stays (here: the folder is a file)
  const b = oldSession(w.root, { n: 4 })
  fs.writeFileSync(gzDir(b.parts), 'in the way')
  const stuck = gzipParts(b.parts)
  assert.ok(stuck.failed > 0 && stuck.packed === 0)
  assert.deepEqual(filesOf(b.parts).filter((f) => isMark(path.join(b.parts, f))), [], 'nothing given up')
  assert.deepEqual(whole(readChatFile(b.file)).log.length, expected.log.length)
  fs.rmSync(gzDir(b.parts))
  // twice: done; forced: nothing changes
  assert.deepEqual(await w.run(), { skipped: 'done' })
  const names = () => [a.parts, gzDir(a.parts)].flatMap((d) => filesOf(d).map((f) => `${f}:${fs.statSync(path.join(d, f)).mtimeMs}`)).join()
  aged(a.file)
  await w.run({ force: true }) // every step, the earlier ones too (here for the first time: the branch's screen goes in parts)
  assert.deepEqual(whole(loadChat(a.id, w.root)), expected)
  const was = names()
  aged(a.file)
  const again = await w.run({ force: true })
  assert.deepEqual([again.did.parts, again.did.failed, again.did.sessions], [0, 0, 0], 'and once more: nothing left to do')
  assert.equal(names(), was, 'no part touched')
  assert.equal(fs.statSync(a.file).mtimeMs, OLD, 'the session\'s file not written again')
  assert.deepEqual(whole(loadChat(a.id, w.root)), expected)
})

test('the conversion leaves a session in use for the next start; sessions are found in every folder HeartCode knows, not only the index; who had the first cleanup gets all of it once more', async () => {
  const w = world()
  const a = oldSession(w.root, { n: 5 })
  const b = oldSession(w.root, { n: 6 })
  w.index([]) // an index that knows neither (sessions are older than it is): the folder is known from tabs.json
  fs.writeFileSync(path.join(w.home, 'tabs.json'), JSON.stringify({ [w.root]: { at: 0, tabs: [] } }))
  fs.utimesSync(b.file, new Date(), new Date()) // written to a moment ago: a HeartCode has it open
  fs.mkdirSync(path.join(w.home, 'models'))
  fs.writeFileSync(path.join(w.home, 'models', 'bare.json'), JSON.stringify({ version: 2, model: 'm', source: 'assumed', at: 'now' }))
  fs.writeFileSync(path.join(w.home, 'tidy.json'), JSON.stringify({ v: 1, freed: 50e6, said: true })) // 0.1.280's cleanup ran here
  const did = await w.run()
  assert.equal(did.did.profiles, 1, 'the earlier steps too, again (each is safe to repeat)')
  assert.equal(did.did.sessions, 1, 'and they reach the folder the index didn\'t know')
  assert.equal(plainLeft(a.parts), 0)
  assert.ok(plainLeft(b.parts) > 0, 'the one in use: untouched')
  assert.equal(did.did.pending, 1)
  const m = JSON.parse(fs.readFileSync(path.join(w.home, 'tidy.json'), 'utf8'))
  assert.deepEqual([m.v, m.pending, m.said], [TIDY, 1, false])
  assert.equal(m.freed, did.freed, 'what the notice says: what this pass saved (the earlier one was said already)')
  assert.ok(did.freed > 100_000)
  aged(b.file)
  const next = await w.run() // the next start: only what was left
  assert.equal(next.ran, true)
  assert.equal(next.did.sessions, 0)
  assert.equal(plainLeft(b.parts), 0)
  const m2 = JSON.parse(fs.readFileSync(path.join(w.home, 'tidy.json'), 'utf8'))
  assert.equal(m2.pending, undefined)
  assert.equal(m2.freed, did.freed + next.freed, 'not said yet: the two passes together')
  assert.deepEqual(await w.run(), { skipped: 'done' })
})

test('a session file that can\'t be opened is left where it is, with its parts compressed all the same', async () => {
  const w = world()
  const a = oldSession(w.root, { n: 7 })
  w.index([a.id])
  fs.writeFileSync(a.file, '{"id": "cut off in the mid')
  fs.utimesSync(a.file, new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() - 30 * 86_400_000))
  const did = await w.run()
  assert.equal(did.did.unreadable, 1)
  assert.ok(fs.existsSync(a.file), 'not deleted')
  assert.equal(fs.readFileSync(a.file, 'utf8'), '{"id": "cut off in the mid')
  assert.equal(plainLeft(a.parts), 0)
  assert.ok(hasPart(a.parts, filesOf(gzDir(a.parts))[0].slice(0, 24)))
})
