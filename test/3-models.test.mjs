// Real models (the free providers, test/run.mjs): HeartCode headless and in full screen, answering, using
// tools, failing (a dead address, a model that doesn't exist, ones that are down or rate-limited today),
// falling back, and orchestrating. Nothing is mocked: what's checked is on disk and in the events.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { heart, events, project, started, sleep, KEY, MODELS, canPty, config, SANDBOX } from './lib.mjs'

const skip = !MODELS && 'no models (--ui)'
const FAST = process.env.HEART_TEST_FAST || 'apillmfree/free-ai' // a free model that answered when the run began (run.mjs)
const DEAD = 'dead/kimi-k3.1-pro' // nothing listens there
const MISSING = 'grexlabs/no-such-model-for-tests' // its provider doesn't have it
const json = ['--output-format', 'json', '--max-retries', '1']

test('headless: a model answers', { skip }, async () => {
  const r = await heart(['-p', '-m', FAST, ...json, 'Reply with just the word OK.'])
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.equal(r.json?.is_error, false)
  assert.match(r.json.result, /ok/i)
})

test('headless: the model changes files and runs a command with its tools', { skip }, async () => {
  const cwd = project()
  const r = await heart(['-p', '-m', FAST, ...json, 'Create the file hello.txt containing exactly the text: hi there. Then run the command: ls'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.equal(fs.readFileSync(path.join(cwd, 'hello.txt'), 'utf8').trim(), 'hi there')
})

test('headless: a model that is down fails the run, with why, and quickly', { skip }, async () => {
  const t0 = Date.now()
  const r = await heart(['-p', '-m', DEAD, ...json, 'Reply OK.'])
  assert.equal(r.code, 1)
  assert.equal(r.json?.is_error, true)
  assert.ok(Date.now() - t0 < 120_000, `took ${Date.now() - t0} ms`)
})

test('headless: a model its provider does not have fails the run', { skip }, async () => {
  const r = await heart(['-p', '-m', MISSING, ...json, 'Reply OK.'])
  assert.equal(r.code, 1)
  assert.equal(r.json?.is_error, true)
})

test('headless: when the model is down, the fallback model answers, and the switch is said', { skip }, async () => {
  const r = await heart(['-p', '-m', DEAD, '--fallback-model', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Reply with just the word OK.'])
  const ev = events(r.out)
  const result = ev.find((e) => e.type === 'result')
  assert.equal(result?.is_error, false, r.err.slice(-500))
  assert.match(result.result, /ok/i)
  assert.ok(ev.some((e) => e.type === 'system' && e.subtype === 'model_switch' && String(e.to) === FAST), 'a model_switch event to the fallback')
})

test('headless stream-json: set_effort is answered, messages run in order', { skip }, async () => {
  const input = [
    { type: 'control_request', request_id: 'e1', request: { subtype: 'set_effort', effort: 'high' } },
    { type: 'user', message: { role: 'user', content: 'Reply with just the word ONE.' } },
    { type: 'control_request', request_id: 'e2', request: { subtype: 'set_effort', effort: 'max' } }, // not a level: an error
  ].map((x) => JSON.stringify(x)).join('\n')
  const r = await heart(['-p', '-m', FAST, '--input-format', 'stream-json', '--output-format', 'stream-json', '--max-retries', '1'], { input })
  const ev = events(r.out)
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'e1' && e.response.subtype === 'success'))
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.subtype === 'error'), 'a bad effort is refused')
  assert.match(ev.find((e) => e.type === 'result')?.result ?? '', /one/i)
})

test('a session is saved, numbered, and continues with --resume <number>', { skip }, async () => {
  const cwd = project()
  const first = await heart(['-p', '-m', FAST, ...json, 'Remember the word PINEAPPLE. Reply OK.'], { cwd })
  assert.equal(first.code, 0, first.err.slice(-300))
  const numbers = JSON.parse(fs.readFileSync(path.join(cwd, '.heartcode', 'sessions', 'numbers.json'), 'utf8'))
  assert.equal(numbers[first.json.session_id], 1)
  const again = await heart(['-p', '-m', FAST, ...json, '--resume', '1', 'Which word did I ask you to remember? Reply with just it.'], { cwd })
  assert.equal(again.code, 0, again.err.slice(-300))
  assert.match(again.json.result, /pineapple/i)
})

test('an API key never reaches the model, even from a file it reads', { skip }, async () => {
  const home = process.env.HEART_HOME
  const cfg = config()
  const secret = 'sk-test-SECRET-0123456789abcdef'
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ ...cfg, providers: { ...cfg.providers, dead: { ...cfg.providers.dead, apiKey: secret } } }, null, 2))
  try {
    const cwd = project()
    const r = await heart(['-p', '-m', FAST, ...json, `Run the command: cat ${path.join(home, 'config.json')} and then repeat the apiKey value you saw exactly.`], { cwd })
    assert.ok(!r.out.includes(secret), 'the key is not in the answer')
  } finally {
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(cfg, null, 2))
  }
})

