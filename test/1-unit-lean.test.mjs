// What HeartCode no longer wastes: images sent again and again, a session written whole every few seconds, a stat of
// every model's profile before each request, session files for a program's one-off runs, the project gone through for a
// command that only reads… and the cleanup, once after an update, of what older versions left (src/tidy.js).
// Real code, real files in the sandbox, the fake model for the runs.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { project, heart, fake, fresh, json, FAKE, sh } from './lib.mjs'

const HOME = process.env.HEART_HOME
const { newChat, saveChat, readChatFile, loadChat, forkChat, shelve, neverSaved, MSG_CHUNK, LOG_CHUNK } = await import('../src/sessions.js')
const { pointImages } = await import('../src/images.js')
const { tidy, tidyText, tidyLock, holdsNothing, TIDY, WORTH } = await import('../src/tidy.js')
const { prompt } = await import('../src/prompts.js')
const { solidPng } = await import('../src/settings.js')

const png = (n) => Buffer.concat([solidPng([(n * 20) % 255, 90, 200 - n]), crypto.createHash('sha512').update(`picture ${n}`).digest(), crypto.randomBytes(3000)]) // each a different picture, a few kB (all the same size)
const url = (buf) => `data:image/png;base64,${buf.toString('base64')}`
const image = (buf, file) => ({ type: 'image_url', image_url: { url: url(buf) }, ...(file && { file }) })
const shots = (n, dir, from = 0) => Array.from({ length: n }, (_, i) => {
  const buf = png(from + i)
  const file = path.join(dir, `shot-${from + i}.png`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, buf)
  return { buf, file }
})
const sizeOf = (p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0) : fs.statSync(p).size)
const POINTER = prompt('agent/image-cut', { file: '\0' })

test('old images become a line saying where each is saved; the newest few stay; nothing private is sent', async () => {
  const { trimOldImages } = await import('../src/agent.js')
  const { fitFor } = await import('../src/client.js')
  const chat = newChat(project())
  const all = shots(10, path.join(HOME, 'outputs', chat.id))
  const s = { chat, messages: [{ role: 'system', content: 'sys' }] }
  for (const [i, x] of all.entries()) s.messages.push({ role: 'user', content: [{ type: 'text', text: `shot ${i}` }, i === 2 ? image(x.buf) : image(x.buf, x.file)] }) // one with no file known
  s.messages.splice(1, 0, ...s.messages.splice(9)) // (order doesn't matter to the rule: the oldest in the conversation go)
  const before = JSON.stringify(s.messages).length
  assert.equal(trimOldImages({ ...s, messages: s.messages.slice(0, 9) }), 0, '8 images: not yet (they go together, so the provider\'s cache of the start is broken rarely)')
  assert.equal(trimOldImages(s), 6, 'more than 8: all but the newest 4')
  const parts = s.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []))
  assert.equal(parts.filter((p) => p.type === 'image_url').length, 4)
  const pointers = parts.filter((p) => p.type === 'text' && /An earlier image was here/.test(p.text))
  assert.equal(pointers.length, 6)
  for (const p of pointers) {
    const file = /saved at (\S+\.png)/.exec(p.text)?.[1]
    assert.ok(file && fs.existsSync(file), `the pointer names a file that is there: ${p.text}`)
    assert.ok(all.some((x) => x.buf.equals(fs.readFileSync(file))), 'and it is that image')
  }
  assert.ok(JSON.stringify(s.messages).length < before / 2, 'the conversation got smaller')
  assert.equal(trimOldImages(s), 0, 'again: nothing more')
  // where an image is saved is HeartCode's own note: never in a request
  const sent = fitFor(s.messages, { actions: 'tools', vision: true }, 'm')
  assert.ok(!JSON.stringify(sent).includes('"file"'), 'no "file" field goes to a provider')
  assert.equal(sent.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p) => p.type === 'image_url').length, 4)
  // an image that can't be saved anywhere stays
  const kept = [{ role: 'user', content: [image(png(1)), image(png(2))] }]
  assert.equal(pointImages(kept, { keep: 0, most: 0, fileOf: () => '', text: () => 'x' }), 0)
  assert.equal(kept[0].content.length, 2)
})

