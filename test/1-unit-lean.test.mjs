// What HeartCode no longer wastes: images sent again and again, a session written whole every few seconds, a stat of
// every model's profile before each request, session files for a program's one-off runs, the project gone through for a
// command that only reads…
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
const { holdsNothing } = await import('../src/tidy.js')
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