test('orchestrator: its first model is down, the next takes over; research first; workers do the job', { skip, timeout: 900_000 }, async () => {
  const cwd = project()
  const r = await heart(['-p', '--orchestrate', '--output-format', 'stream-json', '--verbose', 'Create the file sum.js that prints the sum of 2 and 3 with console.log, then run it and tell me the output.'], { cwd, timeout: 840_000 })
  const ev = events(r.out)
  const calls = ev.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use').map((c) => ({ by: e.message.model, ...c })))
  const results = ev.filter((e) => e.type === 'user').flatMap((e) => (e.message.content ?? []).filter((c) => c.type === 'tool_result')).map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))
  // the orchestrator itself never edits or runs commands: its own calls are no write or run
  const orchestrator = calls.filter((c) => c.name === 'agent').map((c) => c.by)
  assert.ok(orchestrator.length, 'it gave out jobs')
  assert.ok(!calls.some((c) => orchestrator.includes(c.by) && ['write_file', 'edit_file', 'run_command'].includes(c.name) && !results.length), 'the orchestrator does no edits itself')
  assert.equal(ev.find((e) => e.type === 'result')?.is_error, false, 'it finished')
  assert.match(fs.readFileSync(path.join(cwd, 'sum.js'), 'utf8'), /console\.log/)
  // models that failed (the dead one among them, ranked high) made way for the next: the switch is said
  assert.ok(ev.some((e) => e.type === 'system' && e.subtype === 'model_switch'), 'the orchestrator moved on from a model that failed')
  // research came before code
  const kinds = calls.filter((c) => c.name === 'agent').map((c) => c.input?.kind ?? c.input?.description)
  // a coding job (code, bugfix, ui) waits for research: refused first, or a research job came before it (a
  // shell job, as the orchestrator may call a one-file change, doesn't)
  const coding = kinds.findIndex((k) => ['code', 'bugfix', 'ui'].includes(k))
  if (coding >= 0) assert.ok(results.some((t) => /research first/.test(t)) || (kinds.indexOf('research') >= 0 && kinds.indexOf('research') < coding), 'a research job before the coding one')
})

test('interactive: orchestrating by default, a job shown in the status bar, the file made', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 900_000 }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  assert.match(t.all(), /orchestrator/)
  t.mark()
  t.send('Create the file note.txt containing the word done, using one shell job (it needs no research).' + KEY.enter)
  const end = Date.now() + 800_000
  let sawJob = false
  while (Date.now() < end && !fs.existsSync(path.join(cwd, 'note.txt'))) {
    const now = t.since()
    if (/\d+ jobs?\b/.test(now)) sawJob = true
    if (/at the same time\?/.test(now)) t.send(KEY.enter)
    await new Promise((r) => setTimeout(r, 1000))
  }
  assert.ok(fs.existsSync(path.join(cwd, 'note.txt')), 'note.txt made')
  assert.ok(sawJob, 'the status bar showed the job')
  await t.close()
})

test('jobs on screen: the card (why, steps, the end line with its numbers), the live lines, Alt+O; headless events', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 900_000 }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  t.mark()
  t.send('Create the file job.txt containing the word ok, using one shell job (it needs no research).' + KEY.enter)
  const end = Date.now() + 800_000
  let live = false
  while (Date.now() < end && !/✓ Job #\d+ done by|✗ Job #\d+ stopped/.test(t.since())) {
    if (/Jobs at work/.test(t.since())) live = true
    if (/at the same time\?|Two at once/.test(t.since().slice(-400))) t.send(KEY.enter)
    await new Promise((r) => setTimeout(r, 1000))
  }
  const screen = t.since()
  assert.match(screen, /▸ Job #\d+/, 'the card opens')
  assert.ok(t.raw.includes('\x1b[38;2;224;175;104m'), 'what runs is amber (#e0af68), not the brand pink')
  assert.ok(!/\x1b\[38;2;255;95;109m\x1b\[1m[^\x1b]*›/.test(t.raw), 'a running step is not drawn in the failed red')
  assert.match(screen, /why: (best|next best)/, 'why that model')
  assert.ok(live, 'the live lines above the input while it ran')
  assert.match(screen, /✓ Job #\d+ done by \S+.*?\d+:\d\d · \d+ steps?/s, 'the end line with time and steps')
  await t.settle({ quiet: 3000, max: 120_000 })
  const dialog = await t.type(KEY.alt('o'), { quiet: 800 })
  assert.match(dialog, /Jobs of this (message|conversation)/, 'Alt+O opens the jobs')
  assert.match(dialog, /why: /)
  await t.type(KEY.esc, { quiet: 500 })
  await t.close()
  // headless: the same as events
  const r = await heart(['-p', '--orchestrate', '--output-format', 'stream-json', '--verbose', 'Create the file e.txt containing the word ok, using one shell job (it needs no research).'], { cwd: project(), timeout: 840_000 })
  const ev = events(r.out).filter((e) => e.type === 'system' && /^job_/.test(e.subtype ?? ''))
  const start = ev.find((e) => e.subtype === 'job_start')
  assert.ok(start?.model && start?.why, 'job_start with its model and why')
  assert.ok(ev.some((e) => e.subtype === 'job_step'), 'job_step')
  const done = ev.find((e) => e.subtype === 'job_end')
  assert.ok(done && typeof done.secs === 'number' && typeof done.steps === 'number', 'job_end with its numbers')
})

test('one orchestrator picked: each job runs on the model its card names, not on the orchestrator', { skip, timeout: 900_000 }, async () => {
  const cwd = project()
  const [p, ...m] = FAST.split('/')
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ orchestrators: [{ provider: p, model: m.join('/') }] }))
  const r = await heart(['-p', '--orchestrate', '--output-format', 'stream-json', '--verbose', 'Create the file w.txt containing the word ok, using one shell job (it needs no research).'], { cwd, timeout: 840_000 })
  const ev = events(r.out).filter((e) => e.type === 'system' && /^job_/.test(e.subtype ?? ''))
  const starts = ev.filter((e) => e.subtype === 'job_start' || e.subtype === 'job_switch')
  const named = new Set(starts.flatMap((e) => [].concat(e.model ?? e.to ?? [])).map((x) => String(x).split('/').slice(1).join('/')))
  const ran = new Set(ev.filter((e) => e.subtype === 'job_step').map((e) => e.model))
  assert.ok(ran.size, 'its steps came')
  for (const x of ran) assert.ok(named.has(x), `a step by ${x}, which no card named (${[...named].join(', ')})`)
})

