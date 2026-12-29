// HeartCode's own functions, called directly: real code, real files in the sandbox, no model.
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { project, config, deal } from './lib.mjs'
const test = deal(globalThis.PART ?? 0, 2) // part of the file's tests: see the thin files that import this one

const { droppedPaths, wrapAnsi, markdownRows, rank } = await import('../src/ui.js')
const { stripThink } = await import('../src/client.js')
const { hideSecrets } = await import('../src/config.js')
const { setSetting, SETTING_INFO, solidPng } = await import('../src/settings.js')
const { newChat, saveChat, readChatFile, loadChat, listChats, chatInfo, resolveChat, PH } = await import('../src/sessions.js')
const { resultBlock } = await import('../src/result.js')
const { repairJson, repairCall, callProblems, exampleCall } = await import('../src/repair.js')
const { shrink, headTail } = await import('../src/background.js')

test('a dropped file goes in quoted, however the terminal sent it', () => {
  const dir = project({ 'my shot 1.png': 'x', "it's.txt": 'y', 'plain.txt': 'z' })
  const shot = path.join(dir, 'my shot 1.png')
  assert.equal(droppedPaths(shot.replace(/ /g, '\\ ')), `'${shot}' `) // macOS Terminal: "\ "
  assert.equal(droppedPaths(`'${shot}'`), `'${shot}' `) // already quoted: not twice
  assert.equal(droppedPaths(`"${shot}"`), `'${shot}' `)
  assert.equal(droppedPaths(`${path.join(dir, 'plain.txt')} ${shot.replace(/ /g, '\\ ')}`), `'${path.join(dir, 'plain.txt')}' '${shot}' `) // two files
  assert.equal(droppedPaths(path.join(dir, "it's.txt").replace(/'/g, "\\'")), `"${path.join(dir, "it's.txt")}" `) // a quote inside: double quotes
  assert.equal(droppedPaths('hello world'), undefined) // text: untouched
  assert.equal(droppedPaths(path.join(dir, 'missing.png')), undefined)
})

test('a macOS screenshot name (a narrow space before PM) stays one path', () => {
  const dir = project({ 'Screenshot 2026-12-10 at 3.35.03 PM.png': 'x' })
  const f = path.join(dir, 'Screenshot 2026-12-10 at 3.35.03 PM.png')
  assert.equal(droppedPaths(f.replace(/ /g, '\\ ')), `'${f}' `)
})

test('thinking in a reply: a leading <think> block is taken out, the answer kept', () => {
  assert.equal(stripThink('<think>plan it</think>The answer'), 'The answer')
  assert.equal(stripThink('<thought>gemini thinks</thought> Hi'), 'Hi')
  assert.equal(stripThink('<think>still thinking'), '') // open: all of it is thinking so far
  assert.equal(stripThink('reasoning…</think>answer', true), 'answer') // a model that thinks and leaves out the opening tag
  assert.equal(stripThink('reasoning…</think>answer', false), 'reasoning…</think>answer') // one that doesn't think: left as it is
  assert.equal(stripThink('use <think> tags like this'), 'use <think> tags like this') // only mentioned: kept
})

test('API keys are hidden from what a model would see', () => {
  const keys = Object.values(config().providers).map((p) => p.apiKey).filter((k) => typeof k === 'string' && k.length >= 8)
  if (!keys.length) return // no keys in this setup
  const text = `config: ${keys.map((k) => `"apiKey": "${k}"`).join(', ')}`
  const out = hideSecrets(text)
  for (const k of keys) assert.ok(!out.includes(k), 'a key got through')
  assert.ok(out.includes('[an API key, hidden]'))
})

test('settings are checked the same way everywhere (the page, the manage tool)', () => {
  const cfg = { providers: {} }
  assert.throws(() => setSetting(cfg, 'theme', 'nope'), /theme/)
  assert.throws(() => setSetting(cfg, 'effort', 'max'), /effort/)
  assert.throws(() => setSetting(cfg, 'logDays', 0), /logDays/)
  assert.throws(() => setSetting(cfg, 'autoCompact', 'yes'), /on or off/)
  assert.throws(() => setSetting(cfg, 'no-such', 1), /no setting/)
  assert.throws(() => setSetting(cfg, 'permissions', 'plan'), /plan/)
  setSetting(cfg, 'effort', 'high')
  assert.equal(cfg.effort, 'high')
  setSetting(cfg, 'effort', 'default')
  assert.equal(cfg.effort, undefined)
  // the time limits keep each other sensible: Stalled is never below Give up
  const notes = setSetting(cfg, 'replyStart', 120)
  assert.equal(cfg.replyStart, 120)
  assert.ok(cfg.replyIdle >= 120 && notes.length === 1)
  for (const k of Object.keys(SETTING_INFO)) assert.ok(SETTING_INFO[k][0] && SETTING_INFO[k][1], `${k} says what it takes and does`)
})

test('a chat saves and loads back the same, long ones in parts', () => {
  const root = project({ 'a.txt': 'one\n' })
  const chat = newChat(root)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: { 'a.txt': 'x'.repeat(5000) } })
  chat.log = Array.from({ length: 4500 }, (_, i) => `line ${i}`) // more than two chunks
  chat.messages = [{ role: 'user', content: 'hello' }]
  chat.branches = [{ id: 'b1', left: new Date().toISOString(), state: { messages: [], history: [], turns: [{ id: 't0', task: 'old', files: { 'a.txt': 'y'.repeat(6000) } }], log: ['old'] }, tip: { 'a.txt': 'tip' } }]
  saveChat(chat)
  const file = path.join(root, '.heartcode', 'sessions', `${chat.id}.json`)
  const back = readChatFile(file)
  assert.deepEqual(back.log, chat.log)
  assert.deepEqual(back.turns[0].files, chat.turns[0].files)
  assert.deepEqual(back.branches, chat.branches)
  assert.ok(fs.statSync(file).size < 50_000, 'the big parts are written apart, not in the session file')
  // saving again doesn't write the log's full chunks again
  const parts = path.join(root, '.heartcode', 'sessions', `${chat.id}.parts`)
  const times = Object.fromEntries(fs.readdirSync(parts).map((f) => [f, fs.statSync(path.join(parts, f)).mtimeMs]))
  chat.log.push('one more line')
  saveChat(chat)
  for (const [f, t] of Object.entries(times)) if (fs.existsSync(path.join(parts, f))) assert.equal(fs.statSync(path.join(parts, f)).mtimeMs, t, `${f} written again`)
  assert.deepEqual(readChatFile(file).log, chat.log)
})

test('a chat opened lazily: the end of the log now, the rest of it, the snapshots and the branches when asked; saved again, nothing is lost', () => {
  const root = project({ 'a.txt': 'one\n' })
  const chat = newChat(root)
  chat.turns.push({ id: 't1', task: 'hello', at: new Date().toISOString(), msgIndex: 0, histIndex: 0, logIndex: 0, files: { 'a.txt': 'x'.repeat(5000) } })
  chat.log = Array.from({ length: 10_500 }, (_, i) => `line ${i}`) // five parts and a tail
  chat.messages = [{ role: 'user', content: 'hello' }]
  chat.snapshots = [{ messages: [{ role: 'user', content: 'before the compaction' }], history: [] }]
  chat.branches = [{ id: 'b1', left: new Date().toISOString(), state: { messages: [], history: [], turns: [{ id: 't0', task: 'old', files: { 'a.txt': 'y'.repeat(6000) } }], log: ['old'] }, tip: { 'a.txt': 'tip' } }]
  saveChat(chat)
  const file = path.join(root, '.heartcode', 'sessions', `${chat.id}.json`)
  const parts = path.join(root, '.heartcode', 'sessions', `${chat.id}.parts`)
  const before = fs.readdirSync(parts).sort()
  const lazy = readChatFile(file, { lazy: true })
  assert.equal(lazy.log.length, 10_500)
  assert.equal(lazy.log[0], PH, 'the first part is not read')
  assert.equal(lazy.log[10_499], 'line 10499', 'the end is')
  assert.equal(lazy.lazyLog.load(1)[5], 'line 2005', 'a part reads on its own')
  assert.ok(!Object.keys(lazy).includes('branches') && !Object.keys(lazy).includes('snapshots'), 'not read in yet')
  // saved as it is (nothing asked for): every part still there, nothing written out of it
  lazy.messages.push({ role: 'assistant', content: 'hi' })
  saveChat(lazy)
  assert.deepEqual(fs.readdirSync(parts).sort(), before, 'no part lost or added')
  const again = readChatFile(file)
  assert.deepEqual(again.log, chat.log)
  assert.deepEqual(again.branches, chat.branches)
  assert.deepEqual(again.snapshots, chat.snapshots)
  assert.equal(again.messages.length, 2)
  // asked for: they read in
  const asked = readChatFile(file, { lazy: true })
  assert.equal(asked.branches[0].state.turns[0].files['a.txt'].length, 6000)
  assert.equal(asked.snapshots[0].messages[0].content, 'before the compaction')
  assert.ok(Object.keys(asked).includes('branches'))
  assert.equal(resolveChat(readChatFile(file, { lazy: true })).branches.length, 1)
  // the list and the info don't read the session
  assert.equal(listChats(root).find((c) => c.id === chat.id).count, 1)
  assert.equal(chatInfo(chat.id, root).root, root)
  assert.equal(loadChat(chat.id, root, { lazy: true }).turns.length, 1)
})

test('a chat with a part gone still opens', () => {
  const root = project()
  const chat = newChat(root)
  chat.turns.push({ id: 't1', task: 'hi', at: '', msgIndex: 0, histIndex: 0, logIndex: 0, files: { 'big.txt': 'z'.repeat(9000) } })
  chat.log = ['x']
  saveChat(chat)
  const parts = path.join(root, '.heartcode', 'sessions', `${chat.id}.parts`)
  for (const f of fs.readdirSync(parts)) fs.rmSync(path.join(parts, f))
  const back = readChatFile(path.join(root, '.heartcode', 'sessions', `${chat.id}.json`))
  assert.ok(back, 'it opens')
  assert.equal(back.turns[0].task, 'hi')
})

test('Markdown on old lines: the same result, fast on a long chat', () => {
  const lines = Array.from({ length: 50_000 }, (_, i) => (i % 50 ? `plain line ${i}` : `**bold** and \`code\` ${i}`))
  const t = performance.now()
  const out = markdownRows(lines)
  assert.equal(out.length, lines.length)
  assert.ok(performance.now() - t < 2000, `took ${Math.round(performance.now() - t)} ms`)
})

test('wrapping keeps every row within the width', () => {
  for (const cols of [10, 40, 120]) for (const row of wrapAnsi('\x1b[31m' + 'word '.repeat(80) + '\x1b[0m', cols)) assert.ok(row.replace(/\x1b\[[0-9;]*m/g, '').length <= cols)
})

test('the / menu ranks the closest command first', () => {
  const items = ['/select_model', '/settings', '/effort', '/exit', '/export'].map((value) => ({ value }))
  assert.equal(rank(items, '/eff')[0].value, '/effort')
  assert.equal(rank(items, '/sm')[0].value, '/select_model')
})

test('the image test picture is a valid PNG of one colour', () => {
  const png = solidPng([220, 30, 30], 8)
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  const idat = png.indexOf('IDAT')
  const len = png.readUInt32BE(idat - 4)
  const rows = zlib.inflateSync(png.subarray(idat + 4, idat + 4 + len))
  assert.equal(rows.length, 8 * (1 + 8 * 3))
  assert.deepEqual([...rows.subarray(1, 4)], [220, 30, 30])
})

test('the Result block: the last one counts, each line read', () => {
  const b = resultBlock('Fixed it.\n\n### Result\n- ✅ Login works: tested\n☑️ Docs updated\n🟡 Tests: 3 of 4\n❓ Deploy now?\nsome note')
  assert.equal(b.items.length, 4)
  assert.deepEqual(b.items.map((x) => x.state), ['done', 'unchecked', 'partly', 'question'])
  assert.ok(b.waiting && b.partly && !b.failed)
  assert.equal(resultBlock('**Result:**\n❌ build fails').failed, true)
  assert.equal(resultBlock('All done, nothing else.'), null)
})

test('cache marks: on the system prompt and the latest message only, the rest as it was', async () => {
  const { cacheMarks } = await import('../src/client.js')
  const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'a' }, { role: 'assistant', content: '', tool_calls: [{ id: 'x' }] }, { role: 'tool', content: 'result', tool_call_id: 'x' }]
  const out = cacheMarks(msgs)
  assert.deepEqual(out[0].content, [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }])
  assert.equal(out[1].content, 'a')
  assert.deepEqual(out[2], msgs[2])
  assert.deepEqual(out[3].content, [{ type: 'text', text: 'result', cache_control: { type: 'ephemeral' } }])
  assert.equal(msgs[0].content, 'sys', 'the messages given are not changed')
})

test('old tool output: cut once the model has moved on (10 turns), a few at a time; the newest kept whole', async () => {
  const { trimOldResults } = await import('../src/agent.js')
  const big = 'x'.repeat(5000)
  const s = { messages: [{ role: 'system', content: 's' }], chat: { id: 'trim-test', outputs: {} } }
  const tool = (i) => [{ role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, function: { name: 'run_command', arguments: '{"command":"ls"}' } }] }, { role: 'tool', tool_call_id: `c${i}`, content: big }]
  for (let i = 0; i < 3; i++) s.messages.push(...tool(i))
  for (let i = 0; i < 12; i++) s.messages.push({ role: 'assistant', content: `turn ${i}` })
  trimOldResults(s)
  assert.equal(s.messages.filter((m) => m.role === 'tool' && m.content === big).length, 3, 'three old ones: not yet (they go a few at a time)')
  s.messages.splice(1, 0, ...tool(9))
  trimOldResults(s)
  assert.equal(s.messages.filter((m) => m.role === 'tool' && m.content === big).length, 0, 'four old ones: cut together')
  for (let i = 10; i < 12; i++) s.messages.push(...tool(i))
  trimOldResults(s)
  assert.equal(s.messages.filter((m) => m.role === 'tool' && m.content === big).length, 2, 'the newest are kept whole')
})

