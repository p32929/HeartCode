// HeartCode's own functions, called directly: real code, real files in the sandbox, no model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { project, config } from './lib.mjs'

const { droppedPaths, wrapAnsi, markdownRows, rank } = await import('../src/ui.js')
const { stripThink } = await import('../src/client.js')
const { hideSecrets } = await import('../src/config.js')
const { setSetting, SETTING_INFO, solidPng } = await import('../src/settings.js')
const { newChat, saveChat, readChatFile } = await import('../src/sessions.js')
const { resultBlock } = await import('../src/result.js')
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