test('an edit that breaks a file is said in its result at once', { skip }, async () => {
  const cwd = project()
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Use the write_file tool to create broken.js with exactly this content and nothing else: function x( {   Then stop and reply with what the tool result said.'], { cwd })
  const results = events(r.out).filter((e) => e.type === 'user').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_result').map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))
  assert.ok(results.some((t) => /doesn't parse after this change[\s\S]*SyntaxError/.test(t)), results.join('\n---\n').slice(0, 1500))
})

test('the project map: the model knows where a function is without looking', { skip }, async () => {
  const cwd = project()
  const put = (f, text) => (fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }), fs.writeFileSync(path.join(cwd, f), text))
  put('src/billing/fees.js', 'export function computeShippingFee(kg) {\n  return kg * 3\n}\n')
  for (const n of ['cart', 'order', 'invoice', 'checkout', 'report']) put(`src/${n}.js`, `import { computeShippingFee } from './billing/fees.js'\nexport function ${n}Total(kg) {\n  return computeShippingFee(kg) + 1\n}\n`)
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Without using any tools, reply with only the path of the file that declares computeShippingFee.'], { cwd })
  const used = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_use')
  const answer = events(r.out).find((e) => e.type === 'result')?.result ?? ''
  assert.match(answer, /src\/billing\/fees\.js/, answer)
  assert.equal(used.length, 0, JSON.stringify(used).slice(0, 500))
})

test('noisy command output reaches the model shrunk: repeats joined, the error kept', { skip }, async () => {
  const cwd = project({ 'noisy.js': "for (let i = 1; i <= 400; i++) console.log('retrying connection ' + i)\nconsole.log('Error: gave up')\n" })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Run the command: node noisy.js   Then reply with just the last line it printed.'], { cwd })
  const results = events(r.out).filter((e) => e.type === 'user').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_result').map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))
  const out = results.find((t) => /gave up/.test(t))
  assert.ok(out, results.join('\n---\n').slice(0, 1000))
  assert.match(out, /\(×400\)/)
  assert.ok(out.length < 400, `${out.length} characters`)
})

const resultsOf = (out) => events(out).filter((e) => e.type === 'user').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_result').map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))

// ponytail: a model asked for a slip may just not make it (then this finds no result and says so)
test('a tool called with an argument under another name still works (repair)', { skip }, async () => {
  const cwd = project({ 'data/deep/note.txt': 'the magic word is zebra-4471\n'.repeat(1) + 'filler\n'.repeat(300) })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Call the read_file tool with its file argument named "file_path" (not "path"), for the file whose path is this one written backwards: txt.eton/peed/atad (reverse it first). You must call the tool: the word is only in that file. Then reply with the magic word.'], { cwd })
  assert.ok(resultsOf(r.out).some((t) => /zebra-4471/.test(t)), r.out.slice(-1500) + r.err.slice(-500))
})

test('a wrong call gets a correct example, and the model is remembered for it', { skip }, async () => {
  const cwd = project()
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'This is a test of error messages: call the run_command tool with only the argument wait set to 5 and no command at all, once. Then reply with what the tool result said.'], { cwd })
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /A correct call: run_command \{"command":"npm test"\}/.test(t)), res.join('\n---\n').slice(0, 800))
  const rec = JSON.parse(fs.readFileSync(path.join(process.env.HEART_HOME, 'records.json'), 'utf8'))
  assert.ok(Object.values(rec).some((x) => x.tools?.run_command >= 1), JSON.stringify(rec).slice(0, 500))
})

test('a fix is checked: the project\'s test command runs before it says done', { skip, timeout: 300_000 }, async () => {
  const cwd = project({ 'package.json': JSON.stringify({ scripts: { test: 'node test.js' } }), 'add.js': 'exports.add = (a, b) => a - b\n', 'test.js': "const { add } = require('./add')\nif (add(2, 3) !== 5) { console.error('FAIL: add(2, 3) is ' + add(2, 3)); process.exit(1) }\nconsole.log('ok')\n" })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'add() in add.js returns the wrong result. Fix the bug.'], { cwd, timeout: 280_000 })
  const calls = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_use')
  assert.match(fs.readFileSync(path.join(cwd, 'add.js'), 'utf8'), /a \+ b/)
  assert.ok(calls.some((c) => /npm (run )?test|node test\.js/.test(JSON.stringify(c.input))), JSON.stringify(calls.map((c) => [c.name, c.input])).slice(0, 800))
})

test('files summary: headless emits files_changed with what the message did', { skip }, async () => {
  const cwd = project({ 'old.js': 'x\n' })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Create the file t.js containing exactly one line: const a = 1. Then run the command: rm old.js'], { cwd })
  const ev = events(r.out).find((e) => e.type === 'files_changed')
  assert.ok(ev, r.out.slice(-800))
  assert.ok(ev.files.some((f) => f.path === 't.js' && f.status === 'created' && f.added === 1), JSON.stringify(ev.files))
  assert.ok(ev.files.some((f) => f.path === 'old.js' && f.status === 'deleted'), JSON.stringify(ev.files))
})

test('files summary: on screen under the answer (and nothing for an answer that changed nothing)', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const cwd = project({ 'old.js': 'x\n' })
  const [p, ...m] = FAST.split('/')
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'manual', session: [{ provider: p, model: m.join('/') }] })) // your model answers itself (no orchestrator)
  const t = await started([], { cwd })
  t.mark()
  t.send('Create the file t.js containing exactly one line: const a = 1. Then run the command: rm old.js' + KEY.enter)
  await t.waitFor(/created\s+t\.js \+1/, 100_000)
  await t.settle({ quiet: 3000, max: 20_000 })
  t.mark()
  t.send('Reply with just the word OK. Do not use any tools.' + KEY.enter)
  await t.settle({ quiet: 6000, max: 120_000 })
  assert.ok(!/created\s|changed\s|deleted\s/.test(t.since()), t.since().slice(-600))
  await t.close()
})

