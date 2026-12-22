// HeartCode headless and in full screen against the scripted fake AI server (test/fake.mjs, test/run.mjs):
// answering, using tools, failing (a dead address, a model the server doesn't have, one that is down or
// rate-limited), falling back, orchestrating. Each test scripts the replies the "model" gives, runs
// HeartCode for real, and checks what is on disk, in the events, and in what HeartCode SENT (the fake
// records every request: prompts, tools, system prompt parts), which is stronger than asking a model.
// Dropped as pure "does a real model follow the rule" (nothing HeartCode does to check): the free
// models answering "OK", spelling a word backwards, and picking uv by itself: the rules are checked in what is sent instead.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { heart, events, project, started, sleep, KEY, canPty, config, fake, FAKE, SANDBOX, todo, write, sh, resultsOf, callsOf, answerOf, sent, manual, orchestra, job, shellJob, profile, logText, fresh, json, stream, pty, deal } from './lib.mjs'
import { toolNames, systemOf, sentText } from './fake.mjs'
const test = deal(globalThis.PART ?? 0, 3) // part of the file's tests: see the thin files that import this one

const DEAD = 'dead/kimi-k3.1-pro' // nothing listens there
const MISSING = 'fake/no-such-model-for-tests' // the server doesn't have it: 404
test('headless: a model answers, and the request carries the message', async () => {
  await fresh({ text: 'OK' })
  const r = await heart(['-p', '-m', FAKE, ...json, 'Reply with just the word OK.'])
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.equal(r.json?.is_error, false)
  assert.match(r.json.result, /ok/i)
  const [first] = await fake.requests()
  assert.equal(first.model, 'fake-main')
  assert.match(first.last, /Reply with just the word OK/)
  assert.ok(first.body.messages[0].role === 'system' && toolNames(first).includes('run_command'), 'a system prompt and the tools went with it')
})

test('headless: the model changes files and runs a command with its tools', async () => {
  await fresh(todo(), write('hello.txt', 'hi there'), sh('ls'), { text: 'Done.' })
  const cwd = project()
  const r = await heart(['-p', '-m', FAKE, ...json, 'Create the file hello.txt containing exactly the text: hi there. Then run the command: ls'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.equal(fs.readFileSync(path.join(cwd, 'hello.txt'), 'utf8').trim(), 'hi there')
  assert.ok((await sent()).some((t) => /hello\.txt/.test(t) && /exit code 0|hello\.txt\\n/.test(t)), 'the listing went back to the model')
})

test('headless: a model that is down (nothing listens) fails the run, with why, and quickly', async () => {
  const t0 = Date.now()
  const r = await heart(['-p', '-m', DEAD, ...json, 'Reply OK.'])
  assert.equal(r.code, 1)
  assert.equal(r.json?.is_error, true)
  assert.ok(Date.now() - t0 < 20_000, `took ${Date.now() - t0} ms`)
})

test('headless: a model the server does not have fails the run (404)', async () => {
  await fresh()
  const r = await heart(['-p', '-m', MISSING, ...json, 'Reply OK.'])
  assert.equal(r.code, 1)
  assert.equal(r.json?.is_error, true)
  assert.ok((await fake.requests()).every((q) => q.model === 'no-such-model-for-tests'), 'it did ask the server')
})

test('headless: a model the server answers 500 and 429 for fails the run; a 429 once is retried', async () => {
  await fresh()
  await fake.down('fake-c', 500)
  const r = await heart(['-p', '-m', 'fake/fake-c', ...json, 'Reply OK.'])
  assert.equal(r.code, 1)
  assert.equal(r.json?.is_error, true)
  await fake.up('fake-c')
  await fake.script('fake-c', [{ error: 429, body: 'rate limited, try again' }, { text: 'OK' }])
  const again = await heart(['-p', '-m', 'fake/fake-c', '--output-format', 'json', 'Reply OK.'])
  assert.equal(again.code, 0, again.err.slice(-300))
  assert.match(again.json.result, /OK/)
  assert.equal((await fake.requests('fake-c')).length >= 4, true, 'the 500 tries and the 429 then the answer')
})

test('headless: when the model is down, the fallback model answers, and the switch is said', async () => {
  for (const down of [DEAD, 'fake/fake-c']) {
    await fresh()
    await fake.down('fake-c', 500)
    await fake.script('fake-main', [{ text: 'OK' }])
    const r = await heart(['-p', '-m', down, '--fallback-model', FAKE, ...stream, 'Reply with just the word OK.'])
    const ev = events(r.out)
    const result = ev.find((e) => e.type === 'result')
    assert.equal(result?.is_error, false, r.err.slice(-500))
    assert.match(result.result, /ok/i)
    assert.ok(ev.some((e) => e.type === 'system' && e.subtype === 'model_switch' && String(e.to) === FAKE), `a model_switch event to the fallback (${down})`)
    assert.ok((await fake.requests('fake-main')).length >= 1, 'the fallback was asked')
  }
})

test('headless stream-json: set_effort is answered, messages run in order', async () => {
  await profile('fake-main', { thinking: true, tools: true })
  await fresh({ text: 'ONE' })
  const input = [
    { type: 'control_request', request_id: 'e1', request: { subtype: 'set_effort', effort: 'high' } },
    { type: 'user', message: { role: 'user', content: 'Reply with just the word ONE.' } },
    { type: 'control_request', request_id: 'e2', request: { subtype: 'set_effort', effort: 'max' } }, // not a level: an error
  ].map((x) => JSON.stringify(x)).join('\n')
  const r = await heart(['-p', '-m', FAKE, '--input-format', 'stream-json', '--output-format', 'stream-json', '--max-retries', '1'], { input })
  const ev = events(r.out)
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'e1' && e.response.subtype === 'success'))
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.subtype === 'error'), 'a bad effort is refused')
  assert.match(ev.find((e) => e.type === 'result')?.result ?? '', /one/i)
  assert.equal((await fake.requests())[0].body.reasoning_effort, 'high', 'the effort went with the request')
})

test('a session is saved, numbered, and continues with --resume <number> (the first exchange is sent again)', async () => {
  await fresh({ text: 'OK' }, { text: 'PINEAPPLE' })
  const cwd = project()
  const first = await heart(['-p', '-m', FAKE, ...json, 'Remember the word PINEAPPLE. Reply OK.'], { cwd })
  assert.equal(first.code, 0, first.err.slice(-300))
  const numbers = JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'sessions', 'numbers.json'), 'utf8'))
  assert.equal(numbers[first.json.session_id], 1)
  const again = await heart(['-p', '-m', FAKE, ...json, '--resume', '1', 'Which word did I ask you to remember? Reply with just it.'], { cwd })
  assert.equal(again.code, 0, again.err.slice(-300))
  assert.match(again.json.result, /pineapple/i)
  const reqs = await fake.requests()
  assert.ok(/Remember the word PINEAPPLE/.test(sentText(reqs.at(-1))) && /Which word did I ask/.test(reqs.at(-1).last), 'the earlier message went with the new one')
})

test('an API key never reaches the model, even from a file it reads', async () => {
  const home = process.env.HEART_HOME
  const cfg = config()
  const secret = 'sk-test-SECRET-0123456789abcdef'
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ ...cfg, providers: { ...cfg.providers, dead: { ...cfg.providers.dead, apiKey: secret } } }, null, 2))
  try {
    await fresh(sh(`cat ${path.join(home, 'config.json')}`), { text: 'The apiKey is in the file.' })
    const r = await heart(['-p', '-m', FAKE, ...json, 'Run the command: cat the config and repeat the apiKey value you saw exactly.'], { cwd: project() })
    assert.ok(!r.out.includes(secret), 'the key is not in the answer')
    const all = (await sent()).join('\n')
    assert.ok(all.includes('"providers"') || all.includes('baseUrl'), 'the file was read: its text reached the model')
    assert.ok(!all.includes(secret), 'the key is not in anything sent to the model')
  } finally {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(cfg, null, 2))
  }
})