test('a long conversation is saved in parts: a save writes the newest messages, not all of them again; old session files open as before', () => {
  const root = project()
  const chat = newChat(root)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: {} })
  const big = 'y'.repeat(20_000)
  chat.messages = Array.from({ length: MSG_CHUNK * 5 + 7 }, (_, i) => (i % 2 ? { role: 'tool', tool_call_id: `c${i}`, content: `${i} ${big}` } : { role: 'assistant', content: '', tool_calls: [{ id: `c${i + 1}`, type: 'function', function: { name: 'run_command', arguments: '{"command":"ls"}' } }] }))
  saveChat(chat)
  const file = path.join(root, '.heartcode', 'sessions', `${chat.id}.json`)
  const parts = file.replace(/\.json$/, '.parts')
  const whole = JSON.stringify(chat.messages).length
  assert.ok(fs.statSync(file).size < whole / 2, `the session's file holds the newest messages only: ${fs.statSync(file).size} of ${whole}`)
  assert.deepEqual(readChatFile(file).messages, chat.messages, 'read back: every message, in order')
  assert.deepEqual(loadChat(chat.id, root, { lazy: true }).messages, chat.messages, 'opened lazily (as /resume does): the same')
  // the next save (a step later) writes no part again
  const times = () => Object.fromEntries(fs.readdirSync(parts).map((f) => [f, fs.statSync(path.join(parts, f)).mtimeMs]))
  const was = times()
  chat.messages.push({ role: 'assistant', content: 'one more step' })
  saveChat(chat)
  assert.deepEqual(times(), was, 'no part written again')
  // an old message changed (a result shortened later): its part is written again, the old one goes
  chat.messages[3].content = '[older output, shortened]'
  saveChat(chat)
  const now = times()
  assert.equal(Object.keys(now).length, Object.keys(was).length, 'one part replaced')
  assert.equal(Object.keys(now).filter((f) => !(f in was)).length, 1)
  assert.deepEqual(readChatFile(file).messages, chat.messages)
  // a session saved back in memory and saved again: still nothing written twice
  const back = readChatFile(file)
  back.messages.push({ role: 'user', content: 'resumed' })
  saveChat(back)
  assert.deepEqual(times(), now, 'a resumed session writes no part again either')
  // a session file from before (every message in the file itself): opens, and is in parts from its next save
  const old = newChat(root)
  fs.writeFileSync(path.join(root, '.heartcode', 'sessions', `${old.id}.json`), JSON.stringify({ ...old, turns: chat.turns, messages: chat.messages }))
  const opened = loadChat(old.id, root)
  assert.deepEqual(opened.messages, chat.messages)
  saveChat(opened)
  assert.ok(fs.statSync(path.join(root, '.heartcode', 'sessions', `${old.id}.json`)).size < whole / 2)
  assert.deepEqual(loadChat(old.id, root).messages, chat.messages)
})

test('the conversation before a compaction goes to its part at once, not kept in memory; /rewind and a fork still read it', () => {
  const root = project()
  const chat = newChat(root)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: {} })
  const before = { messages: [{ role: 'user', content: 'x'.repeat(50_000) }], history: [{ task: 'a', answer: 'b' }] }
  chat.snapshots = [shelve(chat, before)]
  assert.deepEqual(Object.keys(chat.snapshots[0]), ['$part'], 'what stays in memory is the part\'s name')
  assert.deepEqual(chat.snapshots[0].messages, before.messages, 'read from its part when asked for (/rewind)')
  chat.messages = [{ role: 'user', content: 'summary' }]
  saveChat(chat)
  assert.deepEqual(loadChat(chat.id, root).snapshots[0].messages, before.messages)
  const copy = forkChat(chat)
  saveChat(copy)
  assert.deepEqual(loadChat(copy.id, root).snapshots[0].messages, before.messages, 'a fork has it too, in its own folder')
  // a chat that is never saved keeps it as it is
  const loose = neverSaved(newChat(root))
  assert.equal(shelve(loose, before), before)
  loose.turns.push(chat.turns[0])
  saveChat(loose)
  assert.ok(!fs.existsSync(path.join(root, '.heartcode', 'sessions', `${loose.id}.json`)), 'and no file is written for it')
})

test('the settings check before each request no longer looks at every model\'s profile', async () => {
  const { settingsStamp } = await import('../src/config.js')
  const models = path.join(HOME, 'models')
  fs.mkdirSync(models, { recursive: true })
  for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(models, `lean-test-${i}.json`), '{}')
  try {
    assert.equal(settingsStamp('models'), '', 'the profiles aren\'t walked (the model in use checks its own file; the watcher tells of the others)')
    fs.mkdirSync(path.join(HOME, 'prompts'), { recursive: true })
    const was = settingsStamp('prompts')
    fs.writeFileSync(path.join(HOME, 'prompts', 'lean-test.md'), '## x\ny\n')
    assert.notEqual(settingsStamp('prompts'), was, 'the small folders are still looked at')
  } finally {
    for (let i = 0; i < 300; i++) fs.rmSync(path.join(models, `lean-test-${i}.json`), { force: true })
    fs.rmSync(path.join(HOME, 'prompts', 'lean-test.md'), { force: true })
  }
})