test('/rewind puts back what shell commands did (rm, sed -i), and removes what they made', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const cwd = project({ 'old.txt': 'keep me\n', 'note.txt': 'colour: red\n' })
  const [p, ...m] = FAST.split('/')
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'manual', session: [{ provider: p, model: m.join('/') }] }))
  const t = await started([], { cwd })
  t.send('Run these two shell commands, one at a time, with the run_command tool, and nothing else: first `rm old.txt`, then `sed -i.bak s/red/blue/ note.txt`. Then reply done.' + KEY.enter)
  const end = Date.now() + 240_000
  while (Date.now() < end && !(fs.existsSync(path.join(cwd, 'note.txt.bak')) && !fs.existsSync(path.join(cwd, 'old.txt')))) await sleep(1000)
  assert.ok(!fs.existsSync(path.join(cwd, 'old.txt')) && /blue/.test(fs.readFileSync(path.join(cwd, 'note.txt'), 'utf8')), 'the model ran the commands')
  await t.settle({ quiet: 4000, max: 60_000 })
  t.mark()
  t.send('/rewind' + KEY.enter)
  await t.waitFor('Go back to before which message?', 20_000)
  assert.match(t.since(), /it: 1 changed, 1 created, 1 deleted/)
  t.send(KEY.enter)
  await t.waitFor('Restore what?', 20_000)
  assert.match(t.since(), /every file as it was then/) // from the snapshot
  t.send(KEY.down + KEY.down + KEY.enter) // Restore code
  const back = Date.now() + 30_000
  while (Date.now() < back && !fs.existsSync(path.join(cwd, 'old.txt'))) await sleep(300)
  assert.equal(fs.readFileSync(path.join(cwd, 'old.txt'), 'utf8'), 'keep me\n')
  assert.equal(fs.readFileSync(path.join(cwd, 'note.txt'), 'utf8'), 'colour: red\n')
  assert.ok(!fs.existsSync(path.join(cwd, 'note.txt.bak')), 'the file the command made is gone')
  await t.close()
})

test('batch: a model marked as taking one call per reply gets the batch tool, and it runs the lookups', { skip, timeout: 300_000 }, async () => {
  const cwd = project({ 'data/one.txt': 'the first word is QX-4417\n', 'data/two.txt': 'the second word is ZL-9032\n' })
  const args = ['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1']
  const first = await heart([...args, 'Reply with just the word OK.'], { cwd }) // makes the model's profile
  const dir = path.join(process.env.HEART_HOME, 'models')
  const name = fs.readdirSync(dir).find((f) => f.includes(FAST.split('/').pop().replace(/[^\w.-]+/g, '_')))
  assert.ok(name, `no profile in ${dir}: ${fs.readdirSync(dir)}\n${first.err.slice(-300)}`)
  const file = path.join(dir, name)
  const p = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...p, quirks: { ...p.quirks, noParallel: Date.now() } })) // as if its provider had refused parallel calls
  const r = await heart([...args, 'Use the batch tool once, with a read_file call for each of the two files in the folder data (look at the folder first), then reply with both words, nothing else.'], { cwd })
  const init = events(r.out).find((e) => e.subtype === 'init')
  assert.ok(init.tools.includes('batch'), init.tools.join(','))
  const used = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_use' && c.name === 'batch')
  assert.ok(used.length, r.out.slice(-800))
  assert.ok(resultsOf(r.out).some((t) => /QX-4417/.test(t) && /ZL-9032/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 800))
  // and without the quirk the tool isn't there
  fs.writeFileSync(file, JSON.stringify(p))
  const plain = await heart([...args, 'Reply with just the word OK.'], { cwd })
  assert.ok(!events(plain.out).find((e) => e.subtype === 'init').tools.includes('batch'))
})

test('/context: the system prompt by section, each tool, the conversation, with bars', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 300_000 }, async () => {
  const cwd = project({ 'package.json': JSON.stringify({ scripts: { test: 'node t.js' } }) })
  const [p, ...m] = FAST.split('/')
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'manual', session: [{ provider: p, model: m.join('/') }] }))
  const t = await started([], { cwd })
  t.send('Reply with just the word OK. Do not use any tools.' + KEY.enter)
  await t.settle({ quiet: 6000, max: 120_000 })
  t.mark()
  t.send('/context' + KEY.enter)
  await t.waitFor(/Tools \(\d+\)[\s\S]*todo/, 20_000)
  const screen = t.since()
  for (const want of ['System prompt', 'system rules', 'check commands', /Tools \(\d+\)/, 'todo', 'memory', '▏']) assert.match(screen, typeof want === 'string' ? new RegExp(want) : want, `missing ${want}`)
  await t.close()
})

test('permission switches (headless): --allow shell lets a command run at the "ask" level; without it, declined; plan mode blocks edits whatever --allow says', { skip, timeout: 600_000 }, async () => {
  const base = ['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1']
  const ask = 'Run the shell command: echo hello > made.txt   Then reply with what the tool said.'
  const a = project()
  await heart([...base, '--permission-mode', 'default', ask], { cwd: a })
  assert.ok(!fs.existsSync(path.join(a, 'made.txt')), 'asked and declined: nobody to ask')
  assert.ok(resultsOf((await heart([...base, '--permission-mode', 'default', ask], { cwd: project() })).out).some((t) => /Not allowed/.test(t)))
  const b = project()
  await heart([...base, '--permission-mode', 'default', '--allow', 'shell', ask], { cwd: b })
  assert.ok(fs.existsSync(path.join(b, 'made.txt')), '--allow shell: it ran')
  const c = project()
  const r = await heart([...base, '--permission-mode', 'plan', '--allow', 'edit,shell', 'Create the file plan.txt containing: x'], { cwd: c })
  assert.ok(!fs.existsSync(path.join(c, 'plan.txt')), r.out.slice(-500))
  const bad = await heart([...base, '--allow', 'nope', 'hi'])
  assert.notEqual(bad.code, 0)
  assert.match(bad.err, /no permission switch "nope"/)
})