test('read a file by symbol or outline: JS, Python, Go, Rust', async () => {
  const { readFileTool } = await import('../src/tools.js')
  const dir = project({
    'a.js': 'export function one() {\n  return 1\n}\nclass K {\n  two(x) {\n    if (x) {\n      return 2\n    }\n  }\n}\n',
    'b.py': 'class S:\n    def load(self):\n        return 1\n\ndef helper():\n    return 2\n',
    'c.go': 'package m\nfunc (s *T) Start() error {\n\treturn nil\n}\n',
    'd.rs': 'impl P {\n    pub fn new() -> Self {\n        P {}\n    }\n}\n',
  })
  const r = (f, o) => readFileTool(dir, f, undefined, undefined, 400, o)
  assert.match(r('a.js', { symbol: 'two' }), /\(a\.js: two is lines 5-9/)
  assert.match(r('a.js', { outline: true }), /1\| export function one[\s\S]*4\| class K[\s\S]*5\| two\(x\)/)
  assert.match(r('b.py', { symbol: 'load' }), /lines 2-3/)
  assert.match(r('b.py', { symbol: 'S' }), /lines 1-3/)
  assert.match(r('c.go', { symbol: 'Start' }), /lines 2-4/)
  assert.match(r('d.rs', { symbol: 'new' }), /lines 2-4/)
  assert.match(r('b.py', { symbol: 'nope' }), /^error: no "nope".*load/)
})

test('after an edit: a file that no longer parses is said (JS, JSON, Python, shell), one that does is not', async () => {
  const { syntaxError } = await import('../src/syntax.js')
  assert.match(await syntaxError('src/a.js', 'function x( {'), /src\/a\.js:1[\s\S]*SyntaxError/)
  assert.equal(await syntaxError('src/a.js', 'export const ok = 1\n'), '')
  assert.match(await syntaxError('b.json', '{"a":1,}'), /JSON/)
  assert.equal(await syntaxError('b.json', '{"a":1}'), '')
  assert.match(await syntaxError('c.py', 'def f(:\n  pass'), /SyntaxError/)
  assert.equal(await syntaxError('c.py', 'x = 1\n'), '')
  assert.match(await syntaxError('d.sh', 'if then fi'), /syntax error/)
  assert.equal(await syntaxError('e.md', '# anything'), '', 'a kind of file nothing checks: nothing said')
})

test('command output is shrunk: progress, repeats and blanks go, errors stay, a long one keeps head and tail', () => {
  const raw = '\x1b[32mok\x1b[0m\n\n\n10%\r50%\r100%\nretry 1\nretry 2\nretry 3\nerror: bad 1\nerror: bad 2\nerror: bad 2\nend\n'
  assert.equal(shrink(raw), 'ok\n100%\nretry 3  (×3)\nerror: bad 1\nerror: bad 2  (×2)\nend') // errors with different text are kept apart
  const long = ['first', ...Array.from({ length: 2000 }, (_, i) => `line ${'x'.repeat(i % 7)}${i}`), 'Error: the one that matters', ...Array.from({ length: 2000 }, (_, i) => `after ${'y'.repeat(i % 5)}${i}`), 'last'].join('\n')
  const cut = headTail(long, 4000, '/tmp/all.log')
  assert.ok(cut.length < 4600 && cut.startsWith('first') && cut.endsWith('last') && cut.includes('/tmp/all.log') && cut.includes('Error: the one that matters'))
  assert.equal(headTail('short', 4000), 'short')
})

test('a broken tool call is mended where it is clear, and said exactly where it is not', () => {
  const read = { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'] } }
  const run = { name: 'run_command', parameters: { type: 'object', properties: { command: { type: 'string' }, wait: { type: 'integer' } }, required: ['command'] } }
  const mcp = { name: 'fetch_page', parameters: { type: 'object', properties: { file_path: { type: 'string' }, url: { type: 'string' } }, required: ['url'] } }
  const defs = [read, run, mcp]
  assert.deepEqual(repairJson('```json\n{"a": 1,}\n```').value, { a: 1 }) // fences and a trailing comma
  assert.deepEqual(repairJson("{'a': 'it\\'s', 'b': [1, 2,]}").value, { a: "it's", b: [1, 2] }) // single quotes
  assert.deepEqual(repairJson('{"a": "line 1\nline 2\tx"}').value, { a: 'line 1\nline 2\tx' }) // raw newline and tab in a string
  assert.deepEqual(repairJson(JSON.stringify('{"a":1}')).value, { a: 1 }) // JSON inside a string
  assert.deepEqual(repairJson('Here: {"a": 1} done').value, { a: 1 })
  assert.ok(repairJson('{"a": ').error)
  const names = (n) => repairCall(n, '{"path":"a.js"}', defs).name
  assert.equal(names('Read_File'), 'read_file')
  assert.equal(names('read-file'), 'read_file')
  assert.equal(names('functions.read_file'), 'read_file')
  assert.equal(names('default_api:read_file'), 'read_file')
  assert.equal(names('nothing'), 'nothing') // no tool like it: left as it is
  assert.deepEqual(repairCall('run_command', '{"cmd": "ls"}', defs).args, { command: 'ls' }) // an abbreviation
  assert.deepEqual(repairCall('fetch_page', '{"filePath": "a", "url": "u"}', defs).args, { file_path: 'a', url: 'u' }) // camelCase of a property
  assert.deepEqual(repairCall('read_file', '{"file_path": "a.js"}', defs).args, { path: 'a.js' }) // words within
  assert.deepEqual(repairCall('read_file', '{"line": 3, "path": "a"}', defs).args, { line: 3, path: 'a' }) // two properties alike (start_line, end_line): left
  assert.deepEqual(repairCall('read_file', '{"path": "a", "file": "b"}', defs).args, { path: 'a', file: 'b' }) // its place is taken: left
  const bad = repairCall('run_command', '{"command": ls}', defs)
  assert.match(bad.error, /not valid JSON[\s\S]*run_command \{"command":"npm test"\}/) // what was wrong, and an example
  assert.match(repairCall('run_command', '[1]', defs).error, /one JSON object, not a list/)
  assert.deepEqual(callProblems(run, {}), ['"command" is required'])
  assert.deepEqual(callProblems(run, { command: 'ls' }), [])
  assert.deepEqual(callProblems(run, { command: { a: 1 } }), ['"command" must be text, not an object'])
  assert.deepEqual(callProblems(run, { edits: [] }), []) // a form the tool takes itself
  const lsp = { name: 'lsp', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['hover'] }, line: { type: 'integer' }, files: { type: 'array', items: { type: 'string' } } }, required: ['action', 'line', 'files'] } }
  assert.equal(exampleCall(lsp), 'lsp {"action":"hover","line":1,"files":["src/index.js"]}')
})

test('a project\'s check commands are found from what is on disk', async () => {
  const { checkCommands } = await import('../src/tools.js')
  const dir = project({ 'package.json': JSON.stringify({ scripts: { test: 'x', build: 'y', start: 'z', lint: 'l' } }), Makefile: 'test:\n\techo\ndeploy:\n\techo\n', 'Cargo.toml': '', 'pytest.ini': '' })
  assert.deepEqual(checkCommands(dir), ['npm test', 'npm run build', 'npm run lint', 'make test', 'cargo test', 'pytest'])
  assert.deepEqual(checkCommands(project({ 'go.mod': 'module x' })), ['go test ./...'])
  assert.deepEqual(checkCommands(project()), [])
})