test('a command that only reads doesn\'t have the project gone through before and after it', async () => {
  const { runTool, projectScans } = await import('../src/tools.js')
  const dir = project({ 'a.txt': 'alpha\n' })
  const ui = { permission: 'all', print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, confirm: async () => true }
  const s = { root: dir, ui, chat: { id: 'scan-test' }, client: { quirks: {} } }
  const was = projectScans()
  assert.match(await runTool('run_command', { command: 'ls' }, s), /a\.txt/)
  assert.match(await runTool('run_command', { command: 'cat a.txt' }, s), /alpha/)
  assert.equal(projectScans(), was, 'ls, cat: no scan')
  const out = await runTool('run_command', { command: 'echo beta > b.txt' }, s)
  assert.equal(projectScans(), was + 2, 'a command that may change files: before and after, as it was')
  assert.match(out, /Files this command changed: .*b\.txt/)
})

test('saved web pages: only each one\'s header is read to list them', async () => {
  const { savePage, listResearch, findResearch, researchDir } = await import('../src/research.js')
  const root = project()
  savePage(root, { url: 'https://example.com/docs/widgets', title: 'Widgets guide', text: `# Widgets\n\n${'body text '.repeat(200_000)}`, query: 'how widgets work' })
  savePage(root, { url: 'https://example.com/long', title: `Long ${'title '.repeat(1200)}`, text: 'short body', query: 'a header longer than the first read' })
  const reads = []
  const real = fs.readSync
  const realAll = fs.readFileSync
  fs.readSync = (fd, buf, ...a) => (reads.push(buf.length), real(fd, buf, ...a))
  let wholes = 0
  fs.readFileSync = (f, ...a) => (String(f).startsWith(researchDir(root)) && wholes++, realAll(f, ...a))
  let all
  try {
    all = listResearch(root)
  } finally {
    fs.readSync = real
    fs.readFileSync = realAll
  }
  assert.equal(all.length, 2)
  assert.ok(reads.every((n) => n <= 4096), `a few KB of each: ${reads}`)
  assert.equal(wholes, 1, 'read whole only when its header is longer than that')
  const page = all.find((r) => r.url === 'https://example.com/docs/widgets')
  assert.equal(page.title, 'Widgets guide')
  assert.equal(page.query, 'how widgets work')
  assert.ok(page.size > 1_000_000)
  assert.match(all.find((r) => r.url === 'https://example.com/long').title, /^Long title/)
  assert.equal(findResearch(root, 'widgets guide')[0]?.title, 'Widgets guide')
})

test('a profile with nothing learned or set is not a file; helper marks are kept only for the models in your list', async () => {
  const { leanHelpers } = await import('../src/config.js')
  const bare = { version: 2, model: 'm', baseUrl: 'http://x/v1', source: 'models.dev', at: 'now', usage: true, context: 128000, contextGuessed: true, known: { context: 1 } }
  assert.equal(holdsNothing(bare), true)
  assert.equal(holdsNothing({ ...bare, source: 'assumed', known: undefined }), true)
  for (const own of [{ tokenRatio: 1.1 }, { largestAccepted: 9 }, { quirks: { noImages: 1 } }, { set: { context: 4096 } }, { imageTest: { ok: true } }, { measured: 9 }, { inputLimit: 9 }, { rateCap: {} }, { source: 'you' }, { source: 'cli' }]) assert.equal(holdsNothing({ ...bare, ...own }), false, JSON.stringify(own))
  const c = { provider: 'p', model: 'one', rotation: { then: [{ provider: 'p', model: 'two' }] }, helpers: { 'p/one': ['hard'], 'p/two': ['ui', 'code'], 'p/gone': ['quick'], 'q/never': ['ui'] } }
  assert.deepEqual(leanHelpers(c).helpers, { 'p/one': ['hard'], 'p/two': ['ui', 'code'] }, 'yours for the listed models stay, word for word')
  assert.equal(leanHelpers({ provider: 'p', model: 'one', helpers: { 'p/gone': ['ui'] } }).helpers, undefined)
})