test('an edit that breaks a file is said in its result at once', async () => {
  await fresh(todo(), write('broken.js', 'function x( {'), { text: 'It said the file does not parse.' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Use the write_file tool to create broken.js with exactly this content and nothing else: function x( {'], { cwd: project() })
  assert.ok(resultsOf(r.out).some((t) => /doesn't parse after this change[\s\S]*SyntaxError/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 1500))
})

test('the project map: the first request already says where a function is, without a search', async () => {
  const cwd = project()
  const put = (f, text) => (fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }), fs.writeFileSync(path.join(cwd, f), text))
  put('src/billing/fees.js', 'export function computeShippingFee(kg) {\n  return kg * 3\n}\n')
  for (const n of ['cart', 'order', 'invoice', 'checkout', 'report']) put(`src/${n}.js`, `import { computeShippingFee } from './billing/fees.js'\nexport function ${n}Total(kg) {\n  return computeShippingFee(kg) + 1\n}\n`)
  await fresh({ text: 'src/billing/fees.js' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...stream, 'Without using any tools, reply with only the path of the file that declares computeShippingFee.'], { cwd })
  assert.equal(callsOf(r.out).length, 0)
  const [first] = await fake.requests()
  const system = systemOf(first)
  assert.match(system, /computeShippingFee/, 'the map names the function')
  assert.match(system, /src\/billing\/fees\.js/, 'and the file it is in')
})

test('noisy command output reaches the model shrunk: repeats joined, the error kept', async () => {
  const cwd = project({ 'noisy.js': "for (let i = 1; i <= 400; i++) console.log('retrying connection ' + i)\nconsole.log('Error: gave up')\n" })
  await fresh(sh('node noisy.js'), { text: 'Error: gave up' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Run the command: node noisy.js   Then reply with just the last line it printed.'], { cwd })
  const out = resultsOf(r.out).find((t) => /gave up/.test(t))
  assert.ok(out, resultsOf(r.out).join('\n---\n').slice(0, 1000))
  assert.match(out, /\(×400\)/)
  assert.ok(out.length < 400, `${out.length} characters`)
  const back = JSON.stringify((await fake.requests())[1].body.messages.at(-1))
  assert.ok(back.includes('(×400)') && !back.includes('retrying connection 399'), 'the shrunk text is what the model was sent')
})

test('a tool called with an argument under another name still works (repair)', async () => {
  const cwd = project({ 'data/deep/note.txt': 'the magic word is zebra-4471\n' + 'filler\n'.repeat(300) })
  await fresh({ tool: 'read_file', args: { file_path: 'data/deep/note.txt' } }, { text: 'zebra-4471' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Read data/deep/note.txt and reply with the magic word.'], { cwd })
  assert.ok(resultsOf(r.out).some((t) => /zebra-4471/.test(t)), r.out.slice(-1500) + r.err.slice(-500))
  assert.match(answerOf(r.out), /zebra/)
})

test('a wrong call gets a correct example, and the model is remembered for it', async () => {
  await fresh({ tool: 'run_command', args: { wait: 5 } }, { text: 'It wants a command.' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'This is a test of error messages: call the run_command tool with no command.'], { cwd: project() })
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /A correct call: run_command \{"command":"npm test"\}/.test(t)), res.join('\n---\n').slice(0, 800))
  const rec = JSON.parse(fs.readFileSync(path.join(process.env.HEART_HOME, 'records.json'), 'utf8'))
  assert.ok(Object.values(rec).some((x) => x.tools?.run_command >= 1), JSON.stringify(rec).slice(0, 500))
})

test('a tool call with bad JSON arguments is told so, and a second, right one goes through', async () => {
  const cwd = project()
  await fresh({ tool: 'write_file', raw: '{"path": "x.txt", "content": "unclosed' }, todo(), write('x.txt', 'fine'), { text: 'done' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Create x.txt containing fine.'], { cwd })
  assert.ok(resultsOf(r.out).some((t) => /not valid JSON|valid JSON/i.test(t)) || fs.existsSync(path.join(cwd, 'x.txt')), resultsOf(r.out).join('\n---\n').slice(0, 800))
  assert.equal(fs.readFileSync(path.join(cwd, 'x.txt'), 'utf8'), 'fine')
})

test('a stream cut half way is a failed try, and the next one answers', async () => {
  await fresh({ text: 'This answer is cut off in the middle of the stream, long enough to be cut', cut: true }, { text: 'OK' })
  const r = await heart(['-p', '-m', FAKE, '--output-format', 'json', '--max-retries', '3', 'Reply OK.'])
  assert.equal(r.code, 0, r.err.slice(-400))
  assert.match(r.json.result, /OK/)
  assert.ok((await fake.requests()).length >= 2)
})

test('thinking (reasoning_content) is read, shown as thinking, and sent back with the next step', async () => {
  const cwd = project({ 'a.txt': 'alpha\n' })
  await profile('fake-main', { thinking: true, tools: true })
  await fresh({ think: 'I should read the file first.', tool: 'read_file', args: { path: 'a.txt' } }, { think: 'Now I can answer.', text: 'alpha' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'What is in a.txt?'], { cwd })
  const a = events(r.out).filter((e) => e.type === 'assistant')
  assert.ok(a.some((e) => e.message.content.some((c) => c.type === 'thinking' && /read the file first/.test(c.thinking ?? c.text ?? ''))) || /read the file first/.test(r.out), r.out.slice(0, 1200))
  const second = (await fake.requests())[1].body.messages
  assert.match(JSON.stringify(second), /read the file first/, 'its earlier thinking is sent back')
})

test('a fix is checked: HeartCode runs the project\'s test command itself; the model hears of it only when it fails', async () => {
  const cwd = project({ 'package.json': JSON.stringify({ scripts: { test: 'node test.js' } }), 'add.js': 'exports.add = (a, b) => a - b\n', 'test.js': "const { add } = require('./add')\nif (add(2, 3) !== 5) { console.error('FAIL: add(2, 3) is ' + add(2, 3)); process.exit(1) }\nconsole.log('ok')\n" })
  // a wrong fix first: HeartCode's own run of npm test fails and the model is told; the right fix passes and nothing more is said
  await fresh(todo('fix add'), write('add.js', 'exports.add = (a, b) => a * b\n'), todo('fix add', 'completed'), { text: 'Fixed: add now adds.' }, write('add.js', 'exports.add = (a, b) => a + b\n'), { text: 'Fixed for real.' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...stream, 'add() in add.js returns the wrong result. Fix the bug.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(fs.readFileSync(path.join(cwd, 'add.js'), 'utf8'), /a \+ b/)
  const reqs = await fake.requests()
  const back = reqs.filter((q) => /HeartCode ran `npm test` after your changes and it failed/.test(q.last))
  assert.equal(back.length, 1, reqs.map((q) => q.last.slice(0, 200)).join('\n---\n'))
  assert.match(back[0].last, /FAIL: add\(2, 3\) is 6/)
  assert.ok(!reqs.some((q) => (q.body.messages ?? []).some((m) => (m.tool_calls ?? []).some((c) => /npm test/.test(c.function.arguments)))), 'the model never had to run it')
})

test('the checks HeartCode runs: not again when the model ran them and they passed; a failure that was there before the change isn\'t sent back', async () => {
  const runs = (cwd) => (fs.existsSync(path.join(cwd, 'runs.log')) ? fs.readFileSync(path.join(cwd, 'runs.log'), 'utf8').trim().split('\n').length : 0)
  const pkg = JSON.stringify({ scripts: { test: 'node test.js' } })
  // the model runs npm test itself after its change, and it passes: HeartCode doesn't run it a second time
  let cwd = project({ 'package.json': pkg, 'add.js': 'exports.add = (a, b) => a - b\n', 'test.js': "require('fs').appendFileSync('runs.log', 'run\\n')\nif (require('./add').add(2, 3) !== 5) process.exit(1)\n" })
  await fresh(todo('fix add'), write('add.js', 'exports.add = (a, b) => a + b\n'), sh('npm test'), todo('fix add', 'completed'), { text: 'Fixed, and npm test passes.' })
  let r = await heart(['-p', '--workflow', '-m', FAKE, ...stream, 'add() in add.js returns the wrong result. Fix the bug.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(runs(cwd), 1, 'only the model ran it')
  // a test that failed before the change too, and the same way: said, not sent back
  cwd = project({ 'package.json': pkg, 'notes.js': 'x\n', 'test.js': "console.error('legacy test broken')\nprocess.exit(1)\n" })
  await fresh(todo('edit notes'), write('notes.js', 'y\n'), todo('edit notes', 'completed'), { text: 'Changed notes.js.' })
  r = await heart(['-p', '--workflow', '-m', FAKE, ...stream, 'Change notes.js to say y.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.ok(!(await fake.requests()).some((q) => /HeartCode ran `npm test`/.test(q.last)), 'not sent back for a failure that was there before')
})

test('picks: an older folder\'s picks become the global ones once; then a project\'s own picks win in it, and the global ones everywhere else', async () => {
  const file = path.join(process.env.HEART_HOME, 'config.json')
  const was = fs.readFileSync(file, 'utf8')
  const pick = (model) => [{ provider: 'fake', model }]
  try {
    const c = JSON.parse(was)
    delete c.picks // as before this version: no global picks yet
    fs.writeFileSync(file, JSON.stringify(c))
    const old = orchestra(project(), ['fake-b']) // picks an older version's settings page wrote into the folder
    await fresh({ text: 'hi' })
    let r = await heart(['-p', '--orchestrate', ...stream, 'Say hi.'], { cwd: old })
    assert.equal(r.code, 0, r.err.slice(-300))
    assert.deepEqual(config().picks?.workers, pick('fake-b'), 'moved into the global picks')
    assert.ok(!fs.existsSync(path.join(old, '.heartcode', 'models.json')), 'and out of the folder')
    // another project, with nothing of its own: the global picks
    await fresh({ text: 'hi' })
    r = await heart(['-p', '--orchestrate', ...stream, 'Say hi.'], { cwd: project() })
    assert.equal(r.code, 0, r.err.slice(-300))
    // a project with its own (the terminal's /workers): its own win there, the global ones stay as they are
    const own = orchestra(project(), ['fake-c'])
    await fresh({ text: 'hi' })
    r = await heart(['-p', '--orchestrate', ...stream, 'Say hi.'], { cwd: own })
    assert.equal(r.code, 0, r.err.slice(-300))
    assert.deepEqual(config().picks?.workers, pick('fake-b'), 'not moved again: the global picks are there now')
    assert.ok(fs.existsSync(path.join(own, '.heartcode', 'models.json')), "the project's own stay")
  } finally {
    fs.writeFileSync(file, was)
  }
})

test('read-only commands in one reply run at the same time, each result back to its own call', async () => {
  await fresh({ tools: [{ tool: 'run_command', args: { command: 'ls' } }, { tool: 'run_command', args: { command: 'cat a.txt' } }, { tool: 'run_command', args: { command: 'cat b.txt' } }] }, { text: 'Done.' })
  const cwd = project({ 'a.txt': 'AAA\n', 'b.txt': 'BBB\n' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Show a.txt and b.txt.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /exit code 0\nAAA/.test(t)) && res.some((t) => /exit code 0\nBBB/.test(t)) && res.some((t) => /a\.txt[\s\S]*b\.txt/.test(t)), res.join('\n---\n').slice(0, 600))
})

test('files summary: headless emits files_changed with what the message did', async () => {
  const cwd = project({ 'old.js': 'x\n' })
  await fresh(todo(), write('t.js', 'const a = 1\n'), sh('rm old.js'), { text: 'Done.' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Create the file t.js containing exactly one line: const a = 1. Then run the command: rm old.js'], { cwd })
  const ev = events(r.out).find((e) => e.type === 'files_changed')
  assert.ok(ev, r.out.slice(-800))
  assert.ok(ev.files.some((f) => f.path === 't.js' && f.status === 'created' && f.added === 1), JSON.stringify(ev.files))
  assert.ok(ev.files.some((f) => f.path === 'old.js' && f.status === 'deleted'), JSON.stringify(ev.files))
})

test('batch: a model marked as taking one call per reply gets the batch tool, and it runs the lookups', async () => {
  const cwd = project({ 'data/one.txt': 'the first word is QX-4417\n', 'data/two.txt': 'the second word is ZL-9032\n' })
  const args = ['-p', '-m', FAKE, ...stream]
  await fresh({ text: 'OK' })
  const first = await heart([...args, 'Reply with just the word OK.'], { cwd }) // makes the model's profile
  const dir = path.join(process.env.HEART_HOME, 'models')
  const name = fs.readdirSync(dir).find((f) => f.includes('fake-main'))
  assert.ok(name, `no profile in ${dir}: ${fs.readdirSync(dir)}\n${first.err.slice(-300)}`)
  const file = path.join(dir, name)
  const p = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...p, quirks: { ...p.quirks, noParallel: Date.now() } })) // as if its provider had refused parallel calls
  await fresh({ tool: 'batch', args: { calls: [{ tool: 'read_file', args: { path: 'data/one.txt' } }, { tool: 'read_file', args: { path: 'data/two.txt' } }] } }, { text: 'QX-4417 ZL-9032' })
  const r = await heart([...args, 'Use the batch tool once, with a read_file call for each of the two files in the folder data, then reply with both words, nothing else.'], { cwd })
  const init = events(r.out).find((e) => e.subtype === 'init')
  assert.ok(init.tools.includes('batch'), init.tools.join(','))
  assert.ok(toolNames((await fake.requests())[0]).includes('batch'), 'the batch tool was sent')
  assert.ok(callsOf(r.out).some((c) => c.name === 'batch'), r.out.slice(-800))
  assert.ok(resultsOf(r.out).some((t) => /QX-4417/.test(t) && /ZL-9032/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 800))
  // and without the quirk the tool isn't there
  fs.writeFileSync(file, JSON.stringify(p))
  await fresh({ text: 'OK' })
  const plain = await heart([...args, 'Reply with just the word OK.'], { cwd })
  assert.ok(!events(plain.out).find((e) => e.subtype === 'init').tools.includes('batch'))
  assert.ok(!toolNames((await fake.requests())[0]).includes('batch'))
})

test('permission switches (headless): --allow shell lets a command run at the "ask" level; without it, declined; plan mode blocks edits whatever --allow says', async () => {
  const base = ['-p', '-m', FAKE, ...stream]
  const ask = 'Run the shell command: echo hello > made.txt   Then reply with what the tool said.'
  const a = project()
  await fresh(sh('echo hello > made.txt'), { text: 'declined' })
  await heart([...base, '--permission-mode', 'default', ask], { cwd: a })
  assert.ok(!fs.existsSync(path.join(a, 'made.txt')), 'asked and declined: nobody to ask')
  await fresh(sh('echo hello > made.txt'), { text: 'declined' })
  assert.ok(resultsOf((await heart([...base, '--permission-mode', 'default', ask], { cwd: project() })).out).some((t) => /Not allowed/.test(t)))
  const b = project()
  await fresh(sh('echo hello > made.txt'), { text: 'ran' })
  await heart([...base, '--permission-mode', 'default', '--allow', 'shell', ask], { cwd: b })
  assert.ok(fs.existsSync(path.join(b, 'made.txt')), '--allow shell: it ran')
  const c = project()
  await fresh(todo(), write('plan.txt', 'x'), { text: 'blocked' })
  const r = await heart([...base, '--permission-mode', 'plan', '--allow', 'edit,shell', 'Create the file plan.txt containing: x'], { cwd: c })
  assert.ok(!fs.existsSync(path.join(c, 'plan.txt')), r.out.slice(-500))
  assert.ok(!toolNames((await fake.requests())[0]).includes('write_file'), 'plan mode: the edit tools are not even sent')
  const bad = await heart([...base, '--allow', 'nope', 'hi'])
  assert.notEqual(bad.code, 0)
  assert.match(bad.err, /no permission switch "nope"/)
})

test('headless stream-json: set_permission_switches is answered, a bad switch is an error', async () => {
  await fresh({ text: 'ONE' })
  const input = [
    { type: 'control_request', request_id: 'p1', request: { subtype: 'set_permission_switches', allow: 'edit,web', ask: 'shell' } },
    { type: 'control_request', request_id: 'p2', request: { subtype: 'set_permission_switches', ask: 'nothing' } },
    { type: 'user', message: { role: 'user', content: 'Reply with just the word ONE.' } },
  ].map((x) => JSON.stringify(x)).join('\n')
  const r = await heart(['-p', '-m', FAKE, '--input-format', 'stream-json', '--output-format', 'stream-json', '--max-retries', '1'], { input })
  const ev = events(r.out)
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'p1' && e.response.subtype === 'success'))
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'p2' && e.response.subtype === 'error' && /no permission switch/.test(e.response.error)))
})

test('docs: code that uses a package new to the project gets its installed version looked up and saved, without waiting', async () => {
  const cwd = project({
    'package.json': JSON.stringify({ dependencies: { 'tiny-greeter': '^3.1.0' } }),
    'node_modules/tiny-greeter/package.json': JSON.stringify({ name: 'tiny-greeter', version: '3.1.4', main: 'index.js' }),
    'node_modules/tiny-greeter/index.js': 'module.exports = { greet: (n) => `Hi ${n}` }\n',
    'node_modules/tiny-greeter/README.md': '# tiny-greeter\ngreet(name) returns a greeting.\n',
  })
  await fresh(todo(), write('app.js', "const g = require('tiny-greeter')\nconsole.log(g.greet('Ann'))\n"), sh('node app.js'), { text: 'Hi Ann' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...json, 'Create app.js that requires the package tiny-greeter and prints greet("Ann"). Then run it with node.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.ok(fs.existsSync(path.join(cwd, 'app.js')), 'the model wrote the file')
  const dir = path.join(cwd, '.heartcode', 'research')
  const saved = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.includes('tiny-greeter')) : null
  assert.ok(saved, 'the docs of tiny-greeter were saved in research')
  assert.match(fs.readFileSync(path.join(dir, saved), 'utf8'), /tiny-greeter@3\.1\.4/)
})

// ---- orchestrating: the orchestrator (fake-main) gives out jobs, the workers (fake-c, fake-b) do them ----
test('orchestrator: its first worker is down, the next takes over; research first; the orchestrator itself never edits', async () => {
  await fresh()
  await fake.down('fake-c', 500)
  await fake.script('fake-main', [job('look around', 'research', 'find out what is in the folder'), job('make sum.js', 'code', 'Create sum.js printing 2+3 with console.log and run it'), { text: 'It printed 5.' }])
  await fake.script('fake-b', [{ text: 'The folder is empty.' }, write('sum.js', 'console.log(2 + 3)\n'), sh('node sum.js'), { text: '5' }])
  const cwd = orchestra(project())
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file sum.js that prints the sum of 2 and 3 with console.log, then run it and tell me the output.'], { cwd })
  const ev = events(r.out)
  assert.equal(ev.find((e) => e.type === 'result')?.is_error, false, r.err.slice(-400))
  assert.match(fs.readFileSync(path.join(cwd, 'sum.js'), 'utf8'), /console\.log/)
  // the orchestrator's tools: no write, no run
  assert.ok(!toolNames((await fake.requests('fake-main'))[0]).some((n) => ['write_file', 'edit_file', 'run_command'].includes(n)), 'the orchestrator is not given the tools that change things')
  assert.ok(ev.some((e) => e.type === 'system' && e.subtype === 'job_switch' && /fake-c/.test(e.from) && /fake-b/.test(e.to)), 'the job moved from the down model to the next')
  assert.equal((await fake.requests('fake-c')).length >= 1, true)
  const kinds = callsOf(r.out).filter((c) => c.name === 'agent').map((c) => c.input.kind)
  assert.deepEqual(kinds, ['research', 'code'], 'research came before code')
  assert.match(answerOf(r.out), /5/)
})

test('orchestrator: research is the orchestrator\'s call: a coding job with no research before it runs', async () => {
  await fresh(job('make a.js', 'code', 'Create a.js'), { text: 'done' })
  await fake.script('fake-b', [write('a.js', 'x\n'), { text: 'made' }])
  const cwd = orchestra(project(), ['fake-b'])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create a.js'], { cwd })
  assert.ok(fs.existsSync(path.join(cwd, 'a.js')), resultsOf(r.out).join('\n---\n').slice(0, 800))
  assert.ok(!resultsOf(r.out).some((t) => /research first/i.test(t)), 'never refused for it')
})

test('orchestrator: one job with items: a worker per item, all at the same time, the answers together', async () => {
  await fresh({ tool: 'agent', args: { description: 'describe', prompt: 'Say what this folder is, in one line.', kind: 'research', size: 'Quick', items: ['alpha', 'beta', 'gamma'] } }, { text: 'All three described.' })
  // each worker waits half a second: one after another that's 1.5 s or more, at once about 0.5 s
  await fake.script('fake-b', ['alpha', 'beta', 'gamma'].map((x) => ({ match: `Your item: ${x}`, delay: 500, text: `${x} is a test folder` })))
  const t0 = Date.now()
  const r = await heart(['-p', '--orchestrate', ...stream, 'What is each of the folders alpha, beta and gamma?'], { cwd: orchestra(project(), ['fake-b']) })
  assert.equal(r.code, 0, r.err.slice(-300))
  const out = resultsOf(r.out).find((t) => /## alpha/.test(t)) ?? ''
  assert.match(out, /## alpha[\s\S]*alpha is a test folder[\s\S]*## beta[\s\S]*beta is a test folder[\s\S]*## gamma[\s\S]*gamma is a test folder/, resultsOf(r.out).join('\n---\n').slice(0, 800))
  const jobs = events(r.out).filter((e) => e.subtype === 'job_start')
  assert.equal(jobs.length, 3, 'a job each')
  const starts = jobs.map((e) => e.task.match(/Your item: (\w+)/)?.[1])
  assert.deepEqual([...starts].sort(), ['alpha', 'beta', 'gamma'])
  const ends = events(r.out).filter((e) => e.subtype === 'job_end')
  assert.ok(ends.every((e) => e.secs < 2), 'each about half a second')
  assert.ok(Date.now() - t0 < 15_000)
})

test('orchestrator: a worker gets the check commands, HeartCode runs the checks after its job, and the job\'s result has its commands and changes', async () => {
  const cwd = orchestra(project({ 'package.json': JSON.stringify({ scripts: { test: 'node test.js' } }), 'add.js': 'exports.add = (a, b) => a - b\n', 'test.js': "require('fs').appendFileSync('runs.log', 'run\\n')\nif (require('./add').add(2, 3) !== 5) process.exit(1)\n" }), ['fake-b'])
  await fresh(job('fix add', 'bugfix', 'add() in add.js subtracts: make it add.', 'Quick'), { text: 'Fixed.' })
  await fake.script('fake-b', [write('add.js', 'exports.add = (a, b) => a + b\n'), sh('node -e "console.log(1)"'), { text: 'add now adds.' }])
  const r = await heart(['-p', '--orchestrate', '--workflow', ...stream, 'add() in add.js subtracts. Fix it.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  const res = resultsOf(r.out).find((t) => /^Job #1/.test(t)) ?? ''
  assert.match(res, /Commands it ran:\n- node -e/, res.slice(0, 600))
  assert.match(res, /Its changes:[\s\S]*a \+ b/)
  const worker = (await fake.requests('fake-b'))[0]
  assert.match(JSON.stringify(worker.body.messages[0].content), /check commands: `npm test`/, "the worker's system prompt has them")
  assert.ok(fs.existsSync(path.join(cwd, 'runs.log')), 'HeartCode ran the checks')
})

test('orchestrator, one model: its job failed, so it runs twice at once (each in a copy) and the better is kept, judged; small changes it makes itself', async () => {
  const cwd = orchestra(project(), ['fake-main'])
  await fresh(job('make w.txt', 'code', 'Create w.txt saying hello.', 'Quick'), { match: 'Create w.txt', text: '### Result\n❌ failed: tried: nothing worked' }, { match: 'Create w.txt', ...write('w.txt', 'hello A\n') }, { match: 'Create w.txt', ...write('w.txt', 'hello B\n') }, { match: 'Create w.txt', text: 'made it' }, { match: 'Create w.txt', text: 'made it too' }, { match: 'Pick the one', text: 'B: it is complete' }, { text: 'Done.' })
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create w.txt saying hello.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.ok((await fake.requests()).some((q) => /Pick the one that does the part better/.test(q.last)), 'the two were compared')
  assert.match(fs.readFileSync(path.join(cwd, 'w.txt'), 'utf8'), /hello [AB]/)
  // the only model, orchestrating: a small change itself, no job
  await fresh(todo('note'), write('note.txt', 'hi\n'), todo('note', 'completed'), { text: 'Done.' })
  const r2 = await heart(['-p', '--orchestrate', ...stream, 'Create note.txt saying hi.'], { cwd: orchestra(project(), ['fake-main']) })
  assert.equal(r2.code, 0, r2.err.slice(-300))
  assert.ok(!events(r2.out).some((e) => e.subtype === 'job_start'), 'no job for it')
})

test('orchestrator: every worker down: the job stops with what each ran into, and the run still ends', async () => {
  await fresh(job('make a.js', 'research', 'look'), { text: 'The workers are all down.' })
  await fake.down('fake-c', 500)
  await fake.down('fake-b', 503)
  const t0 = Date.now()
  const r = await heart(['-p', '--orchestrate', ...stream, 'Look around'], { cwd: orchestra(project()) })
  assert.ok(Date.now() - t0 < 40_000, `${Date.now() - t0} ms`)
  assert.ok(resultsOf(r.out).some((t) => /fake-c|fake-b/.test(t) && /500|503|stopped|down|left out/i.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 800))
  assert.equal(events(r.out).find((e) => e.type === 'result')?.is_error, false)
})

test('no excuses: the only worker has a failed test (an hour old news): its job runs on it, and the mark is cleared', async () => {
  const marks = path.join(process.env.HEART_HOME, 'model-tests.json')
  fs.writeFileSync(marks, JSON.stringify({ 'fake/fake-b': { ok: false, at: Date.now() - 100_000_000, error: 'timeout' } })) // older than the old 12 hours
  try {
    await fresh(shellJob('make q.txt'), { text: 'done' })
    await fake.script('fake-b', [write('q.txt', 'ok\n'), { text: 'done' }])
    const cwd = orchestra(project(), ['fake-b'])
    const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file q.txt containing the word ok, using one shell job.'], { cwd })
    assert.equal((await fake.requests('fake-b')).length >= 1, true, 'the worker with the failed test was asked')
    assert.ok(fs.existsSync(path.join(cwd, 'q.txt')), r.err.slice(-300))
    assert.ok(!JSON.parse(fs.readFileSync(marks, 'utf8'))['fake/fake-b'], 'its real success cleared the failed test')
  } finally {
    fs.rmSync(marks, { force: true })
  }
})

test('no excuses: the only worker answers 500 every time: the orchestrator does the job itself, and the task finishes', async () => {
  await fresh(shellJob('make z.txt'), write('z.txt', 'ok\n'), { text: 'done by me' })
  await fake.down('fake-b', 500)
  const cwd = orchestra(project(), ['fake-b'])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file z.txt containing the word ok, using one shell job.'], { cwd })
  const ev = events(r.out)
  assert.equal(ev.find((e) => e.type === 'result')?.is_error, false, r.err.slice(-400))
  assert.ok(fs.existsSync(path.join(cwd, 'z.txt')), 'the file was made')
  assert.ok(ev.some((e) => e.subtype === 'job_end' && e.ok), 'the job ended well')
  assert.ok(ev.some((e) => e.subtype === 'job_switch' && /fake-main/.test(String(e.to)) && /orchestrator/.test(e.chose)), 'the card says the orchestrator did it')
})

test('no excuses: council, chores and helpers still use models whose test failed', async () => {
  const marks = path.join(process.env.HEART_HOME, 'model-tests.json')
  fs.writeFileSync(marks, JSON.stringify({ 'fake/fake-b': { ok: false, at: Date.now() }, 'fake/fake-c': { ok: false, at: Date.now() } }))
  try {
    const { councilModels } = await import('../src/council.js')
    const { choreModels } = await import('../src/agent.js')
    const team = [{ provider: 'fake', model: 'fake-b', tools: true }, { provider: 'fake', model: 'fake-c', tools: true }]
    const s = { client: { provider: 'fake', model: 'fake-main' }, team: () => team }
    assert.deepEqual(councilModels(s).map((t) => t.model), ['fake-b', 'fake-c', 'fake-main'], 'the council keeps them')
    assert.deepEqual(choreModels(s).map((t) => t.model), ['fake-b', 'fake-c', 'fake-main'], 'the chores keep them')
  } finally {
    fs.rmSync(marks, { force: true })
  }
})

test('jobs: the events carry the model and why, the steps, and the end with its numbers', async () => {
  await fresh(shellJob('make e.txt'), { text: 'made it' })
  await fake.script('fake-b', [write('e.txt', 'ok\n'), { text: 'done' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file e.txt containing the word ok, using one shell job.'], { cwd: orchestra(project(), ['fake-b']) })
  const ev = events(r.out).filter((e) => e.type === 'system' && /^job_/.test(e.subtype ?? ''))
  const start = ev.find((e) => e.subtype === 'job_start')
  assert.ok(start?.model && start?.why, 'job_start with its model and why')
  assert.ok(ev.some((e) => e.subtype === 'job_step'), 'job_step')
  const done = ev.find((e) => e.subtype === 'job_end')
  assert.ok(done && typeof done.secs === 'number' && typeof done.steps === 'number', 'job_end with its numbers')
})

test('one orchestrator picked: each job runs on the model its card names, not on the orchestrator', async () => {
  await fresh(shellJob('make w.txt'), { text: 'done' })
  await fake.script('fake-b', [write('w.txt', 'ok\n'), { text: 'done' }])
  const cwd = project()
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ orchestrators: [{ provider: 'fake', model: 'fake-main' }], workers: [{ provider: 'fake', model: 'fake-b' }] }))
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file w.txt containing the word ok, using one shell job.'], { cwd })
  const ev = events(r.out).filter((e) => e.type === 'system' && /^job_/.test(e.subtype ?? ''))
  const named = new Set(ev.filter((e) => e.subtype === 'job_start' || e.subtype === 'job_switch').flatMap((e) => [].concat(e.model ?? e.to ?? [])).map((x) => String(x).split('/').slice(1).join('/') || String(x)))
  const ran = new Set(ev.filter((e) => e.subtype === 'job_step').map((e) => String(e.model).split('/').slice(1).join('/'))) // provider/model
  assert.ok(ran.size, 'its steps came')
  for (const x of ran) assert.ok(named.has(x), `a step by ${x}, which no card named (${[...named].join(', ')})`)
  assert.equal((await fake.requests('fake-b')).some((q) => toolNames(q).includes('write_file')), true, 'the worker had the edit tools')
})

test('interactive: orchestrating by default, a job shown in the status bar and as a card, the file made; Alt+O lists the jobs', { skip: pty }, async () => {
  await fresh(shellJob('make note.txt'), { text: 'Made note.txt.' })
  await fake.script('fake-b', [{ delay: 700, ...write('note.txt', 'done\n') }, { text: 'done' }])
  const cwd = orchestra(project(), ['fake-b'])
  const t = await started([], { cwd })
  assert.match(t.all(), /orchestrator/)
  t.mark()
  t.send('Create the file note.txt containing the word done, using one shell job (it needs no research).' + KEY.enter)
  const end = Date.now() + 25_000
  let sawJob = false
  let live = false
  while (Date.now() < end && !/✓ Job #\d+ done by|✗ Job #\d+ stopped/.test(t.since())) {
    if (/\d+ jobs?\b/.test(t.since())) sawJob = true
    if (/Jobs at work/.test(t.since())) live = true
    if (/at the same time\?|Two at once/.test(t.since().slice(-400))) t.send(KEY.enter)
    await sleep(100)
  }
  const screen = t.since()
  assert.ok(fs.existsSync(path.join(cwd, 'note.txt')), 'note.txt made')
  assert.ok(sawJob, 'the status bar showed the job')
  assert.match(screen, /▸ Job #\d+/, 'the card opens')
  assert.ok(t.raw.includes('\x1b[38;2;224;175;104m'), 'what runs is amber (#e0af68), not the brand pink')
  assert.ok(!/\x1b\[38;2;255;95;109m\x1b\[1m[^\x1b]*›/.test(t.raw), 'a running step is not drawn in the failed red')
  assert.match(screen, /why: (best|next best)/, 'why that model')
  assert.ok(live, 'the live lines above the input while it ran')
  assert.match(screen, /✓ Job #\d+ done by \S+.*?\d+:\d\d · \d+ steps?/s, 'the end line with time and steps')
  await t.settle({ quiet: 1500, max: 20_000 })
  const dialog = await t.type(KEY.alt('o'), { quiet: 800 })
  assert.match(dialog, /Jobs of this (message|conversation)/, 'Alt+O opens the jobs')
  assert.match(dialog, /why: /)
  await t.type(KEY.esc, { quiet: 500 })
  await t.close()
})

test('an orchestrator job whose worker fails: shown in the card as the switch, and the next model finishes', { skip: pty }, async () => {
  await fresh(shellJob('make s.txt'), { text: 'Made s.txt.' })
  await fake.down('fake-c', 500)
  await fake.script('fake-b', [write('s.txt', 'x\n'), { text: 'done' }])
  const cwd = orchestra(project())
  const t = await started([], { cwd })
  t.mark()
  t.send('Create the file s.txt using one shell job.' + KEY.enter)
  const end = Date.now() + 40_000
  while (Date.now() < end && !/✓ Job #\d+ done by|✗ Job #\d+ stopped/.test(t.since())) {
    if (/at the same time\?|Two at once/.test(t.since().slice(-400))) t.send(KEY.enter)
    await sleep(100)
  }
  assert.ok(fs.existsSync(path.join(cwd, 's.txt')), t.since().slice(-800))
  assert.match(t.since(), /fake-c/, 'the model that failed is named')
  assert.ok(!t.all().includes('hit an error of its own'))
  await t.close()
})

// ---- screens and pastes ----
test('files summary: on screen under the answer (and nothing for an answer that changed nothing)', { skip: pty }, async () => {
  const cwd = manual(project({ 'old.js': 'x\n' }))
  await fresh(todo(), write('t.js', 'const a = 1\n'), sh('rm old.js'), todo('x', 'completed'), { text: 'Done.' })
  const t = await started([], { cwd })
  t.mark()
  t.send('Create the file t.js containing exactly one line: const a = 1. Then run the command: rm old.js' + KEY.enter)
  await t.waitFor(/created\s+t\.js \+1/, 20_000)
  await t.settle({ quiet: 1500, max: 10_000 })
  await fresh({ text: 'OK' })
  t.mark()
  t.send('Reply with just the word OK. Do not use any tools.' + KEY.enter)
  await t.settle({ quiet: 2500, max: 20_000 })
  assert.ok(!/created\s|changed\s|deleted\s/.test(t.since()), t.since().slice(-600))
  await t.close()
})

test('/rewind puts back what shell commands did (rm, sed -i), and removes what they made', { skip: pty }, async () => {
  const cwd = manual(project({ 'old.txt': 'keep me\n', 'note.txt': 'colour: red\n' }))
  await fresh(sh('rm old.txt'), sh('sed -i.bak s/red/blue/ note.txt'), { text: 'done' })
  const t = await started([], { cwd })
  t.send('Run these two shell commands, one at a time, with the run_command tool, and nothing else: first `rm old.txt`, then `sed -i.bak s/red/blue/ note.txt`. Then reply done.' + KEY.enter)
  const end = Date.now() + 20_000
  while (Date.now() < end && !(fs.existsSync(path.join(cwd, 'note.txt.bak')) && !fs.existsSync(path.join(cwd, 'old.txt')))) await sleep(100)
  assert.ok(!fs.existsSync(path.join(cwd, 'old.txt')) && /blue/.test(fs.readFileSync(path.join(cwd, 'note.txt'), 'utf8')), 'the commands ran')
  await t.settle({ quiet: 2000, max: 20_000 })
  t.mark()
  t.send('/rewind' + KEY.enter)
  await t.waitFor('Go back to before which message?', 20_000)
  assert.match(t.since(), /it: 1 changed, 1 created, 1 deleted/)
  t.send(KEY.enter)
  await t.waitFor('Restore what?', 20_000)
  assert.match(t.since(), /every file as it was then/) // from the snapshot
  t.send(KEY.down + KEY.down + KEY.enter) // Restore code
  const back = Date.now() + 15_000
  while (Date.now() < back && !fs.existsSync(path.join(cwd, 'old.txt'))) await sleep(100)
  assert.equal(fs.readFileSync(path.join(cwd, 'old.txt'), 'utf8'), 'keep me\n')
  assert.equal(fs.readFileSync(path.join(cwd, 'note.txt'), 'utf8'), 'colour: red\n')
  assert.ok(!fs.existsSync(path.join(cwd, 'note.txt.bak')), 'the file the command made is gone')
  await t.close()
})

test('/context: the system prompt by section, each tool, the conversation, with bars', { skip: pty }, async () => {
  const cwd = manual(project({ 'package.json': JSON.stringify({ scripts: { test: 'node t.js' } }) }))
  await fresh({ text: 'OK' })
  const t = await started([], { cwd })
  t.send('Reply with just the word OK. Do not use any tools.' + KEY.enter)
  await t.settle({ quiet: 2500, max: 20_000 })
  t.mark()
  t.send('/context' + KEY.enter)
  await t.waitFor(/Tools \(\d+\)[\s\S]*todo/, 20_000)
  const screen = t.since()
  for (const want of ['System prompt', 'system rules', 'check commands', /Tools \(\d+\)/, 'todo', 'memory', '▏']) assert.match(screen, typeof want === 'string' ? new RegExp(want) : want, `missing ${want}`)
  await t.close()
})

test('a big paste reaches the model whole: its text is in the request, and no file was made', { skip: pty }, async () => {
  const cwd = manual(project())
  await fresh({ text: 'MANGO-7731' })
  const t = await started(['-m', FAKE], { cwd })
  const lines = Array.from({ length: 300 }, (_, i) => (i === 211 ? 'line 212: the password is MANGO-7731' : `line ${i + 1}: nothing here`))
  await t.type(KEY.paste(lines.join('\n')), { quiet: 800 })
  t.mark()
  t.send(' What is the password in the text I pasted? Reply with just the password, without using any tools.' + KEY.enter)
  await t.waitFor(/MANGO-7731/, 20_000)
  const [first] = await fake.requests()
  const text = JSON.stringify(first.body.messages)
  for (const want of ['line 1: nothing here', 'line 212: the password is MANGO-7731', 'line 300: nothing here', 'What is the password']) assert.ok(text.includes(want), `the request lacks: ${want}`)
  assert.ok(!fs.existsSync(path.join(process.env.HEART_HOME, 'outputs', 'pastes')), 'no paste file')
  await t.close()
})

test('a brief before building something new: the model shows it, the user approves with Enter, and it goes on to build', { skip: pty }, async () => {
  const cwd = manual(project())
  await fresh({ tool: 'brief', args: { brief: 'A tiny todo list web app: one index.html with an input, a list and a Clear button.' } }, todo(), write('index.html', '<h1>todo</h1>\n'), { text: 'Built index.html.' })
  const t = await started([], { cwd })
  t.mark()
  t.send('Build me a tiny todo list web app in this folder: one index.html. Show me the brief first.' + KEY.enter)
  await t.waitFor(/Build from this brief/, 20_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-900)}`))
  assert.match(t.since(), /tiny todo list web app/, 'the brief is shown')
  t.mark()
  t.send(KEY.enter) // "Build it"
  const end = Date.now() + 20_000
  while (Date.now() < end && !fs.existsSync(path.join(cwd, 'index.html'))) await sleep(100)
  assert.ok(fs.existsSync(path.join(cwd, 'index.html')), 'it went on to build')
  assert.ok((await sent('fake-main')).some((x) => /approved the brief/i.test(x)), 'the model was told the brief is approved')
  await sleep(500)
  assert.ok(!t.since().includes('hit an error of its own'), t.since().slice(-400))
  await t.close()
})

// ---- helpers, abilities and the model's own tools ----
test('handoff: a model that can not think hard gives the step to one of your models that can, and the result comes back', async () => {
  await profile('fake-main', { thinking: false, tools: true })
  await profile('fake-b', { thinking: true, tools: true })
  await fresh()
  await fake.script('fake-main', [{ tool: 'handoff', args: { ability: 'reasoning', prompt: 'work out 17 times 23' } }, { text: 'The number it gave: 391.' }])
  await fake.script('fake-b', [{ text: '17 times 23 is 391.' }])
  const cwd = manual(project(), 'fake-main', 'fake-b')
  const r = await heart(['-p', ...stream, 'Use the handoff tool (ability reasoning) to have another model work out 17 times 23, then tell me the number it gave.'], { cwd })
  assert.ok(toolNames((await fake.requests('fake-main'))[0]).includes('handoff'), 'the handoff tool was offered')
  assert.ok(callsOf(r.out).some((c) => c.name === 'handoff' && c.input?.ability === 'reasoning'), `the model called handoff: ${callsOf(r.out).map((c) => c.name).join(', ')}`)
  assert.ok(resultsOf(r.out).some((x) => /Done by .*which can think hard/.test(x)), 'its result says who did it')
  assert.match(answerOf(r.out), /391/)
  assert.match((await fake.requests('fake-b'))[0].last, /17 times 23/, 'the helper was asked the step')
})

test('council: a model unsure of something that matters calls the council tool, the models answer, and the answers come back compared', async () => {
  await fresh()
  await fake.script('fake-main', [{ tool: 'council', args: { question: 'what is 17 times 3?' } }, { text: 'The council said 51.' }])
  for (const m of ['fake-b', 'fake-c', 'nemotron-big', 'nemotron-lite']) await fake.script(m, [{ text: 'It is 51.' }])
  const r = await heart(['-p', ...stream, 'I am not sure of the answer to this and it matters, so ask the council (the council tool) first: what is 17 times 3?'], { cwd: manual(project(), 'fake-main', 'fake-b', 'fake-c', 'nemotron-big', 'nemotron-lite') })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.ok(callsOf(r.out).some((c) => c.name === 'council'), `it called the council: ${callsOf(r.out).map((c) => c.name)}`)
  const asked = new Set((await fake.requests()).filter((q) => q.model !== 'fake-main').map((q) => q.model))
  assert.ok(asked.size >= 2, `at least two other models were asked: ${[...asked]}`)
  assert.ok(resultsOf(r.out).some((x) => /51/.test(x)), resultsOf(r.out).join('\n---\n').slice(0, 600))
})

test('/council: the best models answer at once and the answers are compared', { skip: pty }, async () => {
  await fresh({ text: '51' })
  const t = await started([], { cwd: project() })
  t.mark()
  t.send('/council What is 17 times 3? Answer with just the number.' + KEY.enter)
  await t.waitFor(/┃ council[\s\S]*51/, 20_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-700)}`))
  assert.match(t.since(), /answered/, 'the step shows who answered')
  assert.ok(!t.since().includes('hit an error of its own'))
  assert.ok(new Set((await fake.requests()).map((q) => q.model)).size >= 2, 'more than one model was asked')
  await t.close()
})

test('reviewer: a change over 20 lines is reviewed by another model of the list, started early; a small one is not', async () => {
  const run = async (task, replies) => {
    await fresh()
    await fake.script('fake-main', replies)
    const logs = path.join(SANDBOX, `review-logs-${Math.random().toString(36).slice(2, 6)}`)
    const r = await heart(['-p', '--workflow', ...stream, task], { cwd: manual(project(), 'fake-main', 'fake-b'), env: { HEART_LOGS: logs } })
    assert.equal(r.code, 0, r.err.slice(-300))
    const other = await fake.requests('fake-b')
    return { log: logText(logs, 'agent.log'), reviewers: other.length, sentToOther: other.map(sentText).join('\n') }
  }
  const lines = Array.from({ length: 40 }, (_, i) => i + 1).join('\n') + '\n'
  const big = await run('Write a file numbers.txt with the numbers 1 to 40, one per line. Use write_file.', [todo(), write('numbers.txt', lines), todo('x', 'completed'), { text: 'Done.' }])
  assert.match(big.log, /\[review\]/, `another model reviewed:\n${big.log.slice(-600)}`)
  assert.ok(big.reviewers >= 1, 'the other model was sent the review')
  assert.match(big.sentToOther, /numbers\.txt/, 'the review was of the change')
  const small = await run('Write a file hello.txt containing hello. Use write_file.', [todo(), write('hello.txt', 'hello\n'), todo('x', 'completed'), { text: 'Done.' }])
  assert.doesNotMatch(small.log, /\[review\]/) // 1 line: no review by another model
})

test('after building a feature: one end-to-end smoke test is asked for (once)', async () => {
  const logs = path.join(SANDBOX, 'smoke-logs')
  fs.rmSync(logs, { recursive: true, force: true })
  await fresh(todo('greet'), write('greet.js', 'exports.greet = (n) => `Hello, ${n}!`\n'), write('cli.js', "console.log(require('./greet').greet(process.argv[2]))\n"), todo('greet', 'completed'), { text: 'Done.' }, sh('node cli.js Ann'), { text: 'It prints Hello, Ann!' }, { text: 'Tried it end to end: it works.' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, '--output-format', 'json', '--max-retries', '1', 'Make a command line tool: greet.js exports a function greet(name) that returns "Hello, <name>!", and cli.js prints greet(process.argv[2]). Use write_file for both, then say done.'], { env: { HEART_LOGS: logs } })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(logText(logs, 'agent.log'), /built a feature \(.*\) and no smoke test; asking once/)
  assert.equal((await sent('fake-main')).filter((x) => /end-to-end|smoke/i.test(x.slice(-1500))).length > 0, true, 'the model was asked to try it')
})

test('a UI change in a project with a dev server starts the dev server for the look (when Chrome is here)', async () => {
  const { findChrome } = await import('../src/check.js')
  if (!findChrome()) return // no Chrome here
  const logs = path.join(SANDBOX, 'look-logs')
  fs.rmSync(logs, { recursive: true, force: true })
  const cwd = project({ 'package.json': JSON.stringify({ scripts: { dev: 'node server.js' } }), 'server.js': "require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(require('fs').readFileSync('index.html')) }).listen(0, '127.0.0.1', function () { console.log('Local: http://localhost:' + this.address().port + '/') })\n", 'index.html': '<h1>Old title</h1>\n' })
  await fresh(todo(), write('index.html', '<h1>Fresh title</h1>\n'), { text: 'Done.' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, '--output-format', 'json', '--max-retries', '1', 'In index.html change the heading text to "Fresh title". Use write_file or edit_file.'], { cwd, env: { HEART_LOGS: logs } })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(logText(logs, 'agent.log'), /\[ui\] dev server started for the look: npm run dev/)
})

// A small model (not in the rankings: level Unrated) gets the core tools and more_tools, not the others
test('headless: a small model is sent the core tools and more_tools only', async () => {
  const cwd = project({ 'a.txt': 'hello small model\n' })
  await fresh({ text: 'It says: hello small model' })
  await heart(['-p', '--workflow', '-m', 'fake/ling-flash', ...json, 'Read a.txt and say what it says.'], { cwd })
  const names = toolNames((await fake.requests('ling-flash'))[0])
  assert.ok(names.includes('more_tools') && names.includes('edit_file'), names.join())
  assert.ok(!names.includes('browser') && !names.includes('web_fetch'), names.join())
  const big = toolNames((await fake.requests('ling-flash'))[0]).length
  await fresh({ text: 'ok' })
  await heart(['-p', '--workflow', '-m', FAKE, ...json, 'Read a.txt and say what it says.'], { cwd })
  assert.ok(toolNames((await fake.requests('fake-main'))[0]).length > big, 'a strong model gets all the tools')
})

test('the rules sent: Python packages by uv, not a bare pip (what the model is told)', async () => {
  await fresh({ text: 'uv add requests' })
  await heart(['-p', '--workflow', '-m', FAKE, ...json, 'What command installs the Python package requests in this project? Reply with just the command.'], { cwd: project({ 'app.py': 'import sys\n' }) })
  const system = systemOf((await fake.requests())[0])
  assert.match(system, /Python packages with uv \(never a bare pip\)/)
})

// ---- learning in the background: chores go to another (cheap) model, not the one doing the work ----
test('a correction in the user\'s message is saved as a project memory (by a chore model, not the working one), and said', async () => {
  const cwd = manual(project(), 'fake-main', 'fake-b', 'fake-c')
  await fresh({ text: '7' })
  const first = await heart(['-p', '--workflow', ...json, 'Reply with the number 7 written as digits.'], { cwd })
  assert.equal(first.code, 0, first.err.slice(-300))
  await fake.script([{ in: 'is the new message a correction', text: "Never write numbers as digits in this project: always spell numbers out in words.\nScope: project" }, { text: 'seven' }])
  const r = await heart(['-p', '--workflow', ...stream, '--resume', '1', "No, don't write numbers as digits in this project, always spell numbers out in words. Reply OK."], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  const dir = path.join(cwd, '.heartcode', 'memory')
  const notes = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')) : []
  assert.ok(notes.some((n) => /correction/.test(n) && /digit|spell|word/i.test(n)), `memory: ${notes.join('\n---\n').slice(0, 600)}`)
  const chore = (await fake.requests()).find((q) => /correction of how the work was done/.test(q.last))
  assert.ok(chore && chore.model !== 'fake-main', `the chore went to another model: ${chore?.model}`)
})

test('conventions: a session in a project learns .heartcode/conventions.md in the background', { skip: pty }, async () => {
  const mods = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`src/mod${i}.js`, `// Money helpers\nexport function formatPrice${i}(cents) {\n  if (typeof cents !== 'number') throw new TypeError('cents must be a number')\n  return \`$\${(cents / 100).toFixed(2)}\`\n}\n`]))
  const cwd = project({ 'package.json': '{"name":"shop","type":"module","scripts":{"test":"node --test"}}', 'test/price.test.js': 'import test from "node:test"\nimport assert from "node:assert"\ntest("price", () => assert.ok(true))\n', ...mods })
  await fresh()
  await fake.script([{ in: 'conventions', match: '', text: '# Conventions\n\n- Money helpers are named formatPriceN and throw a TypeError for a non-number.\n- Tests use node:test.\n- ES modules, 2-space indent, no semicolons.\n- Files live in src/, tests in test/.\n' }])
  const t = await started([], { cwd })
  t.send('Reply with just the word OK.' + KEY.enter) // the session starts with the first message
  const file = path.join(cwd, '.heartcode', 'conventions.md')
  for (let i = 0; i < 150 && !fs.existsSync(file); i++) await sleep(100)
  assert.ok(fs.existsSync(file), `the conventions file was written in the background: ${t.all().replace(/\s+/g, ' ').slice(-1500)}`)
  const text = fs.readFileSync(file, 'utf8')
  assert.match(text, /^<!-- heartcode:conventions files=8 hash=/)
  assert.ok(text.length > 120, text)
  await t.close()
})

test('compacting the conversation is a chore: a cheap model of the list writes the summary, not the one doing the work', { skip: pty }, async () => {
  const cwd = manual(project(), 'fake-main', 'fake-b', 'fake-c')
  await fresh({ text: 'PINEAPPLE' })
  const t = await started([], { cwd })
  t.mark()
  t.send('Reply with just the word PINEAPPLE.' + KEY.enter)
  await t.waitFor(/pineapple/i, 20_000)
  await sleep(500)
  await fake.script([{ in: 'You summarize conversations', text: 'The user asked for the word PINEAPPLE and got it.' }])
  t.mark()
  t.send('/compact' + KEY.enter)
  let sums = []
  for (let i = 0; i < 100 && !sums.length; i++) (await sleep(100), (sums = (await fake.requests()).filter((q) => /You summarize conversations/.test(JSON.stringify(q.body.messages[0])))))
  assert.ok(sums.length, `a summary was asked for ${t.since().slice(-500)}`)
  assert.notEqual(sums[0].model, 'fake-main', 'a model other than the working one wrote the summary')
  await t.close()
})

test('headless: the files a request names are read ahead beside the request (logged), and the answer is right', async () => {
  const cwd = project({ 'src/checkout.js': 'export const payNow = () => 1\n', 'src/cart.js': 'export const addItem = () => 2\n' })
  await fresh({ text: 'payNow' })
  const r = await heart(['-p', '-m', FAKE, ...json, '--logs', 'all', 'What does src/checkout.js export? Answer with the name only.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(r.json.result, /payNow/)
  const logs = fs.readdirSync(process.env.HEART_LOGS, { recursive: true }).filter((f) => /debug\.log$/.test(f)).map((f) => fs.readFileSync(path.join(process.env.HEART_LOGS, f), 'utf8')).join('\n')
  assert.match(logs, /\[ahead\] \d+ files? read ahead/)
  assert.match(sentText((await fake.requests())[0]), /export const payNow/, 'the file was beside the request')
})

test('headless: a UI task gets the design theme with the request, a plain task is not sent it', async () => {
  const cwd = project({ '.heartcode/design-theme.css': ':root {\n  --primary: #12ab9f;\n  --radius: 1rem;\n}\n' })
  await fresh({ text: '#12ab9f' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...json, 'I am designing a landing page button. Reply in one line, with no tools: what is the --primary of my design theme?'], { cwd })
  assert.equal(r.code, 0, `${r.err.slice(0, 400)} ${JSON.stringify(r.json)?.slice(0, 500)}`)
  assert.match((await sent()).join('\n'), /12ab9f/, 'the theme went with the request')
  await fresh({ text: 'OK' })
  const plain = project({ '.heartcode/design-theme.css': ':root {\n  --primary: #99ee88;\n}\n' })
  const q = await heart(['-p', '--workflow', '-m', FAKE, ...json, 'Reply with just the word OK.'], { cwd: plain })
  assert.equal(q.code, 0, q.err.slice(-300))
  assert.ok(!(await sent()).join('\n').includes('99ee88'), 'a plain task is not sent the theme')
})

test('a how-to skill: asked after a task that took figuring out, the reply is saved by HeartCode as a skill', async () => {
  const { Client } = await import('../src/client.js')
  const { saveHowTo } = await import('../src/howto.js')
  const { loadSkills } = await import('../src/skills.js')
  await fresh({ text: 'scope: project\n---\nname: deploy-to-fly\ndescription: Deploy this app to Fly.io, with the health check passing\n---\n# Deploy to Fly.io\n\n1. Set the app name in fly.toml.\n2. Make the server listen on 0.0.0.0, not localhost: the health check times out otherwise.\n3. Run fly deploy and wait for the health checks.\n' })
  const client = new Client({ baseUrl: config().providers.fake.baseUrl, model: 'fake-main', provider: 'fake' })
  const dir = project()
  const steps = []
  const s = { root: dir, ui: { step: (...a) => steps.push(a) }, skills: new Map() }
  const ask = async (purpose, messages) => (await client.chat({ messages })).content
  const file = await saveHowTo(s, {
    task: 'Deploy the app to Fly.io from this repo',
    answer: 'Deployed. fly deploy needed the app name set in fly.toml.',
    ran: [{ command: 'fly deploy', result: 'failed: health checks timed out' }, { command: 'fly deploy', result: 'failed: health checks timed out' }, { command: 'fly deploy', result: 'ok' }],
    troubles: [{ step: 'fly deploy', why: 'health checks timed out, the server listened on localhost only' }],
  }, ask)
  assert.ok(file, `a skill was saved (steps: ${JSON.stringify(steps)})`)
  const k = loadSkills(dir).values().next().value
  assert.ok(k.description.length > 9 && k.body.length > 59, JSON.stringify(k))
  assert.match((await fake.requests())[0].last, /Fly\.io/, 'the task was in the request')
})

// ---- tools that need the machine ----
test('browser: the model opens a page, clicks a button, reads what appeared, and the browser is closed after', async () => {
  const { findChrome } = await import('../src/check.js')
  if (!findChrome()) return // no Chrome here
  const os = await import('node:os')
  const profiles = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('heart-chrome-')).length
  const before = profiles()
  // a data: page (Chrome can't load http pages under the sandbox's made-up home folder)
  const url = `data:text/html,<h1>Secret</h1><button onclick="document.getElementById('o').textContent='PINEAPPLE42'">Reveal</button><p id="o"></p>`
  await fresh({ tool: 'browser', args: { action: 'open', url } }, { tool: 'browser', args: { action: 'click', text: 'Reveal' } }, { tool: 'browser', args: { action: 'read' } }, { text: 'PINEAPPLE42' })
  const r = await heart(['-p', '-m', FAKE, ...stream, `Use the browser tool: open ${url} then click the button Reveal, then read the page. Reply with just the word that appeared.`], { timeout: 90_000 })
  assert.ok(resultsOf(r.out).some((t) => /PINEAPPLE42/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 800))
  assert.match(answerOf(r.out), /PINEAPPLE42/)
  assert.equal(profiles(), before) // closed with the task
})

test('checks: a type error in the file the model wrote is found by the project\'s checker, and told to it', async () => {
  if (spawnSync('go', ['version'], { stdio: 'ignore' }).status !== 0) return // no Go here
  const logs = path.join(SANDBOX, 'types-logs')
  fs.rmSync(logs, { recursive: true, force: true })
  const cwd = project({ 'go.mod': 'module demo\n\ngo 1.21\n', 'main.go': 'package main\n\nfunc main() {}\n' })
  await fresh(todo(), write('main.go', 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Printf("%d\\n", "text")\n}\n'), { tool: 'read_file', args: { path: 'main.go' }, delay: 6000 }, { text: 'done' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, '--output-format', 'json', '--max-retries', '1', 'Replace main.go with a program that prints a number, then tell me when it is done.'], { cwd, timeout: 120_000, env: { HEART_LOGS: logs } })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(logText(logs, 'tools.log'), /\[types\] go vet on main\.go: [1-9]\d* error line/)
})

test('plan criteria: the plan tool takes criteria per step, and a plan with them is accepted and kept', async () => {
  const cwd = project()
  const steps = [['a', 'one'], ['b', 'two'], ['c', 'three'], ['d', 'four']]
  await fresh({ tool: 'todo', args: { todos: steps.map(([f, v]) => ({ content: `make ${f}.txt`, status: 'pending', criteria: `${f}.txt contains ${v}` })) } }, ...steps.map(([f, v]) => write(`${f}.txt`, `${v}\n`)), todo('x', 'completed'), { text: 'Done.' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Make four small files: a.txt containing one, b.txt containing two, c.txt containing three, d.txt containing four. Use the todo tool for a plan with a step per file, each step with criteria, then make them.'], { cwd })
  const todoTool = ((await fake.requests())[0].body.tools ?? []).find((t) => t.function.name === 'todo')
  assert.ok(todoTool.function.parameters.properties.todos.items.properties.criteria, 'the todo tool takes criteria')
  for (const [f, v] of steps) assert.match(fs.readFileSync(path.join(cwd, `${f}.txt`), 'utf8'), new RegExp(v))
  assert.ok(resultsOf(r.out).some((t) => /Todo list saved: 0 of 4/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 600))
})

// ---- "I can't" is not an answer (d2d8b40) ----
test('"I can\'t" is sent back once to search how it is done (headless: no one to ask, so it installs if commands are allowed)', async () => {
  await fresh({ text: "I can't do that." }, { tool: 'web_search', args: { query: 'convert a webm video to gif on macOS' } }, { text: 'Use ffmpeg.' })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...stream, 'Convert movie.webm to a gif.'], { cwd: project({ 'movie.webm': 'x' }) })
  assert.equal(r.code, 0, r.err.slice(-300))
  const reqs = await fake.requests()
  const back = reqs.findIndex((q) => /If a program or tool you need is missing/.test(q.last))
  assert.ok(back > 0, reqs.map((q) => q.last.slice(0, 120)).join('\n---\n'))
  assert.match(reqs[back].last, /search how it's done on (macOS|Linux|Windows) \(web_search\)/)
  assert.equal(reqs.filter((q) => /If a program or tool you need is missing/.test(q.last)).length, 1, 'sent back once')
  assert.match(systemOf(reqs[0]), /Installing: Python packages with uv/, 'the install rule, in one line, is in the system prompt')
})

test('"I can\'t" said again after the nudge is not sent back twice', async () => {
  await fresh({ text: "I can't do that." }, { text: "I can't do that, sorry." })
  const r = await heart(['-p', '--workflow', '-m', FAKE, ...json, 'Convert movie.webm to a gif.'], { cwd: project() })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal((await fake.requests()).filter((q) => /If a program or tool you need is missing/.test(q.last)).length, 1)
})

test('"I can\'t" in the TUI: sent back once; the model asks before installing the tool (ask_user); answered No: no install command ran', { skip: pty }, async () => {
  const cwd = manual(project({ 'movie.webm': 'x' }))
  await fresh({ text: "I can't do that." }, { tool: 'ask_user', args: { question: 'To convert it I need ffmpeg. Install it with brew install ffmpeg?', options: ['No', 'Yes', 'Something else'] } }, { text: 'Okay, I did not install anything. ffmpeg is needed for this.' })
  const t = await started([], { cwd })
  t.mark()
  t.send('Convert movie.webm to a gif.' + KEY.enter)
  await t.waitFor(/Install it with brew install ffmpeg/, 20_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-900)}`))
  t.send(KEY.enter) // the first option: No
  await t.waitFor(/did not install anything/, 20_000)
  const reqs = await fake.requests()
  assert.ok(reqs.some((q) => /If a program or tool you need is missing/.test(q.last)), 'sent back with the "a program or tool you need is missing" text')
  const msgs = reqs.findLast((q) => q.body.messages.some((m) => m.role === 'tool' && (q.body.messages.find((a) => (a.tool_calls ?? []).some((c) => c.id === m.tool_call_id && c.function.name === 'ask_user'))))).body.messages
  const ask = msgs.findLast((m) => (m.tool_calls ?? []).some((c) => c.function.name === 'ask_user'))
  const answer = msgs.find((m) => m.role === 'tool' && m.tool_call_id === ask?.tool_calls.find((c) => c.function.name === 'ask_user').id)
  assert.ok(answer && /\bNo\b/.test(JSON.stringify(answer)), `the answer No went back to the model: ${JSON.stringify(answer)}`)
  assert.ok(!reqs.some((q) => q.body.messages.some((m) => m.role === 'tool' && /brew install|exit code/.test(JSON.stringify(m.content)))), 'no command ran')
  assert.ok(!reqs.some((q) => q.body.messages.some((m) => (m.tool_calls ?? []).some((c) => c.function.name === 'run_command'))), 'no run_command call was made')
  await t.close()
})

test('"use fake-b as the orchestrator" in the TUI: asked "this project or every project?"; This project: only its .heartcode, the global picks untouched', { skip: pty }, async () => {
  const cwd = manual(project(), 'fake-main')
  await fresh({ tool: 'manage', args: { action: 'save', kind: 'setting', name: 'orchestrator', value: 'fake/fake-b' } }, { text: 'Done: fake-b plans and checks from the next message.' })
  const t = await started([], { cwd })
  t.mark()
  t.send('Use fake-b as the orchestrator.' + KEY.enter)
  await t.waitFor(/for this project only, or for every project\?/, 20_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-900)}`))
  t.send(KEY.enter) // the first: This project only
  await t.waitFor(/fake-b plans and checks/, 20_000)
  const own = JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'models.json'), 'utf8'))
  assert.deepEqual(own.orchestrators, [{ provider: 'fake', model: 'fake-b' }])
  assert.equal(config().picks?.orchestrators, undefined, 'the global picks are untouched')
  await t.close()
})

// ---- who did what: every line of the stream says which model it is from, and in what role ----
// The init line says the mode; each assistant and tool-result line has its model and role (main, helper; in
// orchestrator mode orchestrator, worker); a request that isn't the conversation's (a review, the council, a
// handoff, a summary, the wrap-up…) is a side_request event with its model and role; modelUsage in the result
// has every model that answered before it.
const who = async (out, mode, down = []) => {
  const ev = events(out)
  const init = ev.find((e) => e.subtype === 'init')
  assert.equal(init?.mode, mode, 'the init line says the mode')
  const roles = mode === 'normal' ? ['main', 'helper'] : ['orchestrator', 'worker']
  const lines = ev.filter((e) => e.type === 'assistant' || e.type === 'user')
  assert.ok(lines.length > 0)
  for (const e of lines) {
    const model = e.type === 'assistant' ? e.message.model : e.model
    assert.match(model ?? '', /^[\w-]+\/[\w.:-]+$/, `a line names its model: ${JSON.stringify(e).slice(0, 200)}`)
    assert.ok(roles.includes(e.role), `a line has its role (${roles}): ${JSON.stringify(e).slice(0, 200)}`)
    if (e.role === 'helper' || e.role === 'worker') assert.ok(e.parent_tool_use_id, 'a helper\'s or worker\'s lines have a parent')
    else if (e.role === roles[0] && !e.parent_tool_use_id) assert.ok(true)
  }
  const resultAt = ev.findIndex((e) => e.type === 'result')
  const side = ev.filter((e) => e.type === 'system' && e.subtype === 'side_request')
  for (const e of side) assert.ok(e.model && e.role && e.purpose && typeof e.ok === 'boolean' && e.ms >= 0 && 'input_tokens' in e && 'output_tokens' in e, JSON.stringify(e))
  const usage = ev[resultAt].modelUsage
  const late = new Set(side.filter((e) => ev.indexOf(e) > resultAt).map((e) => e.model)) // the wrap-up: after the result
  for (const q of await fake.requests()) {
    const m = `fake/${q.model}`
    if (down.includes(q.model)) continue // refused: no reply, no tokens
    assert.ok(m in usage || late.has(m), `modelUsage has ${m} (it answered): ${Object.keys(usage)}`)
  }
  return { ev, side }
}

test('who did what, normal mode: main and helper lines, a review, the council and a handoff each name their model and role', async () => {
  await profile('fake-main', { thinking: false, tools: true })
  await profile('fake-b', { thinking: true, tools: true })
  await fresh()
  const lines = Array.from({ length: 40 }, (_, i) => i + 1).join('\n') + '\n'
  await fake.script('fake-main', [{ tool: 'handoff', args: { ability: 'reasoning', prompt: 'work out 17 times 23' } }, { tool: 'agent', args: { description: 'say hi', prompt: 'Say hi.' } }, { text: 'hi from the helper' }, todo(), write('numbers.txt', lines), todo('x', 'completed'), { text: 'Done.' }])
  await fake.script('fake-b', [{ text: '391' }])
  const r = await heart(['-p', '--workflow', ...stream, 'Use the handoff tool (ability reasoning) to work out 17 times 23, then ask a helper to say hi, then write numbers.txt with 1 to 40 one per line.'], { cwd: manual(project(), 'fake-main', 'fake-b') })
  assert.equal(r.code, 0, r.err.slice(-300))
  const { ev, side } = await who(r.out, 'normal')
  assert.ok(ev.some((e) => e.type === 'assistant' && e.role === 'helper' && e.parent_tool_use_id), 'the helper\'s lines say so')
  assert.ok(side.some((e) => e.role === 'handoff' && e.model === 'fake/fake-b'), `the handoff step: ${JSON.stringify(side)}`)
  assert.ok(side.some((e) => e.role === 'reviewer' && e.model === 'fake/fake-b'), `the review: ${JSON.stringify(side)}`)
})

test('who did what, normal mode: the council members and the comparison say they are the council', async () => {
  await fresh()
  await fake.script('fake-main', [{ tool: 'council', args: { question: 'what is 17 times 3?' } }, { text: 'The council said 51.' }])
  for (const m of ['fake-b', 'fake-c', 'nemotron-big', 'nemotron-lite']) await fake.script(m, [{ text: 'It is 51.' }])
  const r = await heart(['-p', ...stream, 'I am not sure of the answer and it matters, so ask the council (the council tool) first: what is 17 times 3?'], { cwd: manual(project(), 'fake-main', 'fake-b', 'fake-c', 'nemotron-big', 'nemotron-lite') })
  assert.equal(r.code, 0, r.err.slice(-300))
  const { side } = await who(r.out, 'normal')
  assert.ok(side.filter((e) => e.role === 'council').length >= 2, `council members: ${JSON.stringify(side)}`)
})

test('who did what, orchestrator mode: the orchestrator\'s lines, the worker\'s lines and the job events name their model and role', async () => {
  await fresh()
  await fake.script('fake-main', [job('make q.txt', 'shell', 'Create q.txt containing ok, using one shell command'), { text: 'Done.' }])
  await fake.script('fake-b', [sh('echo ok > q.txt'), { text: 'made q.txt' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file q.txt containing the word ok, using one shell job.'], { cwd: orchestra(project(), ['fake-b']) })
  assert.equal(events(r.out).find((e) => e.type === 'result')?.is_error, false, r.err.slice(-300))
  const { ev } = await who(r.out, 'orchestrator')
  assert.ok(ev.some((e) => e.type === 'assistant' && e.role === 'worker' && e.message.model === 'fake/fake-b'), 'the worker\'s lines')
  assert.ok(ev.some((e) => e.type === 'assistant' && e.role === 'orchestrator' && e.message.model === 'fake/fake-main' && !e.parent_tool_use_id), 'the orchestrator\'s own lines')
  const start = ev.find((e) => e.subtype === 'job_start')
  assert.deepEqual([start?.role, start?.model], ['worker', 'fake/fake-b'])
  assert.ok(ev.filter((e) => e.subtype === 'job_step').every((e) => e.role === 'worker' && e.model === 'fake/fake-b'), 'job steps')
  const end = ev.find((e) => e.subtype === 'job_end')
  assert.deepEqual([end?.ok, end?.role, end?.model], [true, 'worker', 'fake/fake-b'])
})

test('who did what, orchestrator mode: with no worker able, the job the orchestrator does itself says role orchestrator', async () => {
  await fresh()
  await fake.down('fake-c', 500)
  await fake.script('fake-main', [job('make z.txt', 'shell', 'Create z.txt containing ok, using one shell command'), sh('echo ok > z.txt'), { text: 'made z.txt' }, { text: 'Done.' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file z.txt containing the word ok, using one shell job.'], { cwd: orchestra(project(), ['fake-c']) })
  assert.equal(events(r.out).find((e) => e.type === 'result')?.is_error, false, r.err.slice(-300))
  const { ev } = await who(r.out, 'orchestrator', ['fake-c'])
  const end = ev.find((e) => e.subtype === 'job_end')
  assert.deepEqual([end?.ok, end?.role, end?.model], [true, 'orchestrator', 'fake/fake-main'])
  assert.ok(ev.some((e) => e.type === 'assistant' && e.role === 'orchestrator' && e.parent_tool_use_id), 'its lines on the job have a parent')
})

test('headless: HeartCode\'s own type check after an edit runs only where other commands are allowed (--ask shell: not run); without --workflow it is off too', async () => {
  const run = async (flags) => {
    const cwd = project({ 'tsconfig.json': '{}', 'node_modules/.bin/tsc': "#!/usr/bin/env node\nrequire('fs').writeFileSync('tsc-ran', 'yes')\n" })
    fs.chmodSync(path.join(cwd, 'node_modules/.bin/tsc'), 0o755)
    await fresh(todo(), write('a.ts', 'export const a: number = 1\n'), todo('x', 'completed'), { text: 'Done.' })
    const r = await heart(['-p', '-m', FAKE, ...json, ...flags, 'Create a.ts exporting a. Use write_file.'], { cwd })
    assert.equal(r.code, 0, r.err.slice(-300))
    await sleep(300)
    return fs.existsSync(path.join(cwd, 'tsc-ran'))
  }
  assert.equal(await run([]), false, 'a program driving it: the checker did not run by default')
  assert.equal(await run(['--workflow']), true, 'with --workflow the checker ran')
  assert.equal(await run(['--workflow', '--ask', 'shell']), false, 'with other commands asked (declined headless), it did not run')
  assert.equal(await run(['--workflow', '--allow', 'shell']), true, 'with them allowed it ran')
  assert.equal(await run(['--system-prompt', 'You write files.']), false, 'with --system-prompt it did not run')
})

// ---- headless is a tool layer: HeartCode's own extras are off unless --workflow ----
test('headless: the model is told it works through HeartCode (a tool layer), never "You are HeartCode"; --system-prompt keeps the program\'s text first, plus one line', async () => {
  const systemOfRun = async (...flags) => {
    await fresh({ text: 'OK' })
    const r = await heart(['-p', '-m', FAKE, ...json, ...flags, 'Reply with just the word OK.'])
    assert.equal(r.code, 0, r.err.slice(-300))
    return systemOf((await fake.requests())[0])
  }
  const plain = await systemOfRun()
  assert.doesNotMatch(plain, /You are HeartCode/)
  assert.match(plain, /You work through HeartCode, a tool layer/)
  assert.doesNotMatch(plain, /Before the first change, write a plan|training data ends/) // none of HeartCode's own rules
  const appended = await systemOfRun('--append-system-prompt', 'You are the Acme helper.')
  assert.doesNotMatch(appended, /You are HeartCode/)
  assert.match(appended, /You work through HeartCode, a tool layer/)
  assert.ok(appended.trimEnd().endsWith('You are the Acme helper.'), 'the program\'s text comes last')
  const own = await systemOfRun('--system-prompt', 'You are Acme bot')
  assert.ok(own.startsWith('You are Acme bot'), 'the program\'s text comes first')
  assert.doesNotMatch(own, /You are HeartCode|You work through HeartCode/)
  assert.equal(own.match(/HeartCode/g)?.length, 1, 'one short line names HeartCode')
  assert.match(own, /tools .* come through HeartCode/)
  const full = await systemOfRun('--workflow')
  assert.match(full, /You are HeartCode, a coding agent/) // --workflow: HeartCode's own system prompt, as in the full screen
})

test('headless: a run that edits a file and says done sends no review, nudge or wrap-up request; --workflow turns them on', async () => {
  const lines = Array.from({ length: 40 }, (_, i) => i + 1).join('\n') + '\n'
  const task = 'Write a file numbers.txt with the numbers 1 to 40, one per line. Use write_file.'
  const plainRun = async () => {
    await fresh(write('numbers.txt', lines), { text: 'Done.' })
    const r = await heart(['-p', ...json, task], { cwd: manual(project(), 'fake-main', 'fake-b') })
    assert.equal(r.code, 0, r.err.slice(-300))
    await sleep(500) // a wrap-up would come after the answer
    return r
  }
  const r = await plainRun()
  assert.equal(r.json.result, 'Done.')
  assert.equal((await fake.requests()).length, 2, 'the model: the edit, the answer; nothing else (no review, nudge or wrap-up)')
  assert.equal((await fake.requests('fake-b')).length, 0, 'no reviewer')
  const logs = path.join(SANDBOX, `extras-logs-${Math.random().toString(36).slice(2, 6)}`)
  await fresh(todo(), write('numbers.txt', lines), todo('x', 'completed'), { text: 'Done.' })
  const w = await heart(['-p', '--workflow', ...json, task], { cwd: manual(project(), 'fake-main', 'fake-b'), env: { HEART_LOGS: logs } })
  assert.equal(w.code, 0, w.err.slice(-300))
  assert.ok((await fake.requests('fake-b')).length >= 1, 'with --workflow another model reviewed the change')
  assert.ok((await fake.requests('fake-main')).length >= 3, 'with --workflow: the plan first, and more requests than the two of a plain run')
  assert.match(logText(logs, 'agent.log'), /\[review\]/)
})

test('headless stream: every old event and field is there, and each line that names a model gives provider/model', async () => {
  await fresh(write('a.txt', 'hi\n'), { text: 'Done.' })
  const r = await heart(['-p', ...stream, 'Write a.txt containing hi. Use write_file.'], { cwd: manual(project(), 'fake-main') })
  assert.equal(r.code, 0, r.err.slice(-300))
  const es = events(r.out)
  const init = es.find((e) => e.type === 'system' && e.subtype === 'init')
  for (const k of ['session_id', 'model', 'cwd', 'tools', 'mcp_servers', 'permissionMode', 'mode', 'apiKeySource']) assert.ok(k in init, `init.${k}`)
  assert.match(init.model, /^fake\/fake-main$/)
  const assistants = es.filter((e) => e.type === 'assistant')
  assert.ok(assistants.length >= 2)
  for (const a of assistants) {
    for (const k of ['message', 'role', 'parent_tool_use_id', 'session_id']) assert.ok(k in a, `assistant.${k}`)
    for (const k of ['role', 'model', 'content', 'stop_reason']) assert.ok(k in a.message, `assistant.message.${k}`)
    assert.match(a.message.model, /^fake\/fake-main$/)
  }
  const results = es.filter((e) => e.type === 'user')
  assert.ok(results.length >= 1)
  for (const u of results) {
    for (const k of ['message', 'model', 'role', 'parent_tool_use_id', 'session_id']) assert.ok(k in u, `tool result.${k}`)
    assert.match(u.model, /^fake\/fake-main$/)
  }
  for (const s of es.filter((e) => e.type === 'system' && e.subtype === 'status')) {
    for (const k of ['status', 'role', 'session_id']) assert.ok(k in s, `status.${k}`)
    assert.match(s.model, /^fake\//)
  }
  const res = es.find((e) => e.type === 'result')
  for (const k of ['subtype', 'is_error', 'result', 'stop_reason', 'num_turns', 'duration_ms', 'total_cost_usd', 'usage', 'modelUsage', 'session_id']) assert.ok(k in res, `result.${k}`)
  for (const m of Object.keys(res.modelUsage)) assert.match(m, /^fake\/fake-/)
})

test('heart models --json says what each model can do (vision, tool calls, thinking, context) and its last test', async () => {
  const r = await heart(['models', '--json'])
  assert.equal(r.code, 0, r.err.slice(-300))
  const j = JSON.parse(r.out)
  const m = j.models.find((x) => x.id !== 'auto')
  assert.ok(m, r.out.slice(0, 300))
  for (const k of ['tools', 'vision', 'thinking', 'audio', 'imageOutput', 'guessed']) assert.equal(typeof m[k], 'boolean', k)
  assert.ok(m.context === null || m.context > 0, 'context')
  assert.ok('test' in m, 'its last test (null: not tested)')
  assert.ok(m.cost === null || (typeof m.cost === 'object' && 'input' in m.cost && 'output' in m.cost), 'its provider\'s price, one shape, or null')
  const plain = await heart(['models'])
  assert.ok(!plain.out.includes('{'), 'without --json: one id per line, as before')
})

// ---- side jobs stay inside the models you chose ----
const untouched = async () => {
  const asked = [...new Set((await fake.requests()).map((q) => q.model))]
  assert.deepEqual(asked, ['fake-main'], `only fake-main was asked: ${asked}`)
}

test('orchestrator, no workers picked: the orchestrator\'s own model takes the jobs; no other model is asked', async () => {
  await fresh()
  await fake.script('fake-main', [job('make q.txt', 'shell', 'Create q.txt containing ok, using one shell command'), sh('echo ok > q.txt'), { text: 'made q.txt' }, { text: 'Done.' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Create the file q.txt containing the word ok, using one shell job.'], { cwd: orchestra(project(), []) })
  assert.equal(events(r.out).find((e) => e.type === 'result')?.is_error, false, r.err.slice(-300))
  await untouched()
  assert.ok((await fake.requests('fake-main')).length >= 3, 'the orchestrator did the job itself')
})

test('manual, one model selected: sub-task, handoff, council and review all go to that same model', async () => {
  await fresh()
  const lines = Array.from({ length: 40 }, (_, i) => i + 1).join('\n') + '\n'
  await fake.script('fake-main', [{ tool: 'handoff', args: { ability: 'reasoning', prompt: 'work out 17 times 23' } }, { tool: 'agent', args: { description: 'say hi', prompt: 'Say hi.' } }, { text: 'hi from the helper' }, { tool: 'council', args: { question: 'what is 17 times 3?' } }, todo(), write('numbers.txt', lines), todo('x', 'completed'), { text: 'Done.' }])
  const r = await heart(['-p', '--workflow', ...stream, 'Use the handoff tool (ability reasoning) to work out 17 times 23, ask a helper to say hi, ask the council what 17 times 3 is, then write numbers.txt with 1 to 40 one per line.'], { cwd: manual(project(), 'fake-main') })
  assert.equal(r.code, 0, r.err.slice(-300))
  await untouched()
})