test('the files summary: tool edits with their line counts, shell changes by comparison, nothing when nothing changed', async () => {
  const { fileState, filesChanged, renderFiles } = await import('../src/summary.js')
  const dir = project({ 'a.js': 'one\ntwo\nthree\n', 'old.js': 'x\n', 'keep.js': 'k\n' })
  const before = await fileState(dir)
  assert.deepEqual(await filesChanged(dir, before, { files: {} }), [])
  fs.writeFileSync(path.join(dir, 'a.js'), 'one\nTWO\nthree\nfour\n') // a tool edit: +2 −1
  fs.writeFileSync(path.join(dir, 't.js'), 'a\nb\n') // a new one
  fs.rmSync(path.join(dir, 'old.js')) // by shell
  const list = await filesChanged(dir, before, { files: { 'a.js': 'one\ntwo\nthree\n', 't.js': null } })
  assert.deepEqual(list.map((f) => [f.path, f.status, f.added, f.removed, f.shell]), [['a.js', 'changed', 2, 1, false], ['old.js', 'deleted', 0, 0, true], ['t.js', 'created', 2, 0, false]])
  const text = renderFiles(list).join('\n').replace(/\x1b\[[0-9;]*m/g, '')
  assert.match(text, /changed\s+a\.js \+2 −1/)
  assert.match(text, /created\s+t\.js \+2/)
  assert.match(text, /deleted\s+old\.js \(by shell\)/)
  assert.deepEqual(renderFiles([]), [])
})

test('snapshots: every file back as it was (shell changes too), the project\'s own git untouched, ignored folders left alone', async () => {
  const { snapshot, restore, shadowDir, forget, haveGit } = await import('../src/snapshots.js')
  if (!haveGit()) return
  const { execFileSync } = await import('node:child_process')
  const dir = project({ 'a.txt': 'one\ntwo\n', 'old.txt': 'bye\n', 'sub/deep.txt': 'deep\n', '.gitignore': 'secret.txt\n', 'secret.txt': 's\n'})
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
  g('init', '-q'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first')
  fs.mkdirSync(path.join(dir, 'node_modules/x'), { recursive: true }) // (the project's git leaves it out: .git/info/exclude)
  fs.writeFileSync(path.join(dir, '.git/info/exclude'), 'node_modules\n')
  fs.writeFileSync(path.join(dir, 'node_modules/x/i.js'), 'm\n')
  const own = [g('status', '--porcelain'), g('rev-parse', 'HEAD'), g('stash', 'list')]
  const snap = await snapshot(dir, 'chat1', 'turn1')
  assert.match(snap, /^[0-9a-f]{40}$/)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\nCHANGED\n') // sed -i
  fs.rmSync(path.join(dir, 'old.txt')) // rm
  fs.rmSync(path.join(dir, 'sub'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'made/inner'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'made/inner/new.txt'), 'n\n')
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'changed secret\n') // ignored: not touched
  fs.writeFileSync(path.join(dir, 'node_modules/x/i.js'), 'changed\n')
  const r = await restore(dir, snap)
  assert.deepEqual([...r.removed], ['made/inner/new.txt'])
  assert.deepEqual([...r.restored].sort(), ['a.txt', 'old.txt', 'sub/deep.txt'])
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n')
  assert.equal(fs.readFileSync(path.join(dir, 'old.txt'), 'utf8'), 'bye\n')
  assert.equal(fs.readFileSync(path.join(dir, 'sub/deep.txt'), 'utf8'), 'deep\n')
  assert.ok(!fs.existsSync(path.join(dir, 'made')), 'the emptied folders went too')
  assert.equal(fs.readFileSync(path.join(dir, 'secret.txt'), 'utf8'), 'changed secret\n')
  assert.equal(fs.readFileSync(path.join(dir, 'node_modules/x/i.js'), 'utf8'), 'changed\n')
  assert.deepEqual([g('status', '--porcelain'), g('rev-parse', 'HEAD'), g('stash', 'list')], own) // the project's git: as it was
  assert.ok(fs.existsSync(shadowDir(dir)))
  await forget(dir, 'chat1')
  assert.equal(execFileSync('git', ['--git-dir', shadowDir(dir), 'for-each-ref', 'refs/heart/'], { encoding: 'utf8' }), '')
})

test('batch: offered only with the noParallel quirk; runs read-only calls together, labelled; refuses the rest; mends names', async () => {
  const { extraTools, runTool } = await import('../src/tools.js')
  const dir = project({ 'a.txt': 'alpha\n', 'b.txt': 'beta\n' })
  const ui = { permission: 'all', print() {}, step() {}, result() {}, spinner() {}, stopSpin() {} }
  const s = { root: dir, ui, chat: { id: 'c' }, client: { quirks: {} } }
  assert.ok(!extraTools(s).some((t) => t.name === 'batch'))
  s.client.quirks.noParallel = true
  assert.ok(extraTools(s).some((t) => t.name === 'batch'))
  const out = await runTool('batch', { calls: [{ tool: 'read_file', args: { path: 'a.txt' } }, { tool: 'Read-File', args: { file_path: 'b.txt' } }, { tool: 'run_command', args: { command: 'echo hi' } }, { tool: 'read_file', args: {} }] }, s)
  assert.match(out, /## 1\. read_file[\s\S]*alpha/)
  assert.match(out, /## 2\. Read-File[\s\S]*beta/) // a name and an argument mended
  assert.match(out, /## 3\. run_command[\s\S]*a batch holds only these tools/)
  assert.match(out, /## 4\. read_file[\s\S]*"path" is required/)
  assert.match(await runTool('batch', {}, s), /batch needs "calls"/)
})

test('permission switches: the levels are presets of today\'s behavior; a switch changes only itself', async () => {
  const { asks, effective, checkSwitches, fromLists } = await import('../src/permissions.js')
  // today's behavior at each level
  for (const k of ['edit', 'command', 'readcmd', 'read', 'mcp']) assert.equal(asks('all', {}, k), false, `all ${k}`)
  assert.deepEqual(['edit', 'command', 'readcmd', 'read', 'mcp'].map((k) => asks('commands', {}, k)), [false, true, true, true, true])
  assert.deepEqual(['edit', 'command', 'readcmd', 'read', 'mcp'].map((k) => asks('ask', {}, k)), [true, true, true, true, true])
  assert.equal(asks('all', {}, 'setup'), false)
  assert.equal(asks('commands', {}, 'setup'), true)
  assert.equal(effective('all').outside, undefined) // no "outside" switch: a file anywhere is an edit
  assert.equal(asks('ask', { outside: 'no' }, 'outside'), true) // an old saved one is ignored; outside asks as an edit does
  // a switch flipped
  assert.equal(asks('all', { web: 'ask' }, 'read'), true)
  assert.equal(asks('all', { web: 'ask' }, 'command'), false)
  assert.equal(asks('ask', { shell: 'allow' }, 'command'), false)
  assert.equal(asks('ask', { shell: 'allow' }, 'edit'), true)
  assert.deepEqual(fromLists('edit,web', 'shell'), { edit: 'allow', web: 'allow', shell: 'ask' })
  assert.throws(() => fromLists('nothing', ''), /no permission switch/)
  assert.throws(() => checkSwitches({ web: 'maybe' }), /allow or ask/)
  assert.deepEqual(checkSwitches({ outside: 'no', edit: 'ask' }), { edit: 'ask' }) // the old outside switch is dropped
})

test('files anywhere: read and written outside the project without asking; HeartCode\'s own folder never; plan mode still blocks edits', async () => {
  const { runTool } = await import('../src/tools.js')
  const { HOME } = await import('../src/config.js')
  const dir = project()
  const other = project()
  const target = path.join(other, 'out.txt')
  const asked = []
  const ui = { permission: 'all', overrides: {}, print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, warn() {}, async confirm(q, kind) { asked.push(kind); return true } }
  const s = { workflow: true, root: dir, ui, chat: { id: 'c', turns: [] }, client: {}, track() {}, formatters: new Map(), noFormat: true, noLsp: true }
  assert.match(await runTool('write_file', { path: target, content: 'x' }, s), /out\.txt/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'x')
  assert.ok(!asked.includes('outside'), 'no separate question for a place outside the project: it is an edit like any')
  assert.match(await runTool('read_file', { path: target }, s), /1\| x/)
  assert.match(await runTool('list_files', { path: other }, s), /out\.txt/)
  fs.mkdirSync(HOME, { recursive: true })
  fs.writeFileSync(path.join(HOME, 'secret.json'), '{}')
  assert.match(await runTool('read_file', { path: path.join(HOME, 'secret.json') }, s), /HeartCode's own folder/)
  assert.match(await runTool('write_file', { path: path.join(HOME, 'x.txt'), content: 'x' }, s), /HeartCode's own folder/)
  assert.ok(!fs.existsSync(path.join(HOME, 'x.txt')))
  ui.permission = 'plan'
  const target3 = path.join(dir, 'plan.txt')
  assert.match(await runTool('write_file', { path: target3, content: 'z' }, s), /plan mode/i)
  assert.ok(!fs.existsSync(target3))
})

test('the system prompt says when the model\'s training data ends (models.dev) and to look up what may have changed', async () => {
  const http = await import('node:http')
  const server = http.createServer((q, r) => r.end(JSON.stringify({ prov: { models: { 'm-1': { limit: { context: 1000, output: 100 }, knowledge: '2024-06', tool_call: true } } } }))).listen(0)
  const { loadPrices, limitsOf } = await import('../src/usage.js')
  await loadPrices({ url: `http://127.0.0.1:${server.address().port}/` })
  server.close()
  assert.equal(limitsOf('prov', '', 'm-1').knowledge, '2024-06')
  const { systemParts } = await import('../src/agent.js')
  const s = { workflow: true, root: project(), strat: {}, ui: {}, client: { provider: 'prov', baseUrl: '', model: 'm-1' } }
  const text = systemParts(s)[0][1]
  assert.match(text, /training data ends around 2024-06/)
  assert.match(text, /look them up when they matter/)
  assert.doesNotMatch(text, /You can see images/) // said only beside an image that's really there
  assert.doesNotMatch(text, /Stay inside it/)
  s.client.model = 'unknown-model'
  assert.doesNotMatch(systemParts(s)[0][1], /training data ends/) // not listed: no date, the rule stays
  assert.match(systemParts(s)[0][1], /look them up when they matter/)
})

test('docs for the installed version: packages found in code, the version from the lock file or manifest, local docs with the changes since the cutoff first, saved once', async () => {
  const { importsOf, versionOf, lookUp, changesSince } = await import('../src/docs.js')
  assert.deepEqual(importsOf('a.ts', "import a from 'foo'\nimport {b} from '@s/q/deep'\nconst c = require('node:fs'); import './x.js'; import fs from 'fs'"), [{ eco: 'npm', name: 'foo' }, { eco: 'npm', name: '@s/q' }])
  assert.deepEqual(importsOf('a.py', 'import requests\nfrom Flask_Login import x'), [{ eco: 'pypi', name: 'requests' }, { eco: 'pypi', name: 'Flask_Login' }])
  assert.deepEqual(importsOf('a.go', 'import (\n\t"fmt"\n\t"github.com/gin-gonic/gin"\n)'), [{ eco: 'go', name: 'github.com/gin-gonic/gin' }])
  assert.deepEqual(importsOf('a.rs', 'use serde::Serialize;'), [{ eco: 'crates', name: 'serde' }])
  assert.deepEqual(importsOf('a.txt', "import 'foo'"), [])
  const dir = project({
    'package.json': JSON.stringify({ dependencies: { foo: '^2.0.0', bar: '~1.4.2' } }),
    'node_modules/foo/package.json': JSON.stringify({ name: 'foo', version: '2.3.1', types: 'index.d.ts' }),
    'node_modules/foo/README.md': '# foo\nUse foo() to do things.\n',
    'node_modules/foo/CHANGELOG.md': '# Changelog\n## 2.3.1 - 2025-06-01\n- foo is async now\n## 2.0.0 - 2024-01-01\n- old stuff\n## 1.0.0 - 2023-01-01\n- first\n',
    'node_modules/foo/examples/basic.js': 'x',
    'requirements.txt': 'requests==2.31.0\nflask-login>=0.6\n',
    'uv.lock': '[[package]]\nname = "rich"\nversion = "13.7.1"\n',
    'go.mod': 'module m\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n',
    'Cargo.lock': '[[package]]\nname = "serde"\nversion = "1.0.200"\n',
  })
  assert.equal(versionOf(dir, { eco: 'npm', name: 'foo' }).version, '2.3.1') // installed
  assert.equal(versionOf(dir, { eco: 'npm', name: 'bar' }).version, '1.4.2') // manifest only
  assert.equal(versionOf(dir, { eco: 'npm', name: 'nope' }), null) // not this project's
  assert.equal(versionOf(dir, { eco: 'pypi', name: 'Requests' }).version, '2.31.0')
  assert.equal(versionOf(dir, { eco: 'pypi', name: 'rich' }).version, '13.7.1') // lock file
  assert.equal(versionOf(dir, { eco: 'pypi', name: 'flask_login' }).version, '0.6')
  assert.equal(versionOf(dir, { eco: 'pypi', name: 'os' }), null)
  assert.equal(versionOf(dir, { eco: 'go', name: 'github.com/gin-gonic/gin/binding' }).version, 'v1.9.1')
  assert.equal(versionOf(dir, { eco: 'crates', name: 'serde' }).version, '1.0.200')
  const t0 = Date.now()
  const r = await lookUp(dir, { eco: 'npm', name: 'foo' }, { cutoff: '2024-06' })
  assert.ok(Date.now() - t0 < 500, 'local docs: no network')
  assert.equal(r.version, '2.3.1')
  assert.match(r.changes, /foo is async now/)
  assert.doesNotMatch(r.changes, /old stuff/) // before the cutoff
  assert.match(r.examples, /node_modules\/foo\/examples/)
  const saved = fs.readFileSync(path.join(dir, r.file), 'utf8')
  assert.match(saved, /foo@2\.3\.1/)
  assert.match(saved, /index\.d\.ts/)
  assert.match(saved, /Use foo\(\) to do things/)
  assert.equal((await lookUp(dir, { eco: 'npm', name: 'foo' })).again, true) // saved once per project and version
  assert.equal(changesSince('# Log\n## 1.2.0\n- a\n## 1.1.0\n- b', '2025-01-01').includes('- a'), true) // no dates: the top
})

test('the same error twice: found by its message (paths, line numbers and counts ignored), the exact search asked for once', async () => {
  const { errorOf, newGuard } = await import('../src/agent.js')
  assert.equal(errorOf('exit code 1\nbuilding\n/Users/a/app/src/x.js:12:5: TypeError: y is not a function').shown, 'TypeError: y is not a function')
  assert.equal(errorOf('exit code 1\nTraceback (most recent call last):\n  File "/a/b.py", line 3, in <module>\nValueError: bad value 42').key, 'valueerror: bad value #')
  assert.equal(errorOf('exit code 2\nERR_REQUIRE_ESM: require() of ES Module /p/a/index.js not supported').shown, 'ERR_REQUIRE_ESM: require of ES Module not supported')
  assert.equal(errorOf('exit code 1\nall fine'), null)
  const g = newGuard()
  const run = (out) => g.after('run_command', { command: 'npm run build' }, out)
  assert.equal(run('exit code 1\n/a/x.js:3:1: SyntaxError: bad token'), '') // once: nothing yet
  const second = run('exit code 1\n/b/y.js:40:9: SyntaxError: bad token') // other file and line, the same error
  assert.match(second, /came back: "SyntaxError: bad token"/)
  assert.match(second, /Read it before the next try/) // read first; the web only when it isn't understood
  assert.match(second, /web_search the exact message in quotes/)
  assert.doesNotMatch(run('exit code 1\n/b/y.js:41:9: SyntaxError: bad token'), /came back/) // said once
  assert.doesNotMatch(run('exit code 1\nError: something else'), /came back/) // a different error
  assert.equal(g.after('run_command', { command: 'x' }, 'ok\n'), '') // a command that worked
})

test('stuck: the same error 3 times, an edit going back and forth, or 8 calls finding nothing: a note first, the next sign hands over', async () => {
  const { newGuard } = await import('../src/agent.js')
  const g = newGuard()
  const run = (out) => g.after('run_command', { command: 'npm run build' }, out)
  assert.doesNotMatch(run('exit code 1\nTypeError: x is not a function'), /look stuck/)
  run('exit code 1\nTypeError: x is not a function')
  assert.match(run('exit code 1\nTypeError: x is not a function'), /You look stuck: you got the same error 3 times.*"Tried:"/s)
  assert.equal(g.asked, true)
  assert.equal(g.stuck, null) // the nudge first
  g.said = 'Tried: A. Know: B.'
  const edit = (from, to) => g.after('edit_file', { path: 'a.js', search: from, replace: to }, 'edited a.js')
  edit('x', 'y'); edit('y', 'x'); edit('x', 'y'); edit('y', 'x') // the lines put back: 3 times
  assert.match(g.stuck, /back and forth/) // the next sign: handed over
  assert.equal(g.note(), 'Tried: A. Know: B.')
  g.calm()
  assert.equal(g.asked, false)
  const h = newGuard()
  for (let i = 0; i < 7; i++) h.after('read_file', { path: 'x' }, 'error: nope')
  assert.match(h.after('read_file', { path: 'x' }, 'error: nope'), /look stuck/)
})

test('the code guide tells to copy from a working example for a new library (no Unix-only scratch-folder detour)', async () => {
  const { prompt } = await import('../src/prompts.js')
  const guide = prompt('agent/guide-code', { memory: false, noUser: false })
  assert.match(guide, /copy from a working example/)
  assert.doesNotMatch(guide, /mktemp/)
})

test('a step this model can not do goes to the best-ranked of your models that can: images, audio, making images, thinking, a huge text; who did it is shown', async () => {
  const http = await import('node:http')
  const { Session, handoffAbilities, ABILITIES } = await import('../src/agent.js').then(async (a) => ({ ...a, ...(await import('../src/tools.js')) }))
  const { Client, fitFor } = await import('../src/client.js')
  const { extraTools } = await import('../src/tools.js')
  const seen = []
  const png = Buffer.from('fake png bytes').toString('base64')
  const server = http.createServer((q, r) => {
    let body = ''
    q.on('data', (d) => (body += d))
    q.on('end', () => {
      const b = JSON.parse(body)
      seen.push(b)
      if (b.model === 'broken') return r.writeHead(500).end('{"error":"down"}')
      const msg = b.modalities ? { content: 'here it is', images: [{ image_url: { url: `data:image/png;base64,${png}` } }] } : { content: `answered by ${b.model}` }
      if (b.stream) return r.end(`data: ${JSON.stringify({ choices: [{ delta: msg, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
      r.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: msg, finish_reason: 'stop' }] }))
    })
  }).listen(0)
  after(() => (server.closeAllConnections(), server.close())) // also when a check fails
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const events = []
  const ui = { spinner() {}, stopSpin() {}, warn: (m) => events.push(`warn: ${m}`), step: (n, d) => events.push(`${n}: ${d}`) }
  const root = project({ 'talk.wav': 'RIFF', 'big.txt': 'a lot of text' })
  const mine = { images: false, thinking: false, audio: false, makesImages: false, context: 8000 }
  const team = [
    { provider: 'p', model: 'broken', images: true, audio: true, thinking: true, makesImages: true, context: 1_000_000 }, // best-ranked, but down: the next one does it
    { provider: 'p', model: 'good', images: true, audio: true, thinking: true, makesImages: true, context: 1_000_000 },
    { provider: 'p', model: 'small', context: 8000 },
  ]
  assert.deepEqual(handoffAbilities(mine, team), Object.keys(ABILITIES)) // lacking all five, one of the team has each
  assert.deepEqual(handoffAbilities({ ...mine, images: true, thinking: true, context: 900_000 }, team), ['audio', 'image-making']) // what it has itself isn't offered
  assert.deepEqual(handoffAbilities(mine, [team[2]]), []) // nobody to hand to: no tool
  const s = new Session({ client: new Client({ baseUrl, model: 'main', provider: 'p' }), profile: {}, strat: { vision: false, thinking: false, context: 8000, actions: 'tools' }, root, ui })
  s.team = () => team
  s.engineFor = async (t) => ({ client: new Client({ baseUrl, model: t.model, provider: 'p' }) })
  const def = extraTools(s).find((f) => f.name === 'handoff')
  assert.deepEqual(def.parameters.properties.ability.enum, handoffAbilities(s.myAbilities(), team))
  assert.match(def.description, /image-making: make images/)
  // reasoning: one question, answered by the first that works
  const r = await s.handOff({ ability: 'reasoning', prompt: 'a hard question', files: ['big.txt'] }, null)
  assert.match(r, /Done by good, which can think hard/)
  assert.match(r, /answered by good/)
  assert.match(seen.at(-1).messages[0].content, /a hard question\n\n--- big\.txt ---\na lot of text/)
  assert.ok(events.some((e) => /^warn: broken couldn't do it/.test(e)) && events.includes('reasoning: good thought it through')) // the failure and who did it are shown
  // audio: the file goes as an input_audio part
  await s.handOff({ ability: 'audio', prompt: 'what is said?', files: ['talk.wav'] }, null)
  assert.deepEqual(seen.at(-1).messages[0].content[1], { type: 'input_audio', input_audio: { data: Buffer.from('RIFF').toString('base64'), format: 'wav' } })
  // making an image: asked for image output, the image saved where it said
  assert.match(await s.handOff({ ability: 'image-making', prompt: 'a red dot' }, null), /error: say where to save/)
  const made = await s.handOff({ ability: 'image-making', prompt: 'a red dot', save_as: 'art/dot.png' }, null)
  assert.match(made, /Saved to art\/dot\.png/)
  assert.deepEqual(seen.at(-1).modalities, ['image', 'text'])
  assert.equal(fs.readFileSync(path.join(root, 'art', 'dot.png')).toString(), 'fake png bytes')
  assert.match(await s.handOff({ ability: 'image-making', prompt: 'again', save_as: 'art/dot.png' }, null), /exists already/)
  // a file in HeartCode's own folder isn't sent; an ability it has itself isn't handed off
  const { HOME } = await import('../src/config.js')
  assert.match(await s.handOff({ ability: 'reasoning', prompt: 'x', files: [path.join(HOME, 'config.json')] }, null).catch((e) => `error: ${e.message}`), /HeartCode's own folder/)
  s.strat.thinking = true
  assert.match(await s.handOff({ ability: 'reasoning', prompt: 'x' }, null), /you can do this yourself/)
  assert.match(await s.handOff({ ability: 'telepathy', prompt: 'x' }, null), /no ability "telepathy"/)
  // an image the user attached, for a model that can't see: the same path (describeImages)
  const png1 = 'data:image/png;base64,iVBORw0KGgo='
  s.strat.thinking = false
  const said = await s.describeImages([png1], team.slice(1, 2), 'what is it', null)
  assert.match(said, /good looked at the attached image\(s\) for you/)
  assert.match(said, /answered by good/)
  // audio parts survive for a model that can't see images (the rest of the parts become text)
  const kept = fitFor([{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'input_audio', input_audio: { data: 'x', format: 'wav' } }, { type: 'image_url', image_url: { url: 'u' } }] }], { vision: false, actions: 'tools' }, 'm')
  assert.deepEqual(kept[0].content.map((p) => p.type), ['text', 'input_audio', 'text'])
  assert.equal(fitFor([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], { vision: false, actions: 'tools' }, 'm')[0].content, 'hi') // plain text stays a string
  server.closeAllConnections()
  server.close()
})

test('models.dev: hearing audio and making images are read from a model\'s modalities', async () => {
  const http = await import('node:http')
  const server = http.createServer((q, r) => r.end(JSON.stringify({ prov: { models: { 'hears-1': { limit: { context: 1000, output: 100 }, modalities: { input: ['text', 'audio'], output: ['text'] } }, 'draws-1': { limit: { context: 1000, output: 100 }, modalities: { input: ['text'], output: ['text', 'image'] } } } } }))).listen(0)
  const { loadPrices, limitsOf } = await import('../src/usage.js')
  await loadPrices({ url: `http://127.0.0.1:${server.address().port}/` })
  server.close()
  assert.equal(limitsOf('prov', '', 'hears-1').audio, true)
  assert.equal(limitsOf('prov', '', 'hears-1').makesImages, false)
  assert.equal(limitsOf('prov', '', 'draws-1').makesImages, true)
  assert.equal(limitsOf('prov', '', 'draws-1').audio, false)
})

test('installing what a task needs: one line in the system prompt (uv, the project\'s own Node manager); the whole rules (this machine\'s installers, this OS) with the first result that shows an install is near, once', async () => {
  const { systemParts, installFor } = await import('../src/agent.js')
  const mk = (files, extra = {}) => ({ workflow: true, root: project(files), strat: {}, ui: {}, client: {}, chat: { sentNotes: [] }, ...extra })
  const part = (s) => systemParts(s).find(([n]) => n === 'installing')?.[1]
  const s = mk({ 'pnpm-lock.yaml': '' })
  assert.match(part(s), /uv \(never a bare pip\)/)
  assert.match(part(s), /own manager \(pnpm\)/)
  assert.doesNotMatch(part(s), /Installers found here/) // the whole rules aren't in every message
  assert.equal(installFor(s, 'read_file', { path: 'a' }, '1|x'), '') // nothing near an install
  const rules = installFor(s, 'find_command', { names: ['ffmpeg'] }, 'ffmpeg: not installed')
  assert.match(rules, /Installers found here: [a-z0-9, ]*npm/) // npm is what runs these tests
  assert.match(rules, /uv, never a bare pip into the system Python/)
  assert.match(rules, process.platform === 'darwin' ? /macOS: brew/ : process.platform === 'linux' ? /Linux: the distro/ : /Windows: winget/)
  assert.equal(installFor(s, 'run_command', { command: 'pip install x' }, 'exit code 0'), '') // once a conversation
  assert.match(installFor(mk({}), 'run_command', { command: 'ffmpeg -i a' }, 'exit code 127\nsh: ffmpeg: command not found'), /Installers found here/)
  assert.equal(part(mk({}, { appendSystem: 'You are a bot' })), undefined)
  assert.equal(installFor(mk({}, { appendSystem: 'You are a bot' }), 'find_command', {}, 'x: not installed'), '')
})

test('the browser tool: a real headless Chrome (no packages) opens a project page, reads it, types, clicks, waits, shows console errors, takes a screenshot, and is gone after', async (t) => {
  const { findChrome } = await import('../src/check.js')
  if (!findChrome()) return t.skip('no Chrome, Chromium or Edge here')
  const { runTool, extraTools } = await import('../src/tools.js')
  const http = await import('node:http')
  const os = await import('node:os')
  const page = '<title>Greeter</title><h1>Hello there</h1><input id="name" placeholder="Your name"><button onclick="document.getElementById(\'out\').textContent=\'Hi \'+document.getElementById(\'name\').value">Greet</button> <a href="two.html">Next page</a><p id="out"></p><script>console.error("boom on load")</script>'
  const dir = project({ 'index.html': page, 'two.html': '<title>Two</title><p>second page</p>' })
  const ui = { permission: 'all', overrides: {}, print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, warn() {} }
  const s = { root: dir, ui, chat: { id: 'browser-test', turns: [] }, client: {}, strat: {}, track() {} }
  const profiles = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('heart-chrome-')).length
  const before = profiles()
  const b = (args) => runTool('browser', args, s)
  // Chrome on macOS can't load http pages with the sandbox's made-up home folder: it gets the real one (it writes nothing there: its profile is a temp folder)
  const sandboxHome = process.env.HOME
  process.env.HOME = os.userInfo().homedir
  t.after(async () => {
    process.env.HOME = sandboxHome
    await (await import('../src/browser.js')).closeBrowser(s) // also when a check failed
  })
  assert.ok(extraTools(s).some((f) => f.name === 'browser'))
  assert.match(await b({ action: 'read' }), /no page is open/)
  assert.match(await b({ action: 'open', url: 'index.html' }), /Opened index\.html\nNow at http:\/\/127\.0\.0\.1:\d+\/index\.html \("Greeter"\)/)
  assert.ok(profiles() === before + 1) // its own temp profile
  // muted: what it opens never plays on the user's speakers (its own Chrome, found by its temp profile)
  const { execFileSync } = await import('node:child_process')
  const argsOf = (pid) => execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }) // its own browser, by its PID (other tests' run beside it)
  assert.match(argsOf(s.browser.pid), /--mute-audio/)
  // the setting off (Behavior: Mute HeartCode's browser): the next browser plays sound
  const { CONFIG_FILE } = await import('../src/config.js')
  const cfgWas = fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : null
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...(cfgWas ? JSON.parse(cfgWas) : {}), browserMute: false }))
  try {
    const { openPage } = await import('../src/check.js')
    const loud = await openPage('about:blank')
    try {
      assert.doesNotMatch(argsOf(loud.pid), /--mute-audio/)
    } finally {
      await loud.close()
    }
  } finally {
    cfgWas === null ? fs.rmSync(CONFIG_FILE, { force: true }) : fs.writeFileSync(CONFIG_FILE, cfgWas)
  }
  assert.match(await b({ action: 'read' }), /Hello there/)
  assert.match(await b({ action: 'type', selector: '#name', text: 'Ada' }), /Typed into #name/)
  assert.match(await b({ action: 'click', text: 'greet' }), /Clicked button "greet"/)
  assert.match(await b({ action: 'wait', text: 'Hi Ada', seconds: 5 }), /Found "Hi Ada"/)
  assert.match(await b({ action: 'read' }), /Hi Ada/)
  assert.match(await b({ action: 'console' }), /boom on load/)
  assert.match(await b({ action: 'click', text: 'no such thing' }), /error: nothing on the page matches/)
  assert.match(await b({ action: 'wait', text: 'never shown', seconds: 1 }), /error: "never shown" didn't appear/)
  assert.match(await b({ action: 'click', text: 'next page' }), /Now at http:\/\/127\.0\.0\.1:\d+\/two\.html \("Two"\)/) // a click that loads another page
  const shot = await b({ action: 'screenshot' })
  const file = /Saved: (\S+\.png)/.exec(shot)?.[1]
  assert.ok(file && fs.readFileSync(file).subarray(1, 4).toString() === 'PNG', shot)
  assert.match(shot, /not shown: this model can't see images/) // the model can't see: the note says so
  // a dev server on localhost
  const server = http.createServer((q, r) => r.end('<title>Dev</title><p>from the dev server</p>'))
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => (server.closeAllConnections(), server.close()))
  try {
    assert.match(await b({ action: 'open', url: `http://127.0.0.1:${server.address().port}/` }), /\("Dev"\)/)
    assert.match(await b({ action: 'read' }), /from the dev server/)
  } finally {
    server.close()
  }
  assert.equal(await b({ action: 'close' }), 'closed')
  assert.equal(s.browser, null)
  assert.equal(profiles(), before) // the browser is killed and its profile folder deleted
  assert.match(await b({ action: 'nope' }), /no page is open|no action/)
})

test('type errors after an edit: the project\'s checker, only the edited files\' errors, slow ones come later', async () => {
  const { typeNote, typeLate, checkerFor } = await import('../src/checks.js')
  // Go: go vet is the checker (go.mod found)
  const dir = project({ 'go.mod': 'module demo\n\ngo 1.21\n', 'a.go': 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Printf("%d\\n", "text")\n}\n', 'b.go': 'package main\n\nfunc other() int {\n\treturn 1\n}\n' })
  assert.equal(checkerFor(dir, 'a.go').name, 'go vet')
  assert.equal(checkerFor(dir, 'notes.md'), null) // nothing for this kind of file
  const s = { root: dir, changed: new Set(['a.go']) }
  const t0 = Date.now()
  const note = await typeNote(s, 'a.go', 20_000)
  assert.match(note, /go vet reports errors in the files you edited/)
  assert.match(note, /a\.go:6/)
  console.log(`  go vet on a two-file project: ${Date.now() - t0} ms`)
  assert.equal(await typeNote({ root: dir, changed: new Set(['b.go']) }, 'b.go', 20_000), '') // another file: its own errors only (none)
  // too slow for the wait: nothing now, the note comes later
  const slow = { root: dir, changed: new Set(['a.go']) }
  assert.equal(await typeNote(slow, 'a.go', 0), null)
  assert.match(await typeLate(slow, true), /go vet reports errors/)
  assert.equal(await typeLate(slow), '') // said once
  // TypeScript: tsc with the project's tsconfig, incremental (the typescript on this machine, if there is one)
  const tsc = ['/Users/fayaz/.freebuff-pow/node_modules'].find((d) => fs.existsSync(path.join(d, '.bin', 'tsc')))
  if (tsc) {
    const ts = project({ 'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true,"target":"es2020","module":"esnext","moduleResolution":"bundler"},"include":["src"]}', 'src/x.ts': 'export const n: number = "no"\n', 'src/y.ts': 'export const ok: number = 1\n' })
    fs.symlinkSync(tsc, path.join(ts, 'node_modules'))
    assert.equal(checkerFor(ts, 'src/x.ts').name, 'tsc')
    const first = Date.now()
    const out = await typeNote({ root: ts, changed: new Set(['src/x.ts']) }, 'src/x.ts', 60_000)
    const cold = Date.now() - first
    assert.match(out, /tsc reports errors/)
    assert.match(out, /src\/x\.ts\(1,14\): error TS2322/)
    assert.doesNotMatch(out, /y\.ts/)
    const again = Date.now()
    await typeNote({ root: ts, changed: new Set(['src/x.ts']) }, 'src/x.ts', 60_000)
    console.log(`  tsc: first ${cold} ms, again (incremental) ${Date.now() - again} ms`)
  }
})

test('a new function with a name like one that exists, a diff\'s leftovers, tests for new code, a bug fix', async () => {
  const { closeNames, similarHelper, newFunctions, cleanupFindings, looksLikeBugFix, isTestFile, hasTests } = await import('../src/checks.js')
  const { repoMap } = await import('../src/repomap.js')
  assert.ok(closeNames('parseDate', 'parseDates') && closeNames('formatUserName', 'format_user_name') && closeNames('parseDate', 'parseDateString'))
  assert.ok(!closeNames('parseDate', 'parseUrl') && !closeNames('run', 'runAll') && !closeNames('getUser', 'deleteUser'))
  const files = {}
  for (const n of ['a', 'b', 'c', 'd', 'e']) files[`src/${n}.js`] = `export function ${n}Thing() { return ${n}Other() }\nexport function ${n}Other() { return 1 }\n`
  files['src/dates.js'] = 'export function parseUserDate(text) { return new Date(text) }\n'
  const dir = project(files)
  assert.equal(similarHelper(dir, 'src/new.js', ['parseUserDate']), '') // the map isn't built yet: no names, no guess
  repoMap(dir, 4000)
  assert.match(similarHelper(dir, 'src/new.js', ['parseUserDates']), /parseUserDates → parseUserDate in src\/dates\.js/)
  assert.equal(similarHelper(dir, 'src/dates.js', ['parseUserDates']), '') // the same file: not another one
  assert.deepEqual(newFunctions('x.js', 'function a() {}\n', 'function a() {}\nfunction b() {}\nclass C {}\n'), ['b'])
  assert.deepEqual(newFunctions('x.test.js', '', 'function t() {}\n'), []) // tests aren't code to test
  // the leftovers
  const proj = project({ 'src/app.js': "import { used, unusedOne } from './lib.js'\nexport function go() {\n  return used()\n}\n", 'package-lock.json': '{}\n', 'src/old.js': 'export const a = 1\n' })
  fs.writeFileSync(path.join(proj, 'src/app.js'), "import { used, unusedOne } from './lib.js'\nexport function go() {\n  console.log('here', 1)\n  // const x = compute(1);\n  // doIt(x);\n  // TODO tidy this\n  return used()\n}\n")
  fs.writeFileSync(path.join(proj, 'package-lock.json'), '{"a":1}\n')
  const before = { 'src/app.js': "export function go() {\n  return 1\n}\n", 'package-lock.json': '{}\n' }
  fs.writeFileSync(path.join(proj, 'src/app.js'), "import { used, unusedOne } from './lib.js'\nexport function go() {\n  console.log('here', 1)\n  // const x = compute(1);\n  // doIt(x);\n  // TODO tidy this\n  return used()\n}\n")
  const found = cleanupFindings(proj, before, 'add a feature', ['src/app.js', 'package-lock.json']).join('\n')
  assert.match(found, /src\/app\.js: debug output added/)
  assert.match(found, /commented-out code/)
  assert.match(found, /1 TODO\/FIXME added/)
  assert.match(found, /unused import unusedOne/)
  assert.match(found, /package-lock\.json: changed, and the request doesn't name it/)
  assert.deepEqual(cleanupFindings(proj, { 'package-lock.json': '{}\n' }, 'update package-lock.json', ['package-lock.json']), []) // named by the request: fine
  const clean = project({ 'a.js': 'export const a = 1\n' })
  fs.writeFileSync(path.join(clean, 'a.js'), 'export const a = 2\nexport const b = a + 1\n')
  assert.deepEqual(cleanupFindings(clean, { 'a.js': 'export const a = 1\n' }, 'change it', ['a.js']), []) // nothing left behind: nothing said
  // tests and bug fixes
  assert.ok(isTestFile('src/a.test.ts') && isTestFile('tests/x.py') && isTestFile('pkg/a_test.go') && !isTestFile('src/latest.js'))
  assert.ok(looksLikeBugFix('the login crashes when the name is empty') && looksLikeBugFix('Fix the bug') && !looksLikeBugFix('add a dark mode'))
  assert.equal(await hasTests(project({ 'a.js': '1' })), false)
  assert.equal(await hasTests(project({ 'a.js': '1', 'test/a.test.js': '1' })), true)
})

test('an edit through the tools: the type check\'s note comes with a Go edit, and a similar name with a new function', async () => {
  const { runTool } = await import('../src/tools.js')
  const { typeLate } = await import('../src/checks.js')
  const { repoMap } = await import('../src/repomap.js')
  const files = { 'go.mod': 'module demo\n\ngo 1.21\n', 'main.go': 'package main\n\nfunc main() {}\n' }
  for (const n of ['a', 'b', 'c', 'd']) files[`${n}.go`] = `package main\n\nfunc Do${n.toUpperCase()}Thing() int { return 1 }\n`
  files['dates.go'] = 'package main\n\nfunc ParseUserDate(t string) string { return t }\n'
  const dir = project(files)
  repoMap(dir, 4000)
  const ui = { permission: 'all', overrides: {}, print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, warn() {}, async confirm() { return true } }
  const s = { workflow: true, root: dir, ui, chat: { id: 'c', turns: [] }, client: {}, track() {}, formatters: new Map(), noFormat: true, noLsp: true, changed: new Set(['x.go']) }
  const out = await runTool('write_file', { path: 'x.go', content: 'package main\n\nimport "fmt"\n\nfunc ParseUserDates(t string) {\n\tfmt.Printf("%d\\n", t)\n}\n' }, s)
  const note = out + (await typeLate(s, true)) // a slow first check comes with a later result
  assert.match(note, /go vet reports errors/)
  assert.match(note, /x\.go:6/)
  assert.match(out + note, /ParseUserDates → ParseUserDate in dates\.go/)
  assert.ok(s.newFns.has('x.go: ParseUserDates'))
  const clean = await runTool('write_file', { path: 'y.go', content: 'package main\n\nfunc Unrelated() int { return 2 }\n' }, { ...s, changed: new Set(['y.go']), newFns: undefined })
  assert.doesNotMatch(clean, /reports errors|Similar names/)
})

test('before "done": a plan of 4+ steps with criteria is checked once; cleanup leftovers and missing tests are said once, only when found', async () => {
  const { notDone } = await import('../src/agent.js')
  const dir = project({ 'src/app.js': 'export function go() {\n  return 1\n}\n', 'test/app.test.js': 'x\n' })
  fs.writeFileSync(path.join(dir, 'src/app.js'), "export function go() {\n  console.log('here')\n  return 2\n}\nexport function fresh() {}\n")
  const base = () => ({ root: dir, ui: { permission: 'all' }, chat: { todos: [], turns: [{ files: { 'src/app.js': 'export function go() {\n  return 1\n}\n' } }] }, changed: new Set(['src/app.js']), checkList: [], ran: [], ranAt: 0, lastCheckAt: 5, lastChangeAt: 1, task: 'add a feature', newFns: new Set(['src/app.js: fresh']), todoTouched: true })
  // 4 steps with criteria: asked once
  let s = base()
  s.cleanedUp = true
  s.chat.todos = ['a', 'b', 'c', 'd'].map((x) => ({ content: `step ${x}`, status: 'completed', criteria: `${x} works: output shows ${x}` }))
  let said = await notDone(s, null, false, 'done')
  assert.match(said, /plan had 4 steps with criteria/)
  assert.match(said, /- step c: c works: output shows c/)
  s.testNudged = true
  assert.equal(await notDone(s, null, false, 'done'), null) // once
  // a small plan: not asked
  s = base()
  s.cleanedUp = true
  s.testNudged = true
  s.chat.todos = [{ content: 'one', status: 'completed', criteria: 'works' }]
  assert.equal(await notDone(s, null, false, 'done'), null)
  // leftovers: said once, with what was found
  s = base()
  said = await notDone(s, null, false, 'done')
  assert.match(said, /debug output added/)
  // new code in a project with tests, no test touched: asked next (the leftovers aren't said again), once; a changed test file ends it
  said = (await notDone(s, null, false, 'done')) ?? ''
  assert.doesNotMatch(said, /debug output/)
  assert.match(said, /This project has tests, and you added src\/app\.js: fresh/)
  assert.equal(await notDone(s, null, false, 'done'), null)
  s = base()
  s.cleanedUp = true
  s.changed.add('test/app.test.js')
  assert.equal(await notDone(s, null, false, 'done'), null)
})

test('the reviewer: a different family; for a small change cheap and fast, for more the best-ranked; tiny changes aren\'t reviewed; one started early is used', async () => {
  const { reviewersOf, review, startReview } = await import('../src/agent.js')
  const team = [
    { provider: 'a', model: 'claude-big', price: { input: 15, output: 75 }, ms: 3000 },
    { provider: 'b', model: 'gpt-mini', price: { input: 0.1, output: 0.4 }, ms: 900 },
    { provider: 'c', model: 'gpt-free', price: { input: 0, output: 0 }, ms: 1500 },
    { provider: 'd', model: 'gemini-flash', price: { input: 0.1, output: 0.3 }, ms: 500 },
    { provider: 'e', model: 'claude-small', price: { input: 0, output: 0 }, ms: 100 },
  ]
  const s = { client: { provider: 'w', model: 'claude-worker' }, workBy: { model: 'claude-worker' }, team: () => team }
  const order = reviewersOf(s).map((t) => t.model)
  assert.deepEqual(order, ['gpt-free', 'gemini-flash', 'claude-worker']) // not claude (the worker's family) first; free before paid; this model last
  team[2].jobs = ['code']
  team.push({ provider: 'f', model: 'llama-x', tools: false })
  assert.equal(reviewersOf(s)[0].model, 'gpt-free') // a small change: the cheapest, fastest of another family; one without tool calls never
  const big = reviewersOf({ ...s, changed: new Set(['a', 'b', 'c']) }) // more than a small change: the best-ranked
  assert.equal(big.length, 3)
  assert.equal(big.at(-1).model, 'claude-worker')
  assert.ok(!big.some((t) => t.model === 'llama-x'))
  // a small change: no review at all; a big one: the early reviewer's answer is used and no second request is made
  const dir = project({ 'a.js': 'x\n' })
  const asked = []
  const mk = (n) => {
    const after = Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n'
    fs.writeFileSync(path.join(dir, 'a.js'), after)
    const calls = []
    const reviewer = { chat: async ({ messages }) => (calls.push(messages[0].content), { content: 'NO 1. a.js is wrong' }) }
    return { calls, s: { root: dir, client: { provider: 'w', model: 'claude-worker' }, workBy: { model: 'claude-worker' }, team: () => team.slice(1, 3), engineFor: async () => ({ client: reviewer }), strat: {}, ui: { permission: 'all', spinner() {}, stopSpin() {}, step() {}, event() {} }, chat: { turns: [{ files: { 'a.js': 'x\n' } }], todos: [] }, changed: new Set(['a.js']), lastChangeAt: 3, reviewedAt: -1, reviewedRan: 0, ran: [], task: 'do it' } }
  }
  let m = mk(5)
  assert.equal(await review(m.s, 'do it', 'done'), null)
  assert.equal(m.calls.length, 0) // 5 lines: not reviewed by another model
  m = mk(40)
  startReview(m.s, 'do it')
  assert.equal(m.s.earlyReview.t.model, 'gpt-free')
  startReview(m.s, 'do it')
  const verdict = await review(m.s, 'do it', 'all done')
  assert.match(verdict, /gpt-free reviewed your work and found/)
  assert.match(verdict, /a\.js is wrong/)
  assert.equal(m.calls.length, 1, 'one request: the early one') // not asked again
  assert.match(m.calls[0], /being written now/)
  m = mk(40)
  assert.match(await review(m.s, 'do it', 'all done'), /found/) // not started early: asked after the answer
  assert.equal(m.calls.length, 1)
  assert.match(m.calls[0], /all done/)
})

test('the look after a UI change: the dev server starts at the edit, the page is opened, the console read and the screenshot judged; only problems come back', async (t) => {
  const { findChrome } = await import('../src/check.js')
  if (!findChrome()) return // no Chrome here
  const { devCommand, startServer, stopServer, look } = await import('../src/uilook.js')
  const { runningJobs } = await import('../src/background.js')
  const dir = project({
    'package.json': JSON.stringify({ scripts: { dev: 'node server.js' } }),
    'server.js': "require('http').createServer((q, r) => r.end('<title>Shop</title><h1>Welcome</h1><script>console.error(\"cart broke\")</script>')).listen(0, '127.0.0.1', function () { console.log('  Local:   http://localhost:' + this.address().port + '/') })\n",
    'src/App.jsx': 'export default () => null\n',
  })
  assert.equal(devCommand(dir), 'npm run dev')
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '')
  assert.equal(devCommand(dir), 'pnpm run dev')
  fs.rmSync(path.join(dir, 'pnpm-lock.yaml'))
  assert.equal(devCommand(project({ 'package.json': '{"scripts":{"test":"x"}}' })), null)
  const s = { workflow: true, root: dir, ran: [], ui: { permission: 'all', spinner() {}, stopSpin() {} } }
  const sandboxHome = process.env.HOME // Chrome on macOS can't load http pages with the sandbox's made-up home folder (as the browser test above)
  process.env.HOME = (await import('node:os')).userInfo().homedir
  t.after(() => (process.env.HOME = sandboxHome))
  startServer(s, 'README.md') // not a UI file: nothing starts
  assert.equal(s.uiServer, undefined)
  startServer(s, 'src/App.jsx')
  t.after(() => stopServer(s))
  assert.ok(s.uiServer)
  const asked = []
  const t0 = Date.now()
  console.log(`  dev server address: ${await s.uiServer.url} after ${Date.now() - t0} ms`)
  const problems = await look(s, 'add a cart button on /shop', null, async (file, errors) => (asked.push([file, errors]), 'NO\n1. there is no cart button'))
  console.log(`  dev server + page + console + screenshot: ${Date.now() - t0} ms`)
  assert.match(problems, /looked at http:\/\/localhost:\d+\/shop /) // the route the request names
  assert.match(problems, /cart broke/)
  assert.match(problems, /no cart button/)
  assert.ok(fs.readFileSync(asked[0][0]).subarray(1, 4).toString() === 'PNG')
  assert.equal(s.browser, null) // closed after the look
  const clean = await look(s, 'say welcome', null, async () => 'YES') // console still has the error: said even when the screen matches
  assert.match(clean, /cart broke/)
  assert.doesNotMatch(clean, /found:/)
  stopServer(s)
  assert.equal(runningJobs(dir).length, 0) // the server is stopped
})

test('a small model (by its level in the rankings) gets the core tools and more_tools; the others are turned on by name', async () => {
  const { toolsFor, runTool, smallModel } = await import('../src/tools.js')
  const mk = (model) => ({ workflow: true, root: process.cwd(), client: { provider: 'p', model }, strat: { vision: false, thinking: false, context: 8000 }, chat: {}, ui: {} })
  const small = mk('qwen3.5-0.8b')
  assert.equal(smallModel(small), true)
  const names = () => toolsFor(small).map((f) => f.name)
  assert.ok(names().includes('more_tools') && names().includes('edit_file') && !names().includes('browser'), names().join())
  assert.match(toolsFor(small).find((f) => f.name === 'more_tools').description, /- browser: /)
  assert.match(await runTool('more_tools', { names: ['browser', 'nope'] }, small, undefined, 'x'), /Turned on: browser.*No tool named: nope/)
  const big = mk('claude-opus-4-1')
  assert.equal(smallModel(big), false)
  assert.ok(toolsFor(big).some((f) => f.name === 'browser') && !toolsFor(big).some((f) => f.name === 'more_tools'))
  assert.ok(toolsFor(small).length < toolsFor(big).length)
  // a small model as the orchestrator: its job tool (agent) is always there, not behind more_tools
  const orch = { ...mk('qwen3.5-0.8b'), orchestrator: { pool: () => [] }, subagent: async () => '', team: () => [{ provider: 'p', model: 'w' }] }
  assert.ok(toolsFor(orch).some((f) => f.name === 'agent'), toolsFor(orch).map((f) => f.name).join())
})

test('chores and corrections: the cheapest model with room does them, a correction is saved as a project memory, a plain request is not', async () => {
  const { choreClient, learnCorrection } = await import('../src/agent.js')
  const { Memory } = await import('../src/memory.js')
  const dir = project()
  const asked = []
  const replies = ['1. Use pnpm, not npm, in this project.\n2. scope: project', 'NONE']
  const engineFor = async (t) => ({ client: { model: t.model, chat: async ({ messages }) => (asked.push([t.model, messages[0].content]), { content: replies.shift() ?? 'NONE' }) } })
  const steps = []
  const s = { workflow: true, root: dir, memory: new Memory(dir), client: { provider: 'p', model: 'big' }, ui: { step: (...a) => steps.push(a) }, engineFor, team: () => [{ provider: 'p', model: 'big', price: { input: 5, output: 15 }, context: 100000 }, { provider: 'p', model: 'pricey', price: { input: 2, output: 8 }, context: 100000 }, { provider: 'p', model: 'cheap', price: { input: 0.1, output: 0.3 }, context: 100000, ms: 500 }, { provider: 'p', model: 'tiny', price: { input: 0, output: 0 }, context: 4000 }] }
  assert.equal((await choreClient(s)).model, 'tiny') // free
  assert.equal((await choreClient(s, 20000)).model, 'cheap') // tiny has no room
  assert.equal((await choreClient(s, 500000)).model, 'big') // none has: this model's own
  await learnCorrection(s, "no, don't use npm here, we use pnpm", { task: 'install it', answer: 'ran npm install' })
  assert.equal(asked[0][0], 'tiny')
  const note = s.memory.list().find((n) => n.type === 'feedback')
  assert.match(note.description, /pnpm/)
  assert.equal(note.scope, 'project')
  assert.match(steps.at(-1)[1], /saved: Use pnpm/)
  await learnCorrection(s, 'now add a footer, and also the header', { task: 'a', answer: 'b' }) // no correction word: no request at all
  assert.equal(asked.length, 1)
  await learnCorrection(s, 'no, add a footer to the page', { task: 'a', answer: 'b' }) // asked, the model says NONE
  assert.equal(asked.length, 2)
  assert.equal(s.memory.list().length, 1)
})

test('each model\'s strengths from its own results, per kind of job: the orchestrator tries the proven ones first, then goes by rank', async () => {
  const { record, strengthOf, byStrength, records } = await import('../src/record.js')
  const { ladder } = await import('../src/orchestrator.js')
  records.on = true
  const a = { provider: 'sa', model: 'alpha-ui' }
  const b = { provider: 'sb', model: 'beta-ui' }
  const d = { provider: 'sc', model: 'delta-ui' }
  for (let i = 0; i < 4; i++) record(b, 'done', 'all', 'ui') // b: right every time at ui
  for (let i = 0; i < 4; i++) record(d, 'failed', 'all', 'ui') // d: wrong every time
  record(a, 'done', 'all', 'ui') // a: one result: too few to count
  assert.ok(strengthOf(b, 'ui').score > 0.9 && strengthOf(d, 'ui').score === 0 && strengthOf(b, 'bugfix') === null)
  assert.deepEqual(byStrength([a, d, b], 'ui').map((m) => m.provider), ['sb', 'sa', 'sc']) // proven, unknown, bad
  assert.deepEqual(byStrength([a, d, b], 'bugfix').map((m) => m.provider), ['sa', 'sd'.replace('sd', 'sc'), 'sb']) // nothing proven for another kind: the order given
  const lad = ladder([a, d, b].map((m) => ({ ...m, tools: true })), false, 'ui')
  const first = Object.values(lad).find((l) => l.length > 1) ?? Object.values(lad).flat()
  assert.ok(first.findIndex((m) => m.provider === 'sb') < first.findIndex((m) => m.provider === 'sc') || !first.some((m) => m.provider === 'sc'))
})

test('conventions: learned once from a sample by a cheap model, in the system prompt from then; edits are never overwritten', async () => {
  const { learnConventions, conventionsPath, conventionsText } = await import('../src/conventions.js')
  const { systemParts } = await import('../src/agent.js')
  const files = (n, from = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/mod${from + i}.js`, `export function doThing${from + i}() {\n  return ${i}\n}\n`]))
  const dir = project({ 'package.json': '{"name":"x","scripts":{"test":"node --test"}}', 'test/a.test.js': 'import test from "node:test"\ntest("a", () => {})\n', ...files(6) })
  const asked = []
  const chore = async (s, purpose, messages) => (asked.push(messages[0].content), '## Naming\n- Functions are camelCase verbs, like doThing.\n## Tests\n- node --test, files in test/.')
  const said = []
  const s = { workflow: true, root: dir, strat: {}, ui: {}, client: { provider: 'p', model: 'm' } }
  assert.equal((await learnConventions(s, chore, (m) => said.push(m))).action, 'write')
  assert.match(asked[0], /--- src\/mod\d\.js/)
  assert.match(asked[0], /--- package\.json/)
  assert.match(asked[0], /test\/a\.test\.js/)
  assert.match(fs.readFileSync(conventionsPath(dir), 'utf8'), /^<!-- heartcode:conventions files=7 hash=[0-9a-f]+ -->\n## Naming/)
  assert.match(said[0], /wrote \.heartcode\/conventions\.md from 7 code files/)
  assert.match(conventionsText(dir), /^## Naming/)
  assert.ok(systemParts(s).some(([name, t]) => name === 'conventions' && /camelCase verbs/.test(t)))
  assert.equal(await learnConventions(s, chore), null) // nothing changed: nothing asked
  assert.equal(asked.length, 1)
  for (const [f, t] of Object.entries(files(20, 50))) fs.writeFileSync(path.join(dir, f), t) // the project grew a lot
  assert.equal((await learnConventions(s, chore)).action, 'write') // unedited: written again
  fs.appendFileSync(conventionsPath(dir), '- Use tabs. (the user\'s own line)\n')
  for (const [f, t] of Object.entries(files(30, 100))) fs.writeFileSync(path.join(dir, f), t)
  assert.equal((await learnConventions(s, chore)).action, 'beside') // edited: a fresh one goes beside it
  assert.match(fs.readFileSync(conventionsPath(dir), 'utf8'), /Use tabs/)
  assert.ok(fs.existsSync(conventionsPath(dir, 'conventions.new.md')))
  fs.writeFileSync(conventionsPath(dir), '# My own rules\n- tabs\n') // no first line: the user's own
  for (const [f, t] of Object.entries(files(60, 200))) fs.writeFileSync(path.join(dir, f), t)
  assert.equal(await learnConventions(s, chore), null)
  const small = project({ 'a.js': 'x', 'b.js': 'y' })
  assert.equal(await learnConventions({ root: small }, chore), null) // too little to learn from
})

test('a chore goes to the next model when the cheapest can not be reached, ending with this model', async () => {
  const { chore } = await import('../src/agent.js')
  const tried = []
  const engineFor = async (t) => ({ client: { model: t.model, chat: async () => (tried.push(t.model), t.model === 'down' ? Promise.reject(new Error('refused')) : { content: ` by ${t.model} ` }) } })
  const s = { client: { provider: 'p', model: 'me' }, engineFor, team: () => [{ provider: 'p', model: 'down', price: { input: 0, output: 0 }, context: 9e4 }, { provider: 'p', model: 'ok', price: { input: 1, output: 1 }, context: 9e4 }] }
  assert.equal(await chore(s, 'x', []), 'by ok')
  assert.deepEqual(tried, ['down', 'ok'])
  const alone = { client: { provider: 'p', model: 'me' }, engineFor, team: () => [{ provider: 'p', model: 'down', context: 9e4 }] }
  assert.equal(await chore(alone, 'x', []), 'by me')
})

test('a lesson from a fixed mistake is saved as a global memory, written by the cheap model (it was never saved before: a missing line)', async () => {
  const { learnFromFixes } = await import('../src/agent.js')
  const { Memory } = await import('../src/memory.js')
  const dir = project()
  const engineFor = async (t) => ({ client: { model: t.model, chat: async () => ({ content: '1. Run npm ci, not npm install, in CI builds of this repo.\n2. scope: project' }) } })
  const steps = []
  const s = { workflow: true, root: dir, memory: new Memory(dir), client: { provider: 'p', model: 'big' }, ui: { step: (...a) => steps.push(a) }, engineFor, team: () => [{ provider: 'p', model: 'cheap', price: { input: 0, output: 0 }, context: 9e4 }] }
  await learnFromFixes(s, [{ error: 'npm: ERR! code EUSAGE', context: 'npm install' }], undefined, { task: 'fix the CI' })
  const note = s.memory.list().find((n) => n.tags.includes('lesson'))
  assert.match(note.description, /npm ci/)
  assert.equal(note.scope, 'project')
  assert.match(steps[0][1], /npm ci/)
})

test('read ahead: the files a request most likely needs are read into the cache beside the request, and read_file finds them there', async () => {
  const { likelyFiles, readAhead } = await import('../src/readahead.js')
  const { readFileTool } = await import('../src/tools.js')
  const files = ['src/cart.js', 'src/checkout.js', 'src/util/money.js', 'README.md', 'docs/guide.md']
  const names = [{ file: 'src/util/money.js', name: 'formatPrice' }, { file: 'src/cart.js', name: 'addToCart' }]
  assert.deepEqual(likelyFiles('the checkout page shows the wrong formatPrice total', files, names), ['src/checkout.js', 'src/util/money.js'])
  assert.deepEqual(likelyFiles('hi', files, names, ['src/cart.js']), ['src/cart.js']) // the changed ones, whatever the words
  const dir = project({ 'src/cart.js': 'export const addToCart = 1\n', 'src/checkout.js': 'export const pay = 1\n', 'src/a.js': '1', 'src/b.js': '2', 'src/c.js': '3', 'src/d.js': '4' })
  const s = { root: dir, changed: new Set() }
  assert.equal(await readAhead(s, 'fix the checkout and cart pages'), 2)
  assert.match(s.fileCache.get('src/checkout.js').text, /pay/)
  assert.equal(await readAhead(s, 'fix the checkout and cart pages'), 0) // already there, unchanged
  s.fileCache.get('src/cart.js').text = 'export const FROM_THE_CACHE = 1\n' // proves read_file takes it from there
  assert.match(readFileTool(dir, 'src/cart.js', undefined, undefined, 400, { cached: s.fileCache }), /FROM_THE_CACHE/)
  fs.writeFileSync(path.join(dir, 'src/cart.js'), 'export const addToCart = 22222222\n') // changed on disk: its entry is no longer used
  assert.match(readFileTool(dir, 'src/cart.js', undefined, undefined, 400, { cached: s.fileCache }), /22222222/)
})

test('the brief: shown to approve or change before building something new; the tool is there for a person, not headless or a helper', async () => {
  const { briefTool, extraTools } = await import('../src/tools.js')
  const ui = (pick, ask = async () => '') => { const u = { noUser: false, stopSpin() {}, ask, pick: async (title, items, o) => (u.shown = { title, items, o }, pick(items)) }; return u }
  const names = (s) => extraTools({ workflow: true, ...s }).map((t) => t.name)
  assert.ok(names({ ui: ui(), client: {} }).includes('brief'))
  assert.ok(!names({ ui: { noUser: true }, client: {} }).includes('brief'), 'not headless')
  assert.ok(!names({ ui: ui(), client: {}, isSub: true }).includes('brief'), 'not a helper')
  const a = ui((items) => items[0])
  assert.match(await briefTool({ ui: a, chat: {} }, { brief: '# A todo app\n- add, tick, delete' }), /approved the brief. Build it/)
  assert.equal(a.shown.o.body, '# A todo app\n- add, tick, delete')
  const b = ui((items) => (items[1].text = 'no accounts, local only', items[1]))
  assert.match(await briefTool({ ui: b, chat: {} }, { brief: 'x' }), /changed: no accounts, local only[\s\S]*call brief again/)
  assert.match(await briefTool({ ui: ui(() => null), chat: {} }, { brief: 'x' }), /closed the brief/)
  assert.match(await briefTool({ ui: ui(), chat: {} }, { brief: ' ' }), /^error/)
  assert.match(await briefTool({ ui: { noUser: true }, chat: {} }, { brief: 'x' }), /No answer/)
})

test('the design theme: the project\'s file wins over the global one, and only a message about a UI asks for it', async () => {
  const { designTheme, UI_TASK } = await import('../src/design.js')
  const { HOME } = await import('../src/config.js')
  assert.ok(UI_TASK.test('build a landing page with a pricing card') && UI_TASK.test('add a Tailwind navbar') && UI_TASK.test('make the button blue'))
  assert.ok(!UI_TASK.test('fix the null pointer in the parser') && !UI_TASK.test('bump the version and run the tests'))
  const dir = project({ '.heartcode/design-theme.css': ':root { --primary: #ff00aa; }\n' })
  const own = designTheme(dir)
  assert.match(own.text, /#ff00aa/)
  assert.equal(own.file, path.join(dir, '.heartcode', 'design-theme.css'))
  const bare = project()
  assert.equal(designTheme(bare), null, 'no file: nothing is attached')
  fs.writeFileSync(path.join(HOME, 'design-theme.css'), ':root { --primary: #00ffaa; }')
  try {
    assert.match(designTheme(bare).text, /#00ffaa/, 'the global one')
    assert.match(designTheme(dir).text, /#ff00aa/, 'the project wins')
  } finally {
    fs.rmSync(path.join(HOME, 'design-theme.css'))
  }
})

test('a how-to skill is saved after a task that took figuring out: parsed from the cheap model, written once, never over an existing one, the user told', async () => {
  const { tookFiguring, parseSkill, saveHowTo } = await import('../src/howto.js')
  const { loadSkills } = await import('../src/skills.js')
  assert.ok(!tookFiguring({ troubles: [], fixes: 1 }) && tookFiguring({ troubles: [], fixes: 2 }) && tookFiguring({ troubles: [{ step: 's', why: 'w' }] }) && tookFiguring({ unstuckLearned: true }))
  assert.equal(parseSkill('NONE'), null)
  assert.equal(parseSkill('scope: project\n---\nname: x\ndescription: y\n---\nshort'), null, 'too thin to keep')
  const reply = 'scope: global\n---\nname: Run Prisma Migrations!\ndescription: Use when a Prisma migration fails on a shadow database\n---\n1. Set DATABASE_URL and SHADOW_DATABASE_URL.\n2. Run npx prisma migrate dev.\n\nTraps: the shadow database must exist first; without it the error says only "P3014".'
  const k = parseSkill(reply)
  assert.deepEqual([k.name, k.scope], ['run-prisma-migrations', 'global'])
  const dir = project()
  const steps = []
  const s = { root: dir, ui: { step: (...a) => steps.push(a) }, skills: new Map() }
  const ask = async () => reply.replace('scope: global', 'scope: project')
  const file = await saveHowTo(s, { task: 'migrate the db', answer: 'done', ran: [{ command: 'npx prisma migrate dev', result: 'ok' }], troubles: [] }, ask)
  assert.equal(file, path.join(dir, '.heartcode', 'skills', 'run-prisma-migrations.md'))
  assert.match(fs.readFileSync(file, 'utf8'), /use: both[\s\S]*Traps:/)
  assert.ok(s.skills.has('run-prisma-migrations'), 'the session has it')
  assert.ok(loadSkills(dir).has('run-prisma-migrations'))
  assert.match(steps[0][1], /saved \/run-prisma-migrations \(this project\)/)
  fs.writeFileSync(file, 'MINE')
  assert.equal(await saveHowTo(s, { task: 't', answer: 'a' }, ask), undefined, 'not written again')
  assert.equal(fs.readFileSync(file, 'utf8'), 'MINE', 'never over an existing skill')
  assert.equal(await saveHowTo(s, { task: 't', answer: 'a' }, async () => 'NONE'), null)
})

test('the wrap-up saves the skill for a solved task that got unstuck, and not for one that failed or went smoothly', async () => {
  const { Session: Agent } = await import('../src/agent.js')
  const dir = project()
  const reply = 'scope: project\n---\nname: fix-the-flaky-port\ndescription: Use when the dev server fails to start with EADDRINUSE\n---\n1. Find the process with lsof -i :3000 and stop it.\n2. Start the server on PORT=3001.\n\nTraps: the old process is a zombie of the watcher; kill it by PID, not by name.'
  const mk = () => ({ workflow: true, isSub: false, ownSystem: false, memory: {}, ui: { permission: 'default', step() {} }, root: dir, client: { provider: 'p', model: 'me' }, skills: new Map(), engineFor: async () => ({ client: { chat: async () => ({ content: reply }) } }), team: () => [] })
  const wrap = (s, at, answer = 'Done: the server runs on 3001.') => Agent.prototype.wrapUp.call(s, 'start the dev server', answer, undefined, { troubles: [], ran: [], research: [], ...at })
  await wrap(mk(), { fixes: 1 })
  assert.ok(!fs.existsSync(path.join(dir, '.heartcode', 'skills')), 'a smooth task: nothing saved')
  await wrap(mk(), { unstuckLearned: true }, 'I could not start it. ### Result\n❌ the server: failed')
  assert.ok(!fs.existsSync(path.join(dir, '.heartcode', 'skills')), 'not done: nothing saved')
  await wrap(mk(), { unstuckLearned: true })
  assert.ok(fs.existsSync(path.join(dir, '.heartcode', 'skills', 'fix-the-flaky-port.md')), 'got unstuck and done: saved')
})

test('the council: the best 2-3 models answer at once (not one after another), one that fails is left out, the answers are compared; the tool is for the main agent only', async () => {
  const { askCouncil, councilModels } = await import('../src/council.js')
  const { extraTools } = await import('../src/tools.js')
  const sent = []
  const engineFor = async (t) => ({ client: { chat: async ({ messages }) => { sent.push([t.model, messages[0].content]); await new Promise((r) => setTimeout(r, 200)); if (t.model === 'down') throw new Error('refused'); return { content: messages[0].content.includes('answers') ? 'They agree on 51.' : `${t.model} says 51` } } } })
  const steps = []
  const team = [{ provider: 'p', model: 'best' }, { provider: 'p', model: 'down' }, { provider: 'p', model: 'third' }]
  const s = { workflow: true, client: { provider: 'p', model: 'me' }, ui: { spinner() {}, stopSpin() {}, warn: (m) => steps.push(m), step: (...a) => steps.push(a) }, engineFor, team: () => team, chat: { history: [{ task: 'earlier ask', answer: 'earlier reply' }] } }
  assert.deepEqual(councilModels(s).map((t) => t.model), ['best', 'down', 'me'], 'the two best-ranked others, then this one')
  const t0 = Date.now()
  const out = await askCouncil(s, 'What is 17 times 3?', undefined, { history: true })
  assert.ok(Date.now() - t0 < 560, `parallel: ${Date.now() - t0} ms for 3 requests of 200 ms and a comparison of 200`) // 200 together, then the comparison 200
  assert.match(out, /They agree on 51\.[\s\S]*### 1\. best\n.*best says 51[\s\S]*### 2\. me/)
  assert.ok(!/### \d\. down/.test(out), 'the failed one is left out')
  assert.ok(steps.some((x) => /couldn't answer the council/.test(String(x))), 'said')
  assert.match(sent.find(([m]) => m === 'me')[1], /earlier ask[\s\S]*What is 17 times 3\?/, '/council has the conversation so far')
  assert.deepEqual(extraTools({ ...s, ui: { noUser: true } }).filter((t) => t.name === 'council').length, 1, 'the model can call it when unsure (also headless)')
  assert.equal(extraTools({ ...s, isSub: true }).filter((t) => t.name === 'council').length, 0, 'not in a helper')
  assert.equal(extraTools({ ...s, team: () => [] }).filter((t) => t.name === 'council').length, 0, 'no other model: no council')
  assert.match(await askCouncil({ ...s, engineFor: async () => ({ client: { chat: async () => ({ content: 'only me' }) } }), team: () => [] }, 'q'), /^Only me answered/)
})

test('"I can\'t" in an answer: found in several phrasings and languages; sent back once a message, and not after a web search', async () => {
  const { saysCant, notDone } = await import('../src/agent.js')
  for (const t of ["I can't control desktop apps.", 'I am unable to open that file type.', "I don't have a tool for that.", 'Sorry, I cannot do this', 'No puedo hacerlo', 'Je ne peux pas faire ça', 'Ich kann das nicht', '我无法完成', 'できません', 'Не могу этого сделать']) assert.ok(saysCant(t), t)
  for (const t of ['Done: note.docx is made.', "I can see the error in line 3.", '', undefined]) assert.ok(!saysCant(t), String(t))
  // the thing itself isn't there: an answer, not a missing tool (no web search for it)
  for (const t of ["I can't describe the image: no image was attached.", "I can't open video.mp4: it doesn't exist.", "I couldn't find report.pdf anywhere, so I can't summarise it."]) assert.ok(!saysCant(t), t)
  const s = { root: process.cwd(), isSub: false, ui: { permission: 'all', noUser: true }, acted: false, changed: new Set(), chat: { todos: [], turns: [] }, ran: [], lastCheckAt: -1, lastChangeAt: -1, lastReview: null, messages: [] }
  const first = await notDone(s, undefined, false, "I can't do that.")
  assert.match(String(first), /If a program or tool you need is missing: search how it's done on/)
  assert.ok(s.cantTold, 'flag set')
  assert.doesNotMatch(String(await notDone(s, undefined, false, "I can't do that.") ?? ''), /a program or tool you need is missing/, 'once a message')
  const t = { ...s, cantTold: false, webUsed: true }
  assert.doesNotMatch(String(await notDone(t, undefined, false, "I can't do that.") ?? ''), /a program or tool you need is missing/, 'it searched the web')
})

test('the settings page fetches a provider\'s model list again (Refetch, Refetch all) and keeps it', async () => {
  const { start } = await import('./fake.mjs')
  const { startSettings } = await import('../src/settings.js')
  const fake = await start()
  const s = await startSettings({ cfg: { providers: { fake: { baseUrl: fake.url, apiKey: 'x' } } } })
  try {
    const r = await s.api('POST /api/models', { name: 'fake', fresh: true }) // threw "path must be a string" when a name hid the lists' file
    assert.ok(r.models.length > 0, JSON.stringify(r).slice(0, 300))
    const again = await s.api('POST /api/models', { name: 'fake', saved: true }) // what's kept, without asking
    assert.deepEqual(again.models, r.models)
  } finally {
    s.close()
    fake.close()
  }
})

test('Reset to defaults on a settings page drops only that page\'s settings; the model list, providers and Telegram\'s bot stay', async () => {
  const { startSettings } = await import('../src/settings.js')
  const then = [{ provider: 'p', model: 'b' }]
  const cfg = { providers: { p: { baseUrl: 'http://127.0.0.1:9/v1' } }, provider: 'p', model: 'a', replyStart: 300, replyIdle: 300, trackRecord: false, effort: 'high', rotation: { on: 'retries', retries: 5, next: 'first', then }, permissions: 'ask', autoCompact: false, telegram: { token: 't', chat: 1, events: { done: false } } }
  const s = await startSettings({ cfg })
  try {
    await s.api('POST /api/reset', { part: 'failing' })
    for (const k of ['replyStart', 'replyIdle', 'trackRecord', 'effort']) assert.equal(cfg[k], undefined, k)
    assert.deepEqual(cfg.rotation, { then }, 'the order stays; how a failure is handled goes')
    assert.equal(cfg.permissions, 'ask', 'another page\'s setting is untouched')
    cfg.levelRanges = [40, 65, 85]
    await s.api('POST /api/reset', { part: 'mode' })
    assert.equal(cfg.levelRanges, undefined, 'the Mode page\'s level ranges go with its reset')
    await s.api('POST /api/reset', { part: 'notify' })
    assert.deepEqual(cfg.telegram, { token: 't', chat: 1 }, 'the bot stays connected')
    await assert.rejects(() => s.api('POST /api/reset', { part: 'providers' }))
  } finally {
    s.close()
  }
})

test('a provider\'s own price is read from its model list, opencode Zen\'s shape too', async () => {
  const { listedPrice } = await import('../src/settings.js')
  assert.deepEqual(listedPrice({ cost: { text: { input: { price: 0, cache: { read: 0 } }, output: { price: 0 } } } }), { input: 0, output: 0 }, 'Zen: free')
  assert.deepEqual(listedPrice({ cost: { text: { input: { price: 1.25 }, output: { price: 10 } } } }), { input: 1.25, output: 10 }, 'Zen: $ per million')
  assert.deepEqual(listedPrice({ pricing: { prompt: '0.000001', completion: '0.000002' } }), { input: 1, output: 2 }, 'OpenRouter: per token')
  assert.equal(listedPrice({ id: 'x' }), undefined, 'no price said')
})

test('adding a provider that\'s there already is refused: the same name, or the same address and key', async () => {
  const { startSettings } = await import('../src/settings.js')
  const cfg = { providers: { groq: { baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k1' } } }
  const s = await startSettings({ cfg })
  try {
    await assert.rejects(() => s.api('POST /api/provider', { name: 'groq', baseUrl: 'https://other.example/v1', apiKey: 'k2' }), /named "groq" already/)
    await assert.rejects(() => s.api('POST /api/provider', { name: 'groq2', baseUrl: 'https://api.groq.com/openai/v1/', apiKey: 'k1' }), /"groq" is this provider already/)
    assert.deepEqual(Object.keys(cfg.providers), ['groq'], 'nothing added')
    await s.api('POST /api/provider', { name: 'groq-work', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k2' }) // the same address with another key: another account
    assert.ok(cfg.providers['groq-work'])
    await s.api('POST /api/provider', { name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k3', was: 'groq' }) // editing it is fine
    assert.equal(cfg.providers.groq.apiKey, 'k3')
  } finally {
    s.close()
  }
})

test('BenchLM\'s leaderboard is read: each ranked model\'s overall score as it is (0 to 1), by its name, slug and key; a row with no score is left out', async () => {
  const { parseBenchLM } = await import('../src/rank-sources.js')
  const row = (model, slug, displayScore) => ({ model, slug, canonicalModelKey: `lab/${slug}`, displayScore })
  const lists = parseBenchLM(JSON.stringify({
    items: [row('Qwen3.8-27B', 'qwen3-8-27b', 53.5), row('Big One', 'big-one', 140), row('Neg', 'neg', -3), { model: 'No Score', slug: 'x' }, { slug: 'no-name', displayScore: 50 }],
    categories: { coding: [row('Big One', 'big-one', 70)] }, // its category lists are not used
  }))
  assert.equal(lists.length, 1)
  const [l] = lists
  assert.deepEqual(l.kinds, ['overall'])
  const at = (n) => l.pct[l.names.indexOf(n)]
  assert.equal(at('Qwen3.8-27B'), 0.535)
  assert.equal(at('qwen3-8-27b'), 0.535, 'the slug is another name for it')
  assert.equal(at('lab/qwen3-8-27b'), 0.535, 'so is its key')
  assert.equal(at('Big One'), 1, 'clamped to 1')
  assert.equal(at('Neg'), 0, 'and to 0')
  assert.ok(!l.names.includes('No Score') && !l.names.includes('no-name'))
  assert.throws(() => parseBenchLM('{"items":[]}'), /no model/)
})

// the rankings of the sandbox's own made-up sources, and what they say (Nibedita's blend_test.go)
async function withRankings(sources, models, config, body) {
  const { HOME, readJson, writeJson, CONFIG_FILE } = await import('../src/config.js')
  const R = await import('../src/rankings.js')
  const dir = path.join(HOME, 'rankings')
  const files = [...Object.keys(sources).map((k) => path.join(dir, `${k}.json`)), path.join(dir, 'fit.json'), path.join(HOME, 'model-lists.json'), path.join(HOME, 'levels.json')]
  const was = readJson(CONFIG_FILE, {})
  fs.mkdirSync(dir, { recursive: true })
  for (const [k, lists] of Object.entries(sources)) fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify({ v: 1, at: Date.now(), lists }))
  fs.writeFileSync(path.join(HOME, 'model-lists.json'), JSON.stringify({ p: { baseUrl: 'x', models } }))
  if (config) writeJson(CONFIG_FILE, { ...was, ...config })
  R.forgetRankings()
  try {
    await body(R)
  } finally {
    await tick() // a level kept in the background lands first
    for (const f of files) fs.rmSync(f, { force: true })
    writeJson(CONFIG_FILE, was)
    R.forgetRankings()
  }
}
const tick = () => new Promise((done) => setImmediate(done))

test('BenchLM decides: a model it has is its score there; the others\' mean is put on its scale by a line through the models both know; one no source knows is guessed', async () => {
  const names = []
  const overall = []
  const others = []
  // ten models both know: BenchLM = .2 + .5 x the others' percentile
  for (let i = 0; i < 10; i++) names.push(`known-${i}`), overall.push(0.2 + 0.5 * (i / 9)), others.push(i / 9)
  // two the others rank in a way BenchLM does not agree with: BenchLM wins
  names.push('new-big', 'old-small'), overall.push(0.58, 0.53), others.push(0.1, 0.9)
  const listed = [...names, 'only-others', 'nobody-7b']
  const sources = { benchlm: [{ names, pct: overall, kinds: ['overall'] }], epoch: [{ names: [...names, 'only-others'], pct: [...others, 0.6], kinds: ['general'] }] }
  await withRankings(sources, listed, null, async (R) => {
    const p = (m) => R.priorOf(m)
    assert.deepEqual(p('new-big'), { score: 0.58, guessed: false }, "BenchLM's score is the model's")
    assert.ok(p('new-big').score > p('old-small').score, 'the others\' opposite order did not win')
    // before the line is made the others stand as they are (provisional); once made, on BenchLM's scale
    assert.equal(p('only-others').score, 0.6)
    await R.fitted()
    const want = 0.2 + 0.5 * 0.6
    assert.ok(Math.abs(p('only-others').score - want) < 0.02 && !p('only-others').guessed, `only the others know it: ${p('only-others').score}, want about ${want}`) // the two that disagree pull the line a little
    assert.equal(p('nobody-7b').guessed, true)
    // the line is kept: a new run of it needs no pass over the models
    const { HOME } = await import('../src/config.js')
    assert.ok(JSON.parse(fs.readFileSync(path.join(HOME, 'rankings', 'fit.json'), 'utf8')).line.a > 0)
  })
})

test('the line is fitted only with enough models both know, and only when it rises', async () => {
  const { fitLine } = await import('../src/rankings.js')
  const pts = (n, f) => Array.from({ length: n }, (_, i) => [i / n, f(i / n)])
  const fit = (ps) => fitLine(ps.map((x) => x[0]), ps.map((x) => x[1]))
  const l = fit(pts(8, (x) => 0.2 + 0.5 * x))
  assert.ok(Math.abs(l.a - 0.5) < 1e-9 && Math.abs(l.b - 0.2) < 1e-9)
  assert.equal(fit(pts(7, (x) => 0.2 + 0.5 * x)), null, 'fewer than 8: none')
  assert.equal(fit(pts(10, (x) => 0.9 - 0.5 * x)), null, 'a line that falls would say the opposite of BenchLM')
  assert.equal(fit(pts(10, () => 0.5)), null)
})

test('levels: Unrated for the models no ranking knows, then Quick, Everyday, Build, Expert by the boundaries (a boundary belongs to the level above); a model moves only 5 points past one', async () => {
  const at = [['m95', 0.95], ['m85', 0.85], ['m80', 0.8], ['m79', 0.79], ['m60', 0.6], ['m59', 0.59], ['m35', 0.35], ['m34', 0.34], ['m0', 0], ['hold', 0.62]]
  const sources = { benchlm: [{ names: at.map((x) => x[0]), pct: at.map((x) => x[1]), kinds: ['overall'] }] }
  const names = [...at.map((x) => x[0]), 'nobody-7b']
  await withRankings(sources, names, null, async (R) => {
    const lv = (m) => R.levelOf({ provider: 'p', model: m })
    assert.deepEqual(R.LEVELS, ['Unrated', 'Quick', 'Everyday', 'Build', 'Expert'])
    assert.deepEqual(['m95', 'm85', 'm80', 'm79', 'm60', 'm59', 'm35', 'm34', 'm0', 'nobody-7b'].map(lv), ['Expert', 'Expert', 'Expert', 'Build', 'Build', 'Everyday', 'Everyday', 'Quick', 'Quick', 'Unrated'])
    assert.equal(R.isSmall({ provider: 'p', model: 'm0' }), true)
    assert.equal(R.isSmall({ provider: 'p', model: 'm95' }), false)
    assert.equal(R.isSmall({ provider: 'p', model: 'nobody-400b' }), false, 'unknown, and its name says big: not small')
    assert.equal(R.isSmall({ provider: 'p', model: 'nobody-0.8b' }), true, 'unknown, and its name says small')
    // hysteresis: "hold" is Build at 62 and stays Build down to 55, is Everyday below; once Everyday it stays until 65
    const set = async (v) => {
      await tick()
      const { HOME } = await import('../src/config.js')
      fs.writeFileSync(path.join(HOME, 'rankings', 'benchlm.json'), JSON.stringify({ v: 1, at: Date.now() + v * 1000, lists: [{ names: ['hold'], pct: [v / 100], kinds: ['overall'] }] }))
      R.forgetRankings()
      await tick()
    }
    assert.equal(lv('hold'), 'Build')
    await set(57)
    assert.equal(lv('hold'), 'Build', '57 after Build: kept')
    await set(54)
    assert.equal(lv('hold'), 'Everyday', '54: past the margin')
    await set(64)
    assert.equal(lv('hold'), 'Everyday', '64 after Everyday: kept')
    await set(65)
    assert.equal(lv('hold'), 'Build', '65: moves')
  })
})

test('the level boundaries are yours: three whole numbers 0 to 100 in steps of 5, each above the last; new ones apply at once, with no model held by the margin', async () => {
  const { validRanges, DEFAULT_RANGES } = await import('../src/rankings.js')
  assert.deepEqual(DEFAULT_RANGES, [35, 60, 80])
  for (const bad of [[60, 35, 80], [35, 35, 80], [-5, 60, 80], [35, 60, 105], [35, 62, 80], [35, 60], 'x', null, [35.5, 60, 80]]) assert.equal(validRanges(bad), false, JSON.stringify(bad))
  assert.equal(validRanges([0, 5, 100]), true)
  const cfg = {}
  for (const bad of [[60, 35, 80], [35, 60], [35, 61, 80], 'x']) assert.throws(() => setSetting(cfg, 'levelRanges', bad), /levelRanges/)
  setSetting(cfg, 'levelRanges', [40, 65, 85])
  assert.deepEqual(cfg.levelRanges, [40, 65, 85])
  setSetting(cfg, 'levelRanges', [35, 60, 80])
  assert.equal(cfg.levelRanges, undefined, 'the defaults are not kept')
  const sources = { benchlm: [{ names: ['a', 'b', 'c'], pct: [0.9, 0.7, 0.5], kinds: ['overall'] }] }
  await withRankings(sources, ['a', 'b', 'c'], { levelRanges: [10, 20, 30] }, async (R) => {
    const lv = (m) => R.levelOf({ provider: 'p', model: m })
    assert.deepEqual(['a', 'b', 'c'].map(lv), ['Expert', 'Expert', 'Expert'])
    const { CONFIG_FILE, readJson, writeJson } = await import('../src/config.js')
    await tick()
    writeJson(CONFIG_FILE, { ...readJson(CONFIG_FILE, {}), levelRanges: [60, 80, 95] })
    assert.deepEqual(['a', 'b', 'c'].map(lv), ['Build', 'Everyday', 'Quick'], 'exact, whatever the levels were')
  })
})

test('the orchestrator\'s levels: a model no ranking knows serves Quick\'s jobs only when no Quick model can take one', async () => {
  const sources = { benchlm: [{ names: ['strong', 'weak'], pct: [0.9, 0.2], kinds: ['overall'] }] }
  await withRankings(sources, ['strong', 'weak', 'nobody-7b'], null, async () => {
    const { ladder, SIZES, WORK } = await import('../src/orchestrator.js')
    assert.deepEqual(SIZES, ['Quick', 'Everyday', 'Build', 'Expert'])
    assert.deepEqual([...new Set(Object.values(WORK))], ['all'], 'one ladder for every kind of job')
    const lad = ladder(['strong', 'weak', 'nobody-7b'].map((model) => ({ provider: 'p', model, tools: true })))
    assert.deepEqual(Object.fromEntries(Object.entries(lad).map(([l, ms]) => [l, ms.map((m) => m.model)])), { Unrated: ['nobody-7b'], Quick: ['weak'], Everyday: [], Build: [], Expert: ['strong'] })
  })
})

test('orchestrator: a refused key puts the whole provider later and the same level goes on; kept across a restart, expiring; Retry-After when longer', async () => {
  const sources = { benchlm: [{ names: ['top', 'a1', 'a2', 'a3'], pct: [0.9, 0.75, 0.7, 0.65], kinds: ['overall'] }] }
  const file = path.join(process.env.HEART_HOME, 'out.json')
  fs.rmSync(file, { force: true })
  await withRankings(sources, ['top', 'a1', 'a2', 'a3'], null, async () => {
    const O = await import('../src/orchestrator.js')
    const { cantRun } = await import('../src/client.js')
    const pool = [['p', 'a1'], ['p', 'a3'], ['q', 'a2'], ['q', 'top']].map(([provider, model]) => ({ provider, model, tools: true }))
    const asked = []
    const events = []
    const s = {
      orchestrator: { pool: () => pool }, chat: { turns: [] }, client: { provider: 'q', model: 'main' }, ui: { print() {}, event: (e) => events.push(e) },
      subagent: async (a) => {
        asked.push(a.model)
        if (a.model.startsWith('p ')) throw Object.assign(new Error('401: bad key'), { status: 401 })
        return 'done it'
      },
    }
    assert.match(await O.runJob(s, { kind: 'code', size: 'Build', prompt: 'x', level_why: 'a test shows it' }), /code, Build\) done by q a2/)
    assert.deepEqual(asked, ['p a1', 'q a2'], 'the next one of the level, not the provider\'s other model, not a level up')
    assert.ok(O.isOut(pool[0]) && O.isOut(pool[1]) && !O.isOut(pool[2]))
    assert.equal(events.find((e) => e.subtype === 'job_start').level_why, 'a test shows it')
    assert.match(s.jobs[0].tries[0].chose, /Build: a test shows it/)
    assert.equal(s.jobs[0].tries[0].out, '30 min')
    // only the refused provider left: still asked (later, never out)
    asked.length = 0
    pool.splice(2)
    await O.runJob(s, { kind: 'code', size: 'Build', prompt: 'x' })
    assert.deepEqual(asked.slice(0, 2), ['p a1', 'p a3'])

    const restarted = () => spawnSync(process.execPath, ['--input-type=module', '-e', `const O = await import(${JSON.stringify(new URL('../src/orchestrator.js', import.meta.url).href)}); console.log(O.isOut({ provider: 'p', model: 'a3' }))`], { encoding: 'utf8' }).stdout.trim()
    assert.equal(restarted(), 'true', 'kept across a restart')
    fs.writeFileSync(file, JSON.stringify({ 'p/*': Date.now() - 1 }))
    assert.equal(restarted(), 'false', 'an expired one is gone')
    O.markOut({ provider: 'z', model: 'm' }, { status: 429 })
    assert.ok(Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).every((until) => until > Date.now()), 'expired entries dropped')

    assert.equal(O.outFor({}), 30 * 60_000)
    assert.equal(O.outFor({ retryAfter: '10' }), 30 * 60_000)
    assert.equal(O.outFor({ retryAfter: '7200' }), 7_200_000)
    assert.ok(O.outFor({ retryAfter: new Date(Date.now() + 7_200_000).toUTCString() }) > 7_000_000)
    for (const e of [{ status: 401 }, { status: 403 }, { status: 404 }, { status: 400, message: 'Claude Code: Credit balance is too low' }, { status: 400, message: 'Codex: you have hit your usage limit' }]) assert.ok(cantRun(e), e.message ?? String(e.status))
    for (const e of [{ status: 400, message: 'bad request' }, { status: 400, filtered: true, message: 'usage limit' }, { message: 'x is not a function' }]) assert.ok(!cantRun(e), e.message)
  })
  fs.rmSync(file, { force: true })
})

test('wasted time: empty looks and HeartCode\'s refusals count as finding nothing new (the stuck note at 8); a name that never came up gets a note, nothing refused', async () => {
  const { newGuard, emptyResult, unseenName } = await import('../src/agent.js')
  assert.ok(emptyResult('search', { query: 'x' }, 'no matches for x in 3 files searched'))
  assert.ok(emptyResult('list_files', {}, 'no files'))
  assert.ok(emptyResult('run_command', { command: 'find . -name "*.mp4"' }, 'exit code 0\n(no output)'))
  assert.ok(!emptyResult('run_command', { command: 'mkdir out' }, 'exit code 0\n(no output)'), 'a command that changes things says nothing when it works')
  assert.ok(!emptyResult('search', { query: 'x' }, 'a.js:1: x'))
  const g = newGuard()
  let note = ''
  for (let i = 0; i < 8; i++) note += g.after('run_command', { command: `find / -name "v${i}.mp4"` }, i % 2 ? 'exit code 0\n(no output)' : 'Not run: in plan mode only commands that read run (ls, cat, grep, git status/log/diff). Put this command in the plan.')
  assert.match(note, /You look stuck: you made 8 calls in a row that found nothing new/)
  // the made-up name: not in the user's words nor any tool's result (a helper's job, written by a model, doesn't count)
  const origin = { messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'what do you see in this' }, { role: 'tool', content: 'README.md\nengine/main.rs' }] }
  const helper = { origin, messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Find models_faster-2026.mp4 under /Users/me' }] }
  const empty = 'exit code 1\n(no output)'
  assert.match(unseenName(helper, 'run_command', { command: 'find ~ -name "models_faster-2026.mp4"' }, empty), /"models_faster-2026\.mp4" never came up/)
  assert.equal(unseenName(helper, 'run_command', { command: 'find . -name "main.rs"' }, empty), '', 'a name a tool showed')
  assert.equal(unseenName(helper, 'run_command', { command: 'find ~ -name "x.mp4"' }, 'exit code 0\n./x.mp4'), '', 'found: nothing to say')
  assert.equal(unseenName({ messages: [{ role: 'user', content: 'open report.pdf' }] }, 'search', { query: 'q', path: 'report.pdf' }, 'no matches for q in 1 file searched'), '', 'the user named it')
})

test('a worker that looks stuck: the orchestrator\'s model decides (keep going or stop, the next model takes it); with no other model it keeps going, told to change its approach', async () => {
  const { askDirector } = await import('../src/orchestrator.js')
  const asked = []
  const mk = (reply, pool) => ({ client: { chat: async ({ messages }) => (asked.push(messages[0].content), { content: reply }) }, orchestrator: { pool: () => pool }, ui: { print() {}, event() {} } })
  const m = { provider: 'p', model: 'one', tools: true }
  const other = { provider: 'p', model: 'two', tools: true }
  const job = () => ({ n: 1, prompt: 'make x', tried: new Set(), level: 0, stage: 'single', watch: [] })
  assert.equal(await askDirector(mk('stop: it is going in circles', [m, other]), job(), m, 'got the same error 3 times', 'ran x'), false)
  assert.match(asked.at(-1), /keep going[\s\S]*or stop so the job runs again on two/)
  assert.equal(await askDirector(mk('keep: it is close', [m, other]), job(), m, 'why', 'did'), true)
  const n = asked.length
  assert.equal(await askDirector(mk('stop', [m]), job(), m, 'why', 'did'), true, 'no other model: keep going')
  assert.equal(asked.length, n, 'nobody asked then')
})

test('checks: npm\'s placeholder test and watch scripts aren\'t run; a small change is at most 2 files and 60 lines; names HeartCode showed in the system prompt or a search\'s words aren\'t "never came up"', async () => {
  const { checkCommands } = await import('../src/tools.js')
  const { smallChange, unseenName } = await import('../src/agent.js')
  assert.deepEqual(checkCommands(project({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', build: 'tsc' } }) })), ['npm run build'])
  assert.deepEqual(checkCommands(project({ 'package.json': JSON.stringify({ scripts: { test: 'vitest --watch', lint: 'eslint .' } }) })), ['npm run lint'])
  const dir = project({ 'a.js': 'x\n' })
  const s = (now, before = 'x\n') => (fs.writeFileSync(path.join(dir, 'a.js'), now), { root: dir, changed: new Set(['a.js']), newFns: new Set(), chat: { turns: [{ files: { 'a.js': before } }] } })
  assert.ok(smallChange(s('y\n')))
  assert.ok(!smallChange(s(Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n'))), '80 lines in one file is more than small')
  const empty = 'exit code 1\n(no output)'
  const m = { messages: [{ role: 'system', content: 'Its root: src/ · rankings.js' }, { role: 'user', content: 'look around' }] }
  assert.equal(unseenName(m, 'run_command', { command: 'find . -name rankings.js' }, empty), '', 'in the system prompt')
  assert.equal(unseenName(m, 'search', { query: 'config.json' }, 'no matches for config.json in 3 files searched'), '', "a search's words aren't a file it looked for")
  assert.match(unseenName(m, 'search', { query: 'x', path: 'made-up.json' }, 'no matches for x in 1 file searched'), /made-up\.json/)
})

test('the manage tool asks "this project or every project?" for what can be either, unless the message said; nothing changes when they don\'t choose', async () => {
  const { Director } = await import('../src/director.js')
  const done = []
  const app = { root: project(), cfg: {}, applyScoped: (name, value, where) => (done.push([name, value, where]), `${name}: ${where}`), applySetting: (n, v) => (done.push([n, v, 'global']), 'ok'), reload() {}, settings: () => '' }
  const d = new Director(app)
  const asked = []
  const ui = (answer) => ({ full: false, print() {}, warn() {}, step() {}, spinner() {}, stopSpin() {}, async confirm() { return true }, async pick(q, items) { asked.push(q); return answer ? items.find((i) => new RegExp(answer).test(i.label)) : null } })
  // not said: asked; the answer decides
  assert.match(await d.manage({ action: 'save', kind: 'setting', name: 'orchestrator', value: 'p/m' }, { ui: ui('Every project') }), /orchestrators: global/)
  assert.match(asked.at(-1), /for this project only, or for every project\?/)
  assert.match(await d.manage({ action: 'save', kind: 'setting', name: 'mode', value: 'manual' }, { ui: ui('This project') }), /mode: project/)
  // said in the message: not asked
  const n = asked.length
  assert.match(await d.manage({ action: 'save', kind: 'setting', name: 'workers', value: 'p/m', scope: 'global' }, { ui: ui(null) }), /workers: global/)
  assert.equal(asked.length, n)
  // a global-only setting: never asked
  await d.manage({ action: 'save', kind: 'setting', name: 'effort', value: 'high' }, { ui: ui(null) })
  assert.equal(asked.length, n)
  // Esc, no choice: nothing changed
  const before = done.length
  assert.match(await d.manage({ action: 'save', kind: 'setting', name: 'models', value: 'p/m' }, { ui: ui(null) }), /nothing was changed/)
  assert.equal(done.length, before)
  // a new skill: asked where it goes
  const skill = '---\ndescription: says hi\n---\nSay hi.'
  assert.match(await d.manage({ action: 'save', kind: 'skill', name: 'hello', content: skill }, { ui: ui('This project') }), /Saved the skill hello/)
  assert.ok(fs.existsSync(path.join(app.root, '.heartcode', 'skills', 'hello.md')) || fs.readdirSync(path.join(app.root, '.heartcode')).length, 'in the project')
  assert.match(asked.at(-1), /The skill hello: for this project only/)
})

test('the agent tool\'s items: the same job for each, all at the same time, the answers together under each item', async () => {
  const { runTool } = await import('../src/tools.js')
  const started = []
  let live = 0
  let most = 0
  const s = { root: project(), ui: { permission: 'all', overrides: {}, print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, warn() {} }, chat: { id: 'c', turns: [] }, client: {}, strat: {}, track() {},
    subagent: async (a) => { started.push(a); most = Math.max(most, ++live); await new Promise((r) => setTimeout(r, 50)); live--; return a.prompt.includes('Your item: b') ? (() => { throw new Error('b broke') })() : `done ${a.description}` } }
  const out = await runTool('agent', { description: 'describe', prompt: 'Say what this folder is.', items: ['a', 'b', 'c'] }, s)
  assert.equal(started.length, 3)
  assert.equal(most, 3, 'all at the same time')
  assert.match(started[0].prompt, /Say what this folder is\.\n\nYour item: a/)
  assert.match(out, /## a\ndone describe: a[\s\S]*## b\nerror: b broke[\s\S]*## c\ndone describe: c/)
  assert.match(await runTool('agent', { description: 'one', prompt: 'x' }, s), /done one/, 'no items: one job, as before')
})

test('search: every file (past the first 2,000), with lines around each match; the system prompt\'s start stays the same until compacting; a model\'s measured speed orders two about as good', async () => {
  const { searchFiles } = await import('../src/tools.js')
  const files = Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [`f/a${String(i).padStart(4, '0')}.txt`, 'nothing\n']))
  files['z/late.js'] = 'one\ntwo\nconst NEEDLE_99 = 1\nfour\nfive\n'
  const dir = project(files)
  assert.match(await searchFiles(dir, 'NEEDLE_99'), /z\/late\.js-2- two\nz\/late\.js:3: const NEEDLE_99 = 1\nz\/late\.js-4- four/)
  assert.match(await searchFiles(dir, 'NEEDLE_99', '', 50, 0), /^z\/late\.js:3: const NEEDLE_99 = 1$/)
  // the system prompt: a new file at the root doesn't change it (its cache holds) until the conversation is compacted
  const { systemParts } = await import('../src/agent.js')
  const root = project({ 'a.js': 'x' })
  const s = { workflow: true, root, strat: {}, ui: {}, client: { provider: 'p', model: 'm' } }
  const first = systemParts(s)[0][1]
  fs.writeFileSync(path.join(root, 'b.js'), 'y')
  assert.equal(systemParts(s)[0][1], first)
  s.rootShown = undefined // what compacting does
  assert.match(systemParts(s)[0][1], /b\.js/)
  // speed: kept per model; between two about as good, the faster first
  const { noteSpeed, speedOf, bestFirst } = await import('../src/rankings.js')
  noteSpeed('p', 'slow-twin', 1000, 20_000)
  noteSpeed('p', 'fast-twin', 1000, 1000)
  assert.ok(speedOf({ provider: 'p', model: 'fast-twin' }) > speedOf({ provider: 'p', model: 'slow-twin' }))
  assert.deepEqual(bestFirst([{ provider: 'p', model: 'slow-twin' }, { provider: 'p', model: 'fast-twin' }]).map((m) => m.model), ['fast-twin', 'slow-twin'])
})

test('a failed command shows the project\'s code where it failed; an edit\'s stray markers that broke a file are taken out', async () => {
  const { sourceAt, runTool } = await import('../src/tools.js')
  const dir = project({ 'src/a.js': 'one\ntwo\nthree\nboom()\nfive\n' })
  const at = sourceAt(dir, `Error: boom\n    at f (${dir}/src/a.js:4:3)\n    at g (${dir}/node_modules/x/i.js:1:1)`)
  assert.match(at, /The code where it failed:\nsrc\/a\.js:4\n[\s\S]*4> boom\(\)/)
  assert.doesNotMatch(at, /node_modules/)
  const ui = { permission: 'all', overrides: {}, print() {}, step() {}, result() {}, spinner() {}, stopSpin() {}, warn() {}, async confirm() { return true } }
  const s = { workflow: true, root: project({ 'ok.json': '{"a": 1}\n' }), ui, chat: { id: 'c', turns: [{ files: {} }] }, client: {}, track() {}, formatters: new Map(), noFormat: true, noLsp: true, noTypes: true }
  const out = await runTool('write_file', { path: 'ok.json', content: '<<<<<<< SEARCH\n{"a": 2}\n>>>>>>> REPLACE\n' }, s)
  assert.match(out, /took out 2 stray lines/)
  assert.equal(fs.readFileSync(path.join(s.root, 'ok.json'), 'utf8').trim(), '{"a": 2}')
})

test('slow file work runs in a worker: a search through a big folder leaves the main thread free (the screen, keys and Esc), and Esc stops it at once', async () => {
  const { searchFiles, listFilesAsync } = await import('../src/tools.js')
  const os = await import('node:os')
  const big = fs.mkdtempSync(path.join(os.tmpdir(), 'heart-big-')) // not a git folder: every file is walked and read
  try {
    for (let d = 0; d < 40; d++) {
      fs.mkdirSync(path.join(big, `d${d}`))
      for (let f = 0; f < 500; f++) fs.writeFileSync(path.join(big, `d${d}`, `f${f}.txt`), `line one\nline two ${d}-${f}\n`)
    }
    let ticks = 0
    let longest = 0
    let last = Date.now()
    const iv = setInterval(() => ((longest = Math.max(longest, Date.now() - last)), (last = Date.now()), ticks++), 5)
    const out = await searchFiles(project(), 'two 39-499', big, 50, 0)
    clearInterval(iv)
    assert.match(out, /f499\.txt:2: line two 39-499/)
    assert.ok(longest < 250, `the main thread was never stopped for long: the longest gap ${longest} ms (${ticks} ticks)`)
    assert.equal((await listFilesAsync(big, Infinity)).length, 20_000)
    // Esc: stopped at once
    const ac = new AbortController()
    const p = searchFiles(project(), 'nothing like this', big, 50, 0, ac.signal)
    setTimeout(() => ac.abort(), 30)
    const t0 = Date.now()
    await assert.rejects(p, { name: 'AbortError' })
    assert.ok(Date.now() - t0 < 500, `stopped in ${Date.now() - t0} ms`)
  } finally {
    fs.rmSync(big, { recursive: true, force: true })
  }
})

test('an error of HeartCode\'s own: said once, with where the whole of it is; with the errors log off, in the crash file', async () => {
  const { ownError, logKinds, LOG_DIR, CRASH_FILE } = await import('../src/log.js')
  const had = logKinds.errors
  logKinds.errors = false
  const say = ownError(new Error('one\nthing'))
  assert.ok(say.endsWith(`carried on: one thing (details: ${CRASH_FILE} or /settings → Logs)`), say)
  assert.match(fs.readFileSync(CRASH_FILE, 'utf8'), /\[crash\] own error[^\n]*\nError: one\nthing\n\s+at /)
  assert.equal(ownError(new Error('one\nthing')), null) // again (from anywhere): quiet
  logKinds.errors = true
  const e = new Error('another')
  assert.ok(ownError(e).includes(path.join(LOG_DIR, 'errors.log')))
  assert.match(fs.readFileSync(path.join(LOG_DIR, 'errors.log'), 'utf8'), /\[crash\] Error: another/)
  logKinds.errors = had
  fs.rmSync(path.join(LOG_DIR, 'errors.log')) // meant: the runner fails a run that leaves a logged crash
})

test('a corrupt or half-written session opens with what is there, or not at all; files that hold null are as if absent', async () => {
  const { readChatFile } = await import('../src/sessions.js')
  const { readJson } = await import('../src/config.js')
  const dir = project({ 'bad.json': '{"id":', 'null.json': 'null', 'odd.json': JSON.stringify({ id: 'x', messages: [null, { role: 'assistant', tool_calls: [null, {}] }], turns: [null, {}], log: null }) })
  assert.equal(readChatFile(path.join(dir, 'bad.json')), null)
  assert.equal(readChatFile(path.join(dir, 'null.json')), null)
  const c = readChatFile(path.join(dir, 'odd.json'))
  assert.deepEqual([c.messages, c.turns, c.history], [[{ role: 'assistant', tool_calls: [] }], [{ task: '', files: {} }], []])
  assert.deepEqual(readJson(path.join(dir, 'null.json'), {}), {})
})

test('a model reply with null content and half a tool call is made whole', async () => {
  const { Client } = await import('../src/client.js')
  const http = await import('node:http')
  const bodies = [{ choices: [{ message: { content: null, reasoning: { text: 'hm' }, tool_calls: [null, {}, { function: { name: 'read_file', arguments: { path: 'a' } } }] } }] }, null]
  const server = http.createServer((q, res) => res.end(JSON.stringify(bodies.shift()))).listen(0)
  const client = new Client({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'm' })
  const r = await client.chat({ messages: [{ role: 'user', content: 'x' }], stream: false }, {})
  assert.deepEqual([r.content, r.reasoning, r.toolCalls.map((t) => [t.function.name, t.function.arguments, Boolean(t.id)])], ['', 'hm', [['read_file', '{"path":"a"}', true]]])
  const none = await client.chat({ messages: [{ role: 'user', content: 'x' }], stream: false }, {}) // a body that is just null
  assert.deepEqual([none.content, none.toolCalls], ['', []])
  server.close()
})

test('a bad message between the screen and the engine is logged, not thrown', async () => {
  const { Host } = await import('../src/host.js')
  const said = []
  const host = Object.assign(Object.create(Host.prototype), { byKey: new Map(), caught: (e, what) => said.push(what) })
  for (const m of [null, { tabs: 'show' }, { t: 'gone' }]) host.onMessage(m)
  assert.equal(said.length, 1)
})