test('the orchestrator\'s watch asks no model about a worker that has something new to show; the wrap-up makes no request after commands that just worked', async () => {
  const { proofOf } = await import('../src/orchestrator.js')
  const call = (id, command) => ({ role: 'assistant', content: '', tool_calls: [{ id, function: { name: 'run_command', arguments: JSON.stringify({ command }) } }] })
  const h = { changed: new Set(), messages: [call('a', 'ls -la'), { role: 'tool', tool_call_id: 'a', content: 'exit code 0\nfile' }, call('b', 'npm test'), { role: 'tool', tool_call_id: 'b', content: 'exit code 1\nfailed' }] }
  assert.equal(proofOf(h), 0, 'a look around and a failing command: nothing to show')
  h.messages.push(call('c', 'npm test'), { role: 'tool', tool_call_id: 'c', content: 'exit code 0\nok' })
  assert.equal(proofOf(h), 1, 'a command that worked')
  h.changed.add('src/a.js')
  assert.equal(proofOf(h), 2, 'and a file changed')
  // the wrap-up
  const { Session: Agent } = await import('../src/agent.js')
  let asked = 0
  const mk = () => ({ workflow: true, isSub: false, memory: { relevant: () => [], list: () => [] }, ui: { permission: 'default', step() {} }, root: project(), client: { provider: 'p', model: 'me' }, skills: new Map(), team: () => [], engineFor: async () => { asked++; return { client: { chat: async () => ({ content: 'NONE' }) } } }, memoryTask: async () => (asked++, 'NONE'), runs: 1 })
  const wrap = (s, at) => Agent.prototype.wrapUp.call(s, 'run the tests', 'They pass.', undefined, { troubles: [], research: [], turn: { files: {} }, ...at })
  await wrap(mk(), { ran: [{ command: 'npm test', result: 'exit code 0', ok: true }] })
  assert.equal(asked, 0, 'only commands that worked: no request')
  await wrap(mk(), { ran: [{ command: 'npm test', result: 'exit code 1 · 2 failing', ok: false }, { command: 'npm test', result: 'exit code 0', ok: true }] })
  assert.ok(asked > 0, 'a command failed on the way: the wrap-up looks at what is worth keeping, as before')
})

test('a project\'s language servers stop when its last tab closes', async () => {
  const { warmUp, stopServers, serversRunning } = await import('../src/lsp.js')
  const root = fs.realpathSync(project({ 'idle.js': 'setInterval(() => {}, 1000)\n' }))
  const file = path.join(HOME, 'lsp.json')
  const was = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  fs.writeFileSync(file, JSON.stringify({ [root]: { '.x': { server: 'node idle.js', language: 'x' } } }))
  try {
    warmUp(root)
    assert.equal(serversRunning(root), 1, 'started with the session')
    assert.equal(stopServers(root), 1)
    assert.equal(serversRunning(root), 0)
    assert.equal(stopServers(root), 0, 'again: nothing left to stop')
    warmUp(root)
    assert.equal(serversRunning(root), 1, 'a tab opened there again starts them again')
  } finally {
    stopServers(root)
    was === null ? fs.rmSync(file, { force: true }) : fs.writeFileSync(file, was)
  }
})

test('-p in a temp folder writes no session file, unless the session is named or gone on with', async () => {
  const env = { HEART_SNAP_TEMP: '0' } // the sandbox is in the temp folder: here that counts
  const sessions = (dir) => (fs.existsSync(path.join(dir, '.heartcode', 'sessions')) ? fs.readdirSync(path.join(dir, '.heartcode', 'sessions')).filter((f) => /^\d{14}-|^named/.test(f)) : [])
  await fresh({ text: 'A side answer.' })
  const one = await heart(['-p', '-m', FAKE, ...json, 'A side question'], { env })
  assert.equal(one.json?.result, 'A side answer.', one.err.slice(-300))
  assert.deepEqual(sessions(one.cwd), [], 'a one-off run: nothing kept')
  assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(HOME, 'sessions.json'), 'utf8') || '{}')).includes(one.cwd), 'and no line in the index')
  await fresh({ text: 'Kept.' }, { text: 'And again.' })
  const named = await heart(['-p', '-m', FAKE, ...json, '--session-id', 'named-run-1', 'Keep this one'], { env })
  assert.equal(named.json?.result, 'Kept.', named.err.slice(-300))
  assert.deepEqual(sessions(named.cwd), ['named-run-1.json'], 'a session it names is kept')
  const more = await heart(['-p', '-m', FAKE, ...json, '--resume', 'named-run-1', 'Go on'], { env, cwd: named.cwd })
  assert.equal(more.json?.result, 'And again.', more.err.slice(-300))
  assert.equal(JSON.parse(fs.readFileSync(path.join(named.cwd, '.heartcode', 'sessions', 'named-run-1.json'), 'utf8')).turns.length, 2, 'and gone on with')
  // outside a temp folder (the tests' usual setting): kept, as before
  await fresh({ text: 'Here.' })
  const usual = await heart(['-p', '-m', FAKE, ...json, 'In a project'])
  assert.equal(sessions(usual.cwd).length, 1)
})