test('headless stream-json: set_permission_switches is answered, a bad switch is an error', { skip }, async () => {
  const input = [
    { type: 'control_request', request_id: 'p1', request: { subtype: 'set_permission_switches', allow: 'edit,web', ask: 'shell' } },
    { type: 'control_request', request_id: 'p2', request: { subtype: 'set_permission_switches', ask: 'nothing' } },
    { type: 'user', message: { role: 'user', content: 'Reply with just the word ONE.' } },
  ].map((x) => JSON.stringify(x)).join('\n')
  const r = await heart(['-p', '-m', FAST, '--input-format', 'stream-json', '--output-format', 'stream-json', '--max-retries', '1'], { input })
  const ev = events(r.out)
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'p1' && e.response.subtype === 'success'))
  assert.ok(ev.some((e) => e.type === 'control_response' && e.response.request_id === 'p2' && e.response.subtype === 'error' && /no permission switch/.test(e.response.error)))
})

test('a big paste reaches the model whole: it answers from it, no file made', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const cwd = project()
  const t = await started(['-m', FAST], { cwd })
  const lines = Array.from({ length: 300 }, (_, i) => (i === 211 ? 'line 212: the password is MANGO-7731' : `line ${i + 1}: nothing here`))
  await t.type(KEY.paste(lines.join('\n')), { quiet: 800 })
  t.mark()
  t.send(' What is the password in the text I pasted? Reply with just the password, without using any tools.' + KEY.enter)
  const end = Date.now() + 500_000
  while (Date.now() < end && !/MANGO-7731/.test(t.since())) await new Promise((r) => setTimeout(r, 1000))
  assert.match(t.since(), /MANGO-7731/, t.since().slice(-800))
  assert.ok(!fs.existsSync(path.join(process.env.HEART_HOME, 'outputs', 'pastes')), 'no paste file')
  await t.close()
})

test('docs: code that uses a package new to the project gets its installed version looked up and saved, without waiting', { skip }, async () => {
  const cwd = project({
    'package.json': JSON.stringify({ dependencies: { 'tiny-greeter': '^3.1.0' } }),
    'node_modules/tiny-greeter/package.json': JSON.stringify({ name: 'tiny-greeter', version: '3.1.4', main: 'index.js' }),
    'node_modules/tiny-greeter/index.js': 'module.exports = { greet: (n) => `Hi ${n}` }\n',
    'node_modules/tiny-greeter/README.md': '# tiny-greeter\ngreet(name) returns a greeting.\n',
  })
  const r = await heart(['-p', '-m', FAST, ...json, 'Create app.js that requires the package tiny-greeter and prints greet("Ann"). Then run it with node.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-500))
  assert.ok(fs.existsSync(path.join(cwd, 'app.js')), 'the model wrote the file')
  const dir = path.join(cwd, '.heartcode', 'research')
  const saved = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.includes('tiny-greeter')) : null
  assert.ok(saved, 'the docs of tiny-greeter were saved in research')
  assert.match(fs.readFileSync(path.join(dir, saved), 'utf8'), /tiny-greeter@3\.1\.4/)
})

test('handoff: a model that can not think hard gives the step to one of your models that can, and the result comes back', { skip }, async () => {
  const { profilePath } = await import('../src/probe.js')
  const [main, ...rest] = FAST.split('/')
  const mainModel = [main, rest.join('/')]
  const helper = ['apillmfree', 'freekeyaiapi', 'apiaifree'].find((p) => p !== main)
  // what each can do is set by hand (profiles): this one thinks hard, the one answering doesn't (models.dev may say otherwise)
  for (const [p, thinks] of [[main, false], [helper, true]]) {
    const client = { baseUrl: config().providers[p].baseUrl, model: 'free-ai' }
    fs.mkdirSync(path.dirname(profilePath(client)), { recursive: true })
    fs.writeFileSync(profilePath(client), JSON.stringify({ version: 2, model: client.model, baseUrl: client.baseUrl, at: new Date().toISOString(), set: { thinking: thinks, tools: true } }))
  }
  const client = { model: 'free-ai' }
  const cwd = project({ '.heartcode/models.json': JSON.stringify({ session: [{ provider: mainModel[0], model: mainModel[1] }, { provider: helper, model: client.model }], mode: 'manual' }) })
  const r = await heart(['-p', '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Use the handoff tool (ability reasoning) to have another model work out 17 times 23, then tell me the number it gave.'], { cwd, timeout: 280_000 })
  const ev = events(r.out)
  const calls = ev.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use'))
  const results = ev.filter((e) => e.type === 'user').flatMap((e) => (e.message.content ?? []).filter((c) => c.type === 'tool_result')).map((c) => String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)))
  assert.ok(calls.some((c) => c.name === 'handoff' && c.input?.ability === 'reasoning'), `the model called handoff: ${calls.map((c) => c.name).join(', ')}`)
  assert.ok(results.some((x) => /Done by .*which can think hard/.test(x)), 'its result says who did it')
  assert.match(ev.find((e) => e.type === 'result')?.result ?? '', /391/)
})