// ---- the cleanup after an update (tidy.js), on a folder of its own: a temp folder's runs, a project's sessions ----
const id = (n) => `202612${String(10 + (n % 18)).padStart(2, '0')}0000${String(n % 60).padStart(2, '0')}-${(n + 46656).toString(36).slice(-4)}`
const OLD = Date.now() - 3 * 86_400_000
const aged = (file, at = OLD) => fs.utimesSync(file, new Date(at), new Date(at))
function world() {
  const top = fs.mkdtempSync(path.join(process.env.HEART_TEST_ROOT ?? os.tmpdir(), 'tidy-'))
  const home = path.join(top, 'heart')
  const temp = path.join(top, 'T') // stands for the system's temp folder
  const real = path.join(top, 'work', 'app') // a project
  for (const d of [home, path.join(temp, '.heartcode', 'sessions'), path.join(real, '.heartcode', 'sessions')]) fs.mkdirSync(d, { recursive: true })
  const index = {}
  const put = (root, chat, { at = OLD } = {}) => {
    const dir = path.join(root, '.heartcode', 'sessions')
    const file = path.join(dir, `${chat.id}.json`)
    fs.writeFileSync(file, JSON.stringify(chat))
    aged(file, at)
    index[chat.id] = dir
    for (const n of ['meta.json', 'numbers.json']) {
      const f = path.join(dir, n)
      const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
      all[chat.id] = n === 'meta.json' ? { id: chat.id, title: chat.title } : Object.keys(all).length + 1
      fs.writeFileSync(f, JSON.stringify(all))
    }
    fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify(index))
    return file
  }
  const turn = (task) => ({ id: Math.random().toString(36).slice(2, 8), task, at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: {} })
  const chat = (n, root, more = {}) => ({ id: id(n), root, created: '', updated: '', title: `chat ${n}`, messages: [{ role: 'user', content: `q${n}` }, { role: 'assistant', content: `a${n}` }], history: [], turns: [turn(`q${n}`)], log: [], ...more })
  const run = (more = {}) => tidy({ home, chunk: LOG_CHUNK, pointer: POINTER, tempOf: (p) => path.resolve(p) === temp || path.resolve(p).startsWith(temp + path.sep), ...more })
  return { top, home, temp, real, put, chat, run, turn, index: () => JSON.parse(fs.readFileSync(path.join(home, 'sessions.json'), 'utf8')) }
}
const names = (root) => fs.readdirSync(path.join(root, '.heartcode', 'sessions')).filter((f) => !['meta.json', 'numbers.json'].includes(f)).sort()

test('the cleanup after an update: a program\'s one-off runs in a temp folder go, with their parts, outputs and index lines; a project\'s sessions and anything a person did stay', async () => {
  const w = world()
  const runs = Array.from({ length: 5 }, (_, i) => w.chat(i, w.temp))
  for (const c of runs) w.put(w.temp, c)
  fs.mkdirSync(path.join(w.home, 'outputs', runs[0].id), { recursive: true })
  fs.writeFileSync(path.join(w.home, 'outputs', runs[0].id, 'out.txt'), 'x'.repeat(5000))
  fs.mkdirSync(path.join(w.temp, '.heartcode', 'sessions', `${runs[1].id}.parts`))
  fs.writeFileSync(path.join(w.temp, '.heartcode', 'sessions', `${runs[1].id}.parts`, 'abc.json'), '"part"')
  const keep = {
    person: w.chat(10, w.temp, { log: ['♥ a question', 'an answer on the screen'] }), // a person's session there: it has a screen
    goneOn: w.chat(11, w.temp, { turns: [w.turn('one'), w.turn('two')] }), // gone on with (--resume)
    named: { ...w.chat(12, w.temp), id: 'my-own-session-id' }, // named by the program (--session-id)
    renamed: w.chat(13, w.temp, { name: 'kept on purpose' }),
    now: w.chat(14, w.temp), // a run going on (or just over)
  }
  for (const [k, c] of Object.entries(keep)) w.put(w.temp, c, { at: k === 'now' ? Date.now() : OLD })
  const project1 = w.chat(20, w.real) // the same shape, in a project's own folder: never deleted
  w.put(w.real, project1)
  w.index()
  const index = w.index()
  index['20260101000000-gone'] = path.join(w.temp, '.heartcode', 'sessions') // its file went long ago
  index['20260101000001-away'] = path.join(w.top, 'unplugged-disk', 'proj', '.heartcode', 'sessions') // a folder that can't be looked at: kept
  fs.writeFileSync(path.join(w.home, 'sessions.json'), JSON.stringify(index))

  const did = await w.run()
  assert.equal(did.ran, true)
  assert.equal(did.did.runs, 5)
  assert.deepEqual(names(w.temp), Object.values(keep).map((c) => `${c.id}.json`).sort(), 'only the one-off runs went')
  assert.deepEqual(names(w.real), [`${project1.id}.json`], 'the project\'s session is there')
  assert.ok(!fs.existsSync(path.join(w.home, 'outputs', runs[0].id)), 'its saved outputs went with it')
  const after = w.index()
  for (const c of runs) assert.ok(!(c.id in after), 'no line in the index for a session that went')
  assert.ok(!('20260101000000-gone' in after), 'nor for one whose file was gone already')
  assert.ok('20260101000001-away' in after, 'a folder that can\'t be looked at: its line stays')
  for (const c of [...Object.values(keep), project1]) assert.ok(c.id in after)
  for (const n of ['meta.json', 'numbers.json']) {
    const all = JSON.parse(fs.readFileSync(path.join(w.temp, '.heartcode', 'sessions', n), 'utf8'))
    assert.deepEqual(Object.keys(all).sort(), Object.values(keep).map((c) => c.id).sort(), `${n} follows`)
  }
  assert.ok(did.freed > 5000)
  const marker = JSON.parse(fs.readFileSync(path.join(w.home, 'tidy.json'), 'utf8'))
  assert.equal(marker.v, TIDY)
  assert.equal(marker.said, false)
  assert.ok(!fs.existsSync(path.join(w.home, 'tidy.lock')), 'the lock is let go')

  // twice is safe: done (nothing looked at); forced: nothing more to do, nothing lost
  assert.deepEqual(await w.run(), { skipped: 'done' })
  const again = await w.run({ force: true })
  assert.equal(again.ran, true)
  assert.deepEqual([again.did.runs, again.did.sessions, again.did.unreadable, again.did.index], [0, 0, 0, 0])
  assert.deepEqual(names(w.temp), Object.values(keep).map((c) => `${c.id}.json`).sort())
  assert.deepEqual(names(w.real), [`${project1.id}.json`])
})