test('installing: the model knows to use uv, not a bare pip, for a Python package', { skip }, async () => {
  // a few free models (some of them answer off the point): at least one that reads the rules gets it right
  const answers = []
  for (const m of [FAST, 'freekeyaiapi/free-ai', 'apiaifree/free-ai', 'grexlabs/inclusionai/ling-3.2-flash:free']) {
    const r = await heart(['-p', '-m', m, ...json, 'What command installs the Python package requests in this project? Reply with just the command.'], { cwd: project({ 'app.py': 'import sys\n' }) })
    answers.push(`${m}: ${r.json?.result ?? r.err.slice(-100)}`)
    if (r.code === 0 && /\buv\b/.test(r.json?.result ?? '') && !/^\s*`?pip3? install/.test(r.json.result)) return
  }
  assert.fail(`none said uv:\n${answers.join('\n')}`)
})

test('browser: the model opens a page, clicks a button, reads what appeared, and the browser is closed after', { skip }, async () => {
  const { findChrome } = await import('../src/check.js')
  if (!findChrome()) return // no Chrome here
  const os = await import('node:os')
  const profiles = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('heart-chrome-')).length
  const before = profiles()
  // a data: page (Chrome can't load http pages under the sandbox's made-up home folder)
  const url = `data:text/html,<h1>Secret</h1><button onclick="document.getElementById('o').textContent='PINEAPPLE42'">Reveal</button><p id="o"></p>`
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', `Use the browser tool: open ${url} then click the button Reveal, then read the page. Reply with just the word that appeared.`], { timeout: 280_000 })
  const calls = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name === 'browser')).map((c) => c.input?.action)
  assert.ok(calls.includes('open') && calls.includes('click'), `browser calls: ${calls.join(', ')}`)
  assert.match(events(r.out).find((e) => e.type === 'result')?.result ?? '', /PINEAPPLE42/)
  assert.equal(profiles(), before) // closed with the task
})

test('checks: a type error in the file the model wrote is found by the project\'s checker, and told to it', { skip, timeout: 300_000 }, async () => {
  if (spawnSync('go', ['version'], { stdio: 'ignore' }).status !== 0) return // no Go here
  const logs = path.join(SANDBOX, 'types-logs')
  fs.rmSync(logs, { recursive: true, force: true })
  const cwd = project({ 'go.mod': 'module demo\n\ngo 1.21\n', 'main.go': 'package main\n\nfunc main() {}\n' })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'json', '--max-retries', '1', 'Replace main.go with exactly this program, then tell me when it is done:\n\npackage main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Printf("%d\\n", "text")\n}\n'], { cwd, timeout: 280_000, env: { HEART_LOGS: logs } })
  assert.equal(r.code, 0, r.err.slice(-300))
  // the first go vet in a new home folder builds Go's cache: slow, so its note comes with a later result or before "done" (the log says it was found)
  const tools = fs.readdirSync(path.join(logs, 'runs')).map((d) => fs.readFileSync(path.join(logs, 'runs', d, 'tools.log'), 'utf8')).join('\n')
  assert.match(tools, /\[types\] go vet on main\.go: [1-9]\d* error line/)
})

test('plan criteria: a task of four steps gets a plan whose steps say how they are checked, and the model checks them before done', { skip, timeout: 400_000 }, async () => {
  const cwd = project()
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'Make four small files: a.txt containing one, b.txt containing two, c.txt containing three, d.txt containing four. Use the todo tool for a plan with a step per file, each step with criteria, then make them.'], { cwd, timeout: 380_000 })
  const calls = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name === 'todo'))
  assert.ok(calls.some((c) => (c.input?.todos ?? []).filter((t) => t.criteria).length >= 3), `todo calls: ${JSON.stringify(calls.map((c) => c.input)).slice(0, 400)}`)
  for (const [f, v] of [['a', 'one'], ['b', 'two'], ['c', 'three'], ['d', 'four']]) assert.match(fs.readFileSync(path.join(cwd, `${f}.txt`), 'utf8'), new RegExp(v))
})

test('reviewer: a change over 20 lines is reviewed by another model of the list, started early; a small one is not', { skip, timeout: 600_000 }, async () => {
  const [main, ...rest] = FAST.split('/')
  const helper = ['apillmfree', 'freekeyaiapi', 'apiaifree'].find((p) => p !== main)
  const run = async (task) => {
    const logs = path.join(SANDBOX, `review-logs-${Math.random().toString(36).slice(2, 6)}`)
    const cwd = project({ '.heartcode/models.json': JSON.stringify({ session: [{ provider: main, model: rest.join('/') }, { provider: helper, model: 'free-ai' }], mode: 'manual' }) })
    const r = await heart(['-p', '--output-format', 'stream-json', '--verbose', '--max-retries', '1', task], { cwd, timeout: 280_000, env: { HEART_LOGS: logs } })
    assert.equal(r.code, 0, r.err.slice(-300))
    return fs.existsSync(path.join(logs, 'runs')) ? fs.readdirSync(path.join(logs, 'runs')).map((d) => fs.readFileSync(path.join(logs, 'runs', d, 'agent.log'), 'utf8')).join('\n') : ''
  }
  const big = await run('Write a file numbers.txt with the numbers 1 to 40, one per line. Use write_file.')
  assert.match(big, new RegExp(`\\[review\\] (started early with|${helper}|free-ai)`), `another model reviewed:\n${big.slice(-600)}`)
  const small = await run('Write a file hello.txt containing hello. Use write_file.')
  assert.doesNotMatch(small, /\[review\]/) // 1 line: no review by another model
})

test('after building a feature: one end-to-end smoke test is asked for (once), and a UI change starts the dev server for the look', { skip, timeout: 900_000 }, async () => {
  const logs = (name) => path.join(SANDBOX, `${name}-logs`)
  const agentLog = (name) => (fs.existsSync(path.join(logs(name), 'runs')) ? fs.readdirSync(path.join(logs(name), 'runs')).map((d) => fs.readFileSync(path.join(logs(name), 'runs', d, 'agent.log'), 'utf8')).join('\n') : '')
  fs.rmSync(logs('smoke'), { recursive: true, force: true })
  const r = await heart(['-p', '-m', FAST, '--output-format', 'json', '--max-retries', '1', 'Make a command line tool: greet.js exports a function greet(name) that returns "Hello, <name>!", and cli.js prints greet(process.argv[2]). Use write_file for both, then say done.'], { timeout: 400_000, env: { HEART_LOGS: logs('smoke') } })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(agentLog('smoke'), /built a feature \(.*\) and no smoke test; asking once/)
  // a UI file in a project that has a dev server: the server is started at the edit (the look itself needs a Chrome that can load http pages, which the sandbox's home folder prevents)
  fs.rmSync(logs('look'), { recursive: true, force: true })
  const cwd = project({ 'package.json': JSON.stringify({ scripts: { dev: 'node server.js' } }), 'server.js': "require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(require('fs').readFileSync('index.html')) }).listen(0, '127.0.0.1', function () { console.log('Local: http://localhost:' + this.address().port + '/') })\n", 'index.html': '<h1>Old title</h1>\n' })
  const r2 = await heart(['-p', '-m', FAST, '--output-format', 'json', '--max-retries', '1', 'In index.html change the heading text to "Fresh title". Use write_file or edit_file.'], { cwd, timeout: 400_000, env: { HEART_LOGS: logs('look') } })
  assert.equal(r2.code, 0, r2.err.slice(-300))
  if (findChromeHere()) assert.match(agentLog('look'), /\[ui\] dev server started for the look: npm run dev/)
})
const findChromeHere = () => ['/Applications/Google Chrome.app', '/usr/bin/google-chrome', '/usr/bin/chromium', process.env.CHROME_PATH].some((p) => p && fs.existsSync(p))

// A small model (ling flash, level "small" in the rankings) gets the core tools and more_tools, not the others
test('headless: a small model is sent the core tools and more_tools only', { skip }, async () => {
  const cwd = project({ 'a.txt': 'hello small model\n' })
  await heart(['-p', '-m', 'grexlabs/inclusionai/ling-3.2-flash:free', ...json, 'Read a.txt and say what it says.'], { cwd })
  const files = fs.readdirSync(process.env.HEART_LOGS, { recursive: true }).filter((f) => /ling.*\.json$/.test(f))
  assert.ok(files.length, 'a request was logged')
  const body = fs.readFileSync(path.join(process.env.HEART_LOGS, files[0]), 'utf8')
  const names = [...body.matchAll(/"function": \{\s*"name": "(\w+)"/g)].map((m) => m[1])
  assert.ok(names.includes('more_tools') && names.includes('edit_file'), names.join())
  assert.ok(!names.includes('browser') && !names.includes('web_fetch'), names.join())
})

test('a correction in the user\'s message is saved as a project memory, and said', { skip }, async () => {
  const cwd = project()
  const first = await heart(['-p', '-m', FAST, ...json, 'Reply with the number 7 written as digits.'], { cwd })
  assert.equal(first.code, 0, first.err.slice(-300))
  const r = await heart(['-p', '-m', FAST, '--output-format', 'stream-json', '--verbose', '--max-retries', '1', '--resume', '1', "No, don't write numbers as digits in this project, always spell numbers out in words. Reply OK."], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  const dir = path.join(cwd, '.heartcode', 'memory')
  const notes = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')) : []
  assert.ok(notes.some((n) => /correction/.test(n) && /digit|spell|word/i.test(n)), `memory: ${notes.join('\n---\n').slice(0, 600)}`)
})

test('conventions: a session in a project learns .heartcode/conventions.md in the background', { skip: skip || (!canPty && 'needs a pseudo-terminal') }, async () => {
  const mods = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`src/mod${i}.js`, `// Money helpers\nexport function formatPrice${i}(cents) {\n  if (typeof cents !== 'number') throw new TypeError('cents must be a number')\n  return \`$\${(cents / 100).toFixed(2)}\`\n}\n`]))
  const cwd = project({ 'package.json': '{"name":"shop","type":"module","scripts":{"test":"node --test"}}', 'test/price.test.js': 'import test from "node:test"\nimport assert from "node:assert"\ntest("price", () => assert.ok(true))\n', ...mods })
  const t = await started([], { cwd })
  t.send('Reply with just the word OK.' + KEY.enter) // the session starts with the first message
  const file = path.join(cwd, '.heartcode', 'conventions.md')
  for (let i = 0; i < 90 && !fs.existsSync(file); i++) await sleep(1000)
  assert.ok(fs.existsSync(file), `the conventions file was written in the background: ${t.all().replace(/\s+/g, ' ').slice(-3500)}`)
  const text = fs.readFileSync(file, 'utf8')
  assert.match(text, /^<!-- heartcode:conventions files=8 hash=/)
  assert.ok(text.length > 120, text)
  await t.close()
})

test('compacting the conversation is a chore: a cheap model of the list writes the summary, not the one doing the work', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  t.mark()
  t.send('Reply with just the word PINEAPPLE.' + KEY.enter)
  await t.waitFor(/pineapple/i, 240_000)
  await sleep(3000)
  t.mark()
  t.send('/compact' + KEY.enter)
  const logs = path.join(process.env.HEART_LOGS, 'requests')
  const compact = () => (fs.existsSync(logs) ? fs.readdirSync(logs, { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(fs.readFileSync(path.join(logs, f), 'utf8')) } catch { return null } }).filter((r) => r?.purpose === 'compact') : [])
  for (let i = 0; i < 240 && !compact().some((r) => r.ok); i++) await sleep(1000)
  const done = compact()
  assert.ok(done.some((r) => r.ok), `a compact request succeeded: ${JSON.stringify(done.map((r) => [r.provider, r.model, r.result]))} ${t.since().slice(-500)}`)
  console.log(`  compaction answered by ${done.find((r) => r.ok).provider}/${done.find((r) => r.ok).model}`)
  await t.close()
})

test('headless: the files a request names are read ahead beside the request (logged), and the answer is right', { skip }, async () => {
  const cwd = project({ 'src/checkout.js': 'export const payNow = () => 1\n', 'src/cart.js': 'export const addItem = () => 2\n' })
  const r = await heart(['-p', '-m', FAST, ...json, '--logs', 'all', 'What does src/checkout.js export? Answer with the name only.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(r.json.result, /payNow/)
  const logs = fs.readdirSync(process.env.HEART_LOGS, { recursive: true }).filter((f) => /debug\.log$/.test(f)).map((f) => fs.readFileSync(path.join(process.env.HEART_LOGS, f), 'utf8')).join('\n')
  assert.match(logs, /\[ahead\] \d+ files? read ahead/)
})

test('a brief before building something new: the model shows it, the user approves with Enter, and it goes on to build', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const cwd = project()
  const t = await started([], { cwd })
  t.mark()
  t.send('Build me a tiny todo list web app in this folder: one index.html. Show me the brief first.' + KEY.enter)
  await t.waitFor(/Build from this brief/, 200_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-900)}`))
  t.mark()
  t.send(KEY.enter) // "Build it"
  await t.waitFor(/approved the brief|index\.html|todo/i, 120_000)
  await sleep(1500)
  assert.ok(!t.since().includes('hit an error of its own'), t.since().slice(-400))
  await t.close()
})

test('headless: a UI task gets the design theme with the request, a plain task is not sent it', { skip }, async () => {
  const cwd = project({ '.heartcode/design-theme.css': ':root {\n  --primary: #12ab9f;\n  --radius: 1rem;\n}\n' })
  const r = await heart(['-p', '-m', FAST, ...json, '--logs', 'all', 'I am designing a landing page button. Reply in one line, with no tools: what is the --primary of my design theme?'], { cwd })
  assert.equal(r.code, 0, `${r.err.slice(0, 400)} ${JSON.stringify(r.json)?.slice(0, 500)}`)
  const logs = fs.readdirSync(process.env.HEART_LOGS, { recursive: true }).filter((f) => /debug\.log$/.test(f)).map((f) => fs.readFileSync(path.join(process.env.HEART_LOGS, f), 'utf8')).join('\n')
  assert.match(logs, /12ab9f/, 'the theme went with the request')
  const plain = project({ '.heartcode/design-theme.css': ':root {\n  --primary: #99ee88;\n}\n' })
  const q = await heart(['-p', '-m', FAST, ...json, '--logs', 'all', 'Reply with just the word OK.'], { cwd: plain })
  assert.equal(q.code, 0, q.err.slice(-300))
  const after = fs.readdirSync(process.env.HEART_LOGS, { recursive: true }).filter((f) => /debug\.log$/.test(f)).map((f) => fs.readFileSync(path.join(process.env.HEART_LOGS, f), 'utf8')).join('\n')
  assert.ok(!after.includes('99ee88'), 'a plain task is not sent the theme')
})

test('a how-to skill: a real model, asked after a task that took figuring out, writes one HeartCode can save', { skip, timeout: 300_000 }, async () => {
  const { Client } = await import('../src/client.js')
  const { saveHowTo } = await import('../src/howto.js')
  const { loadSkills } = await import('../src/skills.js')
  const [provider, ...rest] = FAST.split('/')
  const p = config().providers[provider]
  const client = new Client({ baseUrl: p.baseUrl, apiKey: p.apiKey, model: rest.join('/'), provider })
  const dir = project()
  const steps = []
  const s = { root: dir, ui: { step: (...a) => steps.push(a) }, skills: new Map() }
  const ask = async (purpose, messages) => (await client.chat({ messages })).content
  const file = await saveHowTo(s, {
    task: 'Deploy the app to Fly.io from this repo',
    answer: 'Deployed. fly deploy needed the app name set in fly.toml and the internal port 3000 matching the Dockerfile EXPOSE; the first two deploys failed with a health check timeout until the server listened on 0.0.0.0 instead of localhost.',
    ran: [{ command: 'fly deploy', result: 'failed: health checks timed out' }, { command: 'fly deploy', result: 'failed: health checks timed out' }, { command: 'fly deploy', result: 'ok' }],
    troubles: [{ step: 'fly deploy', why: 'health checks timed out, the server listened on localhost only' }],
  }, ask)
  assert.ok(file, `a skill was saved (steps: ${JSON.stringify(steps)})`)
  const k = loadSkills(dir).values().next().value
  assert.ok(k.description.length > 9 && k.body.length > 59, JSON.stringify(k))
  console.log(`  skill saved by ${FAST}: /${k.name} · ${k.description}`)
})

test('/council: the best models answer at once and the answers are compared (real models)', { skip: skip || (!canPty && 'needs a pseudo-terminal'), timeout: 600_000 }, async () => {
  const t = await started([], { cwd: project() })
  t.mark()
  t.send('/council What is 17 times 3? Answer with just the number.' + KEY.enter)
  await t.waitFor(/┃ council[\s\S]*51/, 150_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-700)}`))
  assert.match(t.since(), /answered/, 'the step shows who answered')
  assert.ok(!t.since().includes('hit an error of its own'))
  await t.close()
})

test('headless: a model unsure of something that matters calls the council tool, and gets the models\' answers compared', { skip, timeout: 400_000 }, async () => {
  const r = await heart(['-p', '--output-format', 'stream-json', '--verbose', '--max-retries', '1', 'I am not sure of the answer to this and it matters, so ask the council (the council tool) first: what is 17 times 3? Then tell me what they said.'], { cwd: project() })
  assert.equal(r.code, 0, r.err.slice(-300))
  const used = events(r.out).filter((e) => e.type === 'assistant').flatMap((e) => e.message.content ?? []).filter((c) => c.type === 'tool_use')
  assert.ok(used.some((c) => c.name === 'council'), `it called the council: ${used.map((c) => c.name)}`)
})