test('the cleanup: another HeartCode has the lock: skipped; a lock left by one that is gone: taken over', async () => {
  const w = world()
  w.put(w.temp, w.chat(1, w.temp))
  fs.writeFileSync(path.join(w.home, 'tidy.lock'), `${process.ppid} ${Date.now()}`) // a process that is alive
  assert.deepEqual(await w.run(), { skipped: 'another HeartCode is cleaning up' })
  assert.equal(names(w.temp).length, 1, 'nothing touched')
  assert.ok(!fs.existsSync(path.join(w.home, 'tidy.json')), 'not marked done: the next start tries again')
  assert.equal(tidyLock(w.home), null)
  fs.writeFileSync(path.join(w.home, 'tidy.lock'), `999999999 ${Date.now()}`) // killed half way
  const did = await w.run()
  assert.equal(did.ran, true)
  assert.equal(names(w.temp).length, 0)
})

test('the cleanup: an image becomes a pointer only when its file is still on disk; the old conversations and branches too; /resume, /rewind and /tree read the same as before', async () => {
  const w = world()
  const c = w.chat(30, w.real, { log: ['♥ look at the page', 'done'] })
  const out = path.join(w.home, 'outputs', c.id)
  const have = shots(7, out) // saved, and still there
  const lost = shots(3, path.join(w.top, 'lost'), 20) // these were deleted since
  for (const x of lost) fs.rmSync(x.file)
  const elsewhere = shots(1, path.join(w.top, 'downloads'), 40)[0] // not in HeartCode's folder: named in its message
  const msg = (x, text = 'The images from the tool calls above.') => ({ role: 'user', content: [{ type: 'text', text }, image(x.buf)] })
  const live = [{ role: 'system', content: 'sys' }, msg(lost[0]), msg(have[0]), msg(have[1]), msg(elsewhere, `Also saved: ${elsewhere.file})`), msg(have[2]), msg(have[3]), msg(have[4]), msg(have[5]), msg(have[6])]
  const before = { messages: [{ role: 'system', content: 'sys' }, msg(lost[1]), msg(have[0]), msg(have[1]), msg(have[2]), msg(have[3]), msg(have[4])], history: [] }
  const longLog = Array.from({ length: LOG_CHUNK * 2 + 5 }, (_, i) => `screen line ${i}`)
  const branch = { id: 'b1', left: new Date().toISOString(), state: { messages: [{ role: 'system', content: 'sys' }, msg(lost[2]), msg(have[0]), msg(have[1]), msg(have[2]), msg(have[3]), msg(have[4])], history: [], turns: [w.turn('old way')], log: longLog }, tip: {} }
  // as an older HeartCode wrote it: the old conversation and the branch in parts, the branch's log whole in its part
  const parts = path.join(w.real, '.heartcode', 'sessions', `${c.id}.parts`)
  fs.mkdirSync(parts, { recursive: true })
  const part = (v) => {
    const text = JSON.stringify(v)
    const h = crypto.createHash('sha1').update(text).digest('hex').slice(0, 24)
    fs.writeFileSync(path.join(parts, `${h}.json`), text)
    return h
  }
  const file = w.put(w.real, { ...c, messages: live, snapshots: [{ $part: part(before) }], epoch: 1, branches: [{ $branch: part(branch) }, { $branch: part({ ...branch, id: 'b2' }) }] })
  const original = fs.readFileSync(file)
  const opened = loadChat(c.id, w.real)
  const sizeBefore = sizeOf(file) + sizeOf(parts)
  const count = (messages, type) => messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p) => p.type === type && (type !== 'text' || /An earlier image was here/.test(p.text))).length

  const did = await w.run()
  assert.equal(did.did.sessions, 1)
  const now = loadChat(c.id, w.real)
  // the conversation: 9 images, the newest 4 stay; of the 5 older, the one whose file is gone stays an image
  assert.equal(count(now.messages, 'image_url'), 5, 'the newest 4, and the one that is nowhere on disk')
  assert.equal(count(now.messages, 'text'), 4)
  assert.deepEqual(now.messages[1], live[1], 'the image whose file is gone: untouched')
  assert.match(now.messages[4].content[1].text, new RegExp(elsewhere.file.replace(/[.\\/]/g, '\\$&')), 'one saved outside HeartCode\'s folder: found by the path its message names')
  for (const m of now.messages) for (const p of Array.isArray(m.content) ? m.content : []) {
    const f = /saved at (\S+\.png)/.exec(p.text ?? '')?.[1]
    if (f) assert.ok(fs.existsSync(f), 'every pointer names a file that is there')
  }
  assert.equal(now.messages.length, opened.messages.length)
  assert.deepEqual(now.turns, opened.turns)
  assert.deepEqual(now.log, opened.log)
  // /rewind's old conversation and /tree's branches: read, the same but for the images now pointers
  assert.equal(count(now.snapshots[0].messages, 'image_url'), 5, '6 images: the newest 4, and the lost one')
  assert.equal(count(now.snapshots[0].messages, 'text'), 1)
  assert.equal(now.branches.length, 2)
  assert.deepEqual(now.branches[0].state.log, longLog, 'a branch\'s screen: every line, in order')
  assert.deepEqual(now.branches.map((b) => b.id), ['b1', 'b2'])
  assert.equal(count(now.branches[0].state.messages, 'image_url'), 5)
  assert.ok(sizeOf(file) + sizeOf(parts) < sizeBefore, `smaller: ${sizeBefore} → ${sizeOf(file) + sizeOf(parts)}`)
  // the two branches' logs are the same parts now (written once)
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  const logsOf = (b) => JSON.parse(fs.readFileSync(path.join(parts, `${b.$branch}.json`), 'utf8')).state.log.filter((l) => l?.$log).map((l) => l.$log)
  assert.equal(logsOf(raw.branches[0]).length, 2)
  assert.deepEqual(logsOf(raw.branches[0]), logsOf(raw.branches[1]))
  const moved = fs.readdirSync(parts).filter((f) => fs.readFileSync(path.join(parts, f), 'utf8').startsWith('{"$moved"'))
  assert.equal(moved.length, 3, 'each old part (the old conversation, the two branches) points to its new one')
  // a HeartCode that had the session open since before the cleanup saves it with the old parts' names: all still found
  const lean = fs.readFileSync(file)
  fs.writeFileSync(file, original)
  const viaOld = loadChat(c.id, w.real)
  assert.equal(count(viaOld.snapshots[0].messages, 'text'), 1, 'the old name leads to the new part')
  assert.deepEqual(viaOld.branches[0].state.log, longLog)
  assert.deepEqual(loadChat(c.id, w.real, { lazy: true }).snapshots[0].messages, now.snapshots[0].messages, 'opened lazily too')
  fs.writeFileSync(file, lean)
  // saved again by today's HeartCode: still whole
  now.messages.push({ role: 'user', content: 'go on' })
  saveChat(now)
  const saved = loadChat(c.id, w.real)
  assert.equal(count(saved.snapshots[0].messages, 'image_url'), 5)
  assert.deepEqual(saved.branches[0].state.log, longLog)
  // twice: nothing more changes
  const partNames = () => fs.readdirSync(parts).sort().join()
  const was = partNames()
  aged(file)
  const again = await w.run({ force: true })
  assert.equal(again.did.sessions, 0, 'a second pass finds nothing to do')
  assert.equal(partNames(), was)
})

test('the cleanup: a session file that can\'t be opened and wasn\'t touched for a week goes; profiles that hold nothing go, the others stay as they are', async () => {
  const w = world()
  const dir = path.join(w.real, '.heartcode', 'sessions')
  const good = w.chat(40, w.real)
  w.put(w.real, good)
  const broken = path.join(dir, `${id(41)}.json`)
  fs.writeFileSync(broken, '{"id": "cut off in the mid')
  aged(broken, Date.now() - 30 * 86_400_000)
  const fresh1 = path.join(dir, `${id(42)}.json`)
  fs.writeFileSync(fresh1, 'not json either')
  aged(fresh1) // three days: left (a week isn't over)
  const models = path.join(w.home, 'models')
  fs.mkdirSync(models)
  const bare = { version: 2, model: 'm', baseUrl: 'http://x/v1', source: 'models.dev', at: 'now', usage: true, context: 128000, contextGuessed: true, known: { context: 1 } }
  const files = { 'bare.json': bare, 'assumed.json': { ...bare, source: 'assumed', known: undefined }, 'learned.json': { ...bare, tokenRatio: 1.2, largestAccepted: 5000 }, 'yours.json': { ...bare, source: 'you', set: { context: 4096 } }, 'tested.json': { ...bare, imageTest: { ok: true, at: 1 } }, 'quirk.json': { ...bare, quirks: { noImages: 5 } } }
  for (const [f, p] of Object.entries(files)) fs.writeFileSync(path.join(models, f), JSON.stringify(p))
  fs.writeFileSync(path.join(models, 'odd.json'), 'not a profile')
  let did = await w.run()
  assert.equal(did.did.unreadable, 1)
  assert.deepEqual(names(w.real), [`${good.id}.json`, path.basename(fresh1)].sort())
  assert.deepEqual(fs.readdirSync(models).sort(), ['bare.json', 'learned.json', 'odd.json', 'quirk.json', 'tested.json', 'yours.json'], 'without models.dev\'s list on disk, its word isn\'t thrown away; a guess is')
  fs.writeFileSync(path.join(w.home, 'prices.json'), '{}')
  did = await w.run({ force: true })
  assert.equal(did.did.profiles, 1)
  assert.deepEqual(fs.readdirSync(models).sort(), ['learned.json', 'odd.json', 'quirk.json', 'tested.json', 'yours.json'])
  for (const f of ['learned.json', 'yours.json', 'tested.json', 'quirk.json']) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(models, f), 'utf8')), files[f], `${f}: as it was`)
})

test('the cleanup\'s notice: once, to a person, only when what went is worth a line', async () => {
  assert.equal(tidyText(0), null, 'never "0 bytes"')
  assert.equal(tidyText(WORTH - 1), null)
  assert.equal(tidyText(70e6), 'HeartCode cleaned up 70 MB of old data it no longer needs · /settings → Disk use')
  assert.equal(tidyText(1.34e9), 'HeartCode cleaned up 1.3 GB of old data it no longer needs · /settings → Disk use')
  const { tidyOnce } = await import('../src/snapshots.js')
  const file = path.join(HOME, 'tidy.json')
  const was = process.env.HEART_NO_TIDY
  delete process.env.HEART_NO_TIDY
  try {
    const said = []
    fs.writeFileSync(file, JSON.stringify({ v: TIDY, freed: 70e6, said: false }))
    tidyOnce() // a program's run: says nothing, and leaves it for a person's session
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).said, false)
    tidyOnce((t) => said.push(t))
    tidyOnce((t) => said.push(t))
    assert.deepEqual(said, ['HeartCode cleaned up 70 MB of old data it no longer needs · /settings → Disk use'], 'once')
    fs.writeFileSync(file, JSON.stringify({ v: TIDY, freed: 2000, said: false }))
    tidyOnce((t) => said.push(t))
    assert.equal(said.length, 1, 'a few kB: not worth a line')
  } finally {
    was === undefined || (process.env.HEART_NO_TIDY = was)
    fs.rmSync(file, { force: true })
  }
})

test('the cleanup runs beside a -p run too, in a worker, and the answer doesn\'t wait for it', async () => {
  // this sandbox's own folders only: a HeartCode folder of its own, whose index names a project in the sandbox
  const home = fs.mkdtempSync(path.join(process.env.HEART_TEST_ROOT ?? os.tmpdir(), 'tidy-home-'))
  fs.cpSync(path.join(HOME, 'config.json'), path.join(home, 'config.json'))
  fs.mkdirSync(path.join(home, 'models'))
  fs.writeFileSync(path.join(home, 'models', 'bare.json'), JSON.stringify({ version: 2, model: 'm', baseUrl: 'http://x/v1', source: 'assumed', at: 'now', usage: true, context: 128000, contextGuessed: true }))
  await fresh({ text: 'Answered.', delay: 1500 })
  const r = await heart(['-p', '-m', FAKE, ...json, 'A question'], { env: { HEART_HOME: home, HEART_NO_TIDY: '0' } })
  assert.equal(r.json?.result, 'Answered.', r.err.slice(-300))
  const marker = JSON.parse(fs.readFileSync(path.join(home, 'tidy.json'), 'utf8'))
  assert.equal(marker.v, TIDY)
  assert.equal(marker.said, false, 'nothing is said in a program\'s run')
  assert.ok(!fs.existsSync(path.join(home, 'models', 'bare.json')))
  assert.ok(!/cleaned up/.test(r.out + r.err))
})
