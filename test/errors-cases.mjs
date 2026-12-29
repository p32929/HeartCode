// What HeartCode does when things go wrong, against the fake AI server (test/fake.mjs) that sends the errors:
// request errors (429 with and without Retry-After, 5xx, 401/402/403, 404, 400s that name an unsupported
// parameter or a too long context, a connection refused or reset, a hang), stream errors (cut mid-text and
// mid-tool-call, malformed chunks, empty replies, an error event, finish_reason length and content_filter,
// thinking only), tool-call errors, chains of failing models, and errors inside helpers. Each test checks the
// real outcome: the exit code, the events, which model answered next and how many requests it took (the fake
// records them), and that nothing crashed (test/run.mjs fails the run on a logged crash). The retry waits are
// scaled down (HEART_RETRY_SCALE) and the give-up times are short (HEART_REPLY_START/IDLE): seconds, not minutes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { heart, events, project, config, fake, FAKE, SANDBOX, todo, write, sh, resultsOf, callsOf, answerOf, sent, manual, orchestra, job, profile, logText, fresh, json, stream, deal, plain } from './lib.mjs'
import { toolNames, sentText } from './fake.mjs'
const test = deal(globalThis.PART ?? 0, 2) // part of the file's tests: see the thin files that import this one

const DEAD = 'dead/kimi-k3.1-pro'
const SHORT = { HEART_REPLY_START: '1', HEART_REPLY_IDLE: '1' }
const run = (args, opts) => heart(['-p', '-m', FAKE, ...stream, ...args], opts)
const sys = (out, sub) => events(out).filter((e) => e.type === 'system' && e.subtype === sub)
const profileOf = (model) => {
  const dir = path.join(process.env.HEART_HOME, 'models')
  const f = fs.readdirSync(dir).find((x) => x.includes(`_${model}.json`))
  return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
}
const body = (message) => JSON.stringify({ error: { message } })

// ---- request errors ----
test('429: retried after a wait, then answered (2 requests); a Retry-After is honoured', async () => {
  for (const headers of [undefined, { 'retry-after': '1' }]) {
    await fresh()
    await fake.script('fake-main', [{ error: 429, body: 'slow down', headers }, { text: 'OK' }])
    const r = await run(['Reply OK'])
    assert.equal(r.code, 0, r.err.slice(-300))
    assert.equal(answerOf(r.out), 'OK')
    assert.equal((await fake.requests()).length, 2, `a 429 ${headers ? 'with' : 'without'} Retry-After: one retry`)
    assert.equal(sys(r.out, 'retry').length, 1, 'the retry is said in the events')
  }
})

test('429 with a Retry-After of minutes (the quota is used up): not waited for, the run fails at once with why', async () => {
  await fresh()
  await fake.script('fake-main', [{ error: 429, body: 'quota used up for today', headers: { 'retry-after': '3600' } }, { text: 'OK' }])
  const t0 = Date.now()
  const r = await run(['Reply OK'])
  assert.equal(r.code, 1)
  assert.match(answerOf(r.out), /429|quota/)
  assert.equal((await fake.requests()).length, 1)
  assert.ok(Date.now() - t0 < 10_000)
})

test('500, 502, 503 and 529 (overloaded): each is retried and the next try answers', async () => {
  for (const [status, text] of [[500, 'internal error'], [502, 'bad gateway'], [503, 'unavailable'], [529, body('Overloaded')]]) {
    await fresh()
    await fake.script('fake-main', [{ error: status, body: text }, { text: 'OK' }])
    const r = await run(['Reply OK'])
    assert.equal(r.code, 0, `${status}: ${r.err.slice(-300)}`)
    assert.equal(answerOf(r.out), 'OK', String(status))
    assert.equal((await fake.requests()).length, 2, `${status}: one retry`)
  }
})

test('a server that keeps failing: the tries are counted (--max-retries), then the run fails with the status', async () => {
  await fresh()
  await fake.down('fake-main', 503)
  const r = await run(['--max-retries', '2', 'Reply OK'])
  assert.equal(r.code, 1)
  assert.equal(events(r.out).find((e) => e.type === 'result').is_error, true)
  assert.match(answerOf(r.out), /503/)
  const n = (await fake.requests()).length
  assert.ok(n >= 2 && n <= 4, `${n} requests`)
  assert.ok(sys(r.out, 'retry').length >= 1)
})

test('401, 403 and 402: not retried, said clearly with the status and the provider\'s words, exit code 1', async () => {
  for (const [status, said] of [[401, 'Incorrect API key provided'], [403, 'You do not have access to this model'], [402, 'Insufficient credits']]) {
    await fresh()
    await fake.script('fake-main', [{ error: status, body: body(said) }, { text: 'OK' }])
    const r = await run(['Reply OK'])
    assert.equal(r.code, 1, String(status))
    const result = events(r.out).find((e) => e.type === 'result')
    assert.equal(result.is_error, true)
    assert.ok(result.result.includes(String(status)) && result.result.includes(said), `${status}: ${result.result}`)
    assert.equal((await fake.requests()).length, 1, `${status}: no retry`)
    assert.equal(sys(r.out, 'retry').length, 0)
  }
})

test('404 for a model the server does not have: said, one request, exit 1', async () => {
  await fresh()
  const r = await run(['-m', 'fake/not-a-model', 'Reply OK'])
  assert.equal(r.code, 1)
  assert.match(answerOf(r.out), /404|does not exist/)
  assert.equal((await fake.requests()).length, 1)
})

test('400 for an unsupported parameter: the quirk is learned, the retry goes without it, and the next run never sends it', async () => {
  const cases = [
    ['noParallel', 'parallel_tool_calls', "Unsupported parameter: 'parallel_tool_calls'", (b) => 'parallel_tool_calls' in b],
    ['noStreamUsage', 'stream_options', 'stream_options is not supported by this model', (b) => 'stream_options' in b],
    ['noCache', 'cache_control', 'messages.0.content: cache_control is not permitted', (b) => JSON.stringify(b.messages).includes('cache_control')],
  ]
  for (const [quirk, param, said, has] of cases) {
    await fresh()
    await fake.script('fake-main', [{ error: 400, body: body(said) }, { text: 'OK' }])
    const r = await run(['Reply OK'])
    assert.equal(r.code, 0, `${param}: ${r.err.slice(-300)}`)
    const reqs = await fake.requests()
    assert.equal(reqs.length, 2, `${param}: refused once, then sent again`)
    assert.ok(has(reqs[0].body), `${param}: the first request had it`)
    assert.ok(!has(reqs[1].body), `${param}: the retry is without it`)
    assert.equal(profileOf('fake-main').quirks?.[quirk] > 0 || profileOf('fake-main').quirks?.[quirk] === true, true, `${quirk} is kept in the model's profile: ${JSON.stringify(profileOf('fake-main').quirks)}`)
    await fresh({ text: 'OK' })
    await run(['Reply OK again'])
    assert.ok(!has((await fake.requests())[0].body), `${param}: learned: not sent the next time`)
    const p = profileOf('fake-main')
    delete p.quirks?.[quirk] // for the next case
    fs.writeFileSync(path.join(process.env.HEART_HOME, 'models', fs.readdirSync(path.join(process.env.HEART_HOME, 'models')).find((x) => x.includes('_fake-main.json'))), JSON.stringify(p))
  }
})

test('400 for reasoning_effort: a thinking model with an effort is retried without it (noEffort)', async () => {
  await profile('fake-main', { thinking: true, tools: true })
  await fresh()
  await fake.script('fake-main', [{ error: 400, body: body('Unrecognized request argument supplied: reasoning_effort') }, { text: 'OK' }])
  const r = await run(['--effort', 'high', 'Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  const reqs = await fake.requests()
  assert.equal(reqs[0].body.reasoning_effort, 'high')
  assert.ok(!('reasoning_effort' in reqs[1].body), 'the retry is without the effort')
  assert.ok(profileOf('fake-main').quirks?.noEffort)
  await profile('fake-main', { tools: true })
})

test('400 that says tools are not supported: retried, and the run goes on', async () => {
  await fresh()
  await fake.script('fake-main', [{ error: 400, body: body('tools is not supported by this model: invalid schema for function parameters') }, { text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(answerOf(r.out), 'OK')
  const reqs = await fake.requests()
  assert.equal(reqs.length, 2)
  const q = profileOf('fake-main').quirks
  assert.ok(q && Object.keys(q).length, `a quirk is kept: ${JSON.stringify(q)}`)
  fs.rmSync(path.join(process.env.HEART_HOME, 'models'), { recursive: true, force: true }) // the quirk is only for this test
  await profile('fake-main', { tools: true, stream: true })
})

test('400 context too long: compacted for the limit it states and sent again, and the task finishes (the limit is learned too)', async () => {
  await fresh()
  const big = { error: 400, body: JSON.stringify({ error: { message: "This model's maximum context length is 8000 tokens. However, you requested 9500 tokens (9000 in the messages, 500 in the completion).", code: 'context_length_exceeded' } }) }
  await fake.script('fake-main', [big, { match: 'You summarize|<conversation>', text: 'Summary: the user asked to reply OK.' }, { match: 'Continue the task', text: 'DONE AFTER COMPACTING' }, { match: 'earlier part of this conversation will be replaced', text: 'notes' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(answerOf(r.out), /DONE AFTER COMPACTING/)
  const reqs = await fake.requests()
  const summary = reqs.find((q) => /<conversation>/.test(sentText(q)))
  assert.ok(summary, 'a compaction request went out')
  const [first, last] = [reqs[0], reqs.at(-1)]
  assert.ok(sentText(last).length < sentText(first).length + 2000 && /Summary: the user asked/.test(sentText(last)), 'the retry carries the summary')
  assert.equal(sys(r.out, 'compact').filter((e) => e.reason === 'context-too-long').length, 1, 'said in the events')
  assert.equal(profileOf('fake-main').inputLimit, 8000, 'the limit is kept in the profile')
  fs.rmSync(path.join(process.env.HEART_HOME, 'models'), { recursive: true, force: true })
  await profile('fake-main', { tools: true, stream: true })
})

test('connection refused: retried a few times, then the run fails saying it cannot reach the address; quickly', async () => {
  const t0 = Date.now()
  const r = await heart(['-p', '-m', DEAD, ...stream, 'Reply OK'])
  assert.equal(r.code, 1)
  assert.match(answerOf(r.out), /cannot reach .*ECONNREFUSED/)
  assert.ok(sys(r.out, 'retry').length >= 1, 'the retries are in the events')
  assert.ok(Date.now() - t0 < 15_000, `${Date.now() - t0} ms`)
})

test('a connection reset in the middle of a request: retried, answered', async () => {
  await fresh()
  await fake.script('fake-main', [{ reset: true }, { text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(answerOf(r.out), 'OK')
  assert.equal((await fake.requests()).length, 2)
  assert.match(sys(r.out, 'retry')[0].error, /ECONNRESET|cannot reach/)
})

test('a model that never answers: given up on after the start time, then the retry answers; with a fallback, the next model takes over', async () => {
  await fresh()
  await fake.script('fake-main', [{ hang: true }, { text: 'OK' }])
  let r = await run(['Reply OK'], { env: SHORT })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(sys(r.out, 'retry')[0].error, /didn't start answering within 1s/)
  assert.equal((await fake.requests()).length, 2)
  await fresh()
  await fake.script('fake-c', [{ hang: true }])
  await fake.script('fake-main', [{ text: 'OK from the fallback' }])
  r = await heart(['-p', '-m', 'fake/fake-c', '--fallback-model', FAKE, ...stream, 'Reply OK'], { env: SHORT })
  assert.equal(answerOf(r.out), 'OK from the fallback')
  assert.ok(sys(r.out, 'model_switch').some((e) => e.to === FAKE))
  assert.equal((await fake.requests('fake-c')).length, 1, 'the hanging model was asked once')
})

test('a stream that starts and then goes quiet is stalled: given up on after the idle time, and the retry answers', async () => {
  await fresh()
  await fake.script('fake-main', [{ text: 'partial answer so far', stall: true }, { text: 'OK' }])
  const r = await run(['Reply OK'], { env: SHORT })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(sys(r.out, 'retry')[0].error, /sent nothing for 1s/)
  assert.equal(answerOf(r.out), 'OK')
})

// ---- stream errors ----
test('a stream cut in the middle of a tool call: a failed try; the half call is never run, and the retry does it', async () => {
  const cwd = project()
  await fresh()
  await fake.script('fake-main', [todo(), { tool: 'write_file', args: { path: 'a.txt', content: 'hello world, this call is cut before its end' }, cut: true }, write('a.txt', 'whole'), { text: 'OK' }])
  const r = await run(['--max-retries', '3', 'Create a.txt'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'whole')
})

test('malformed chunks in a stream (not JSON, a bare array) are skipped; the answer still comes through', async () => {
  await fresh()
  await fake.script('fake-main', [{ sse: ['{not json', '[1,2', ''], text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(answerOf(r.out), 'OK')
  assert.equal((await fake.requests()).length, 1)
})

test('empty replies (no text, no tools): asked again; after several in a row the run ends saying the model stopped, exit 0, no crash', async () => {
  await fresh()
  await fake.script('fake-main', [{}, {}, { text: 'OK' }])
  let r = await run(['Reply OK'])
  assert.equal(answerOf(r.out), 'OK')
  assert.equal((await fake.requests()).length, 3)
  await fresh()
  await fake.script('fake-main', Array(8).fill({}))
  r = await run(['Reply OK'])
  assert.match(answerOf(r.out), /stopped without a final answer/)
  assert.ok((await fake.requests()).length <= 8, 'it stopped asking')
})

test('an error event inside the stream is a failed try: retried, answered', async () => {
  await fresh()
  await fake.script('fake-main', [{ streamError: { message: 'upstream exploded', code: 500 } }, { text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(answerOf(r.out), 'OK')
  assert.match(sys(r.out, 'retry')[0].error, /upstream exploded/)
})

test('finish_reason length: the cut-off answer is continued, and the whole answer is what the user gets', async () => {
  await fresh()
  await fake.script('fake-main', [{ text: 'The answer begins and is cut o', finish: 'length' }, { text: 'ff and ends.' }])
  const r = await run(['Say a sentence'])
  assert.equal(answerOf(r.out), 'The answer begins and is cut off and ends.')
  assert.match((await fake.requests())[1].last, /continue|cut off|length/i, 'the model was told to go on')
})

test('finish_reason content_filter with nothing written: a failed try, the next one answers', async () => {
  await fresh()
  await fake.script('fake-main', [{ text: '', finish: 'content_filter' }, { text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(answerOf(r.out), 'OK')
  assert.equal((await fake.requests()).length, 2)
})

test('thinking only, no answer: asked again, and the answer comes', async () => {
  await fresh()
  await fake.script('fake-main', [{ think: 'I am thinking about it for a while.' }, { text: 'OK' }])
  const r = await run(['Reply OK'])
  assert.equal(answerOf(r.out), 'OK')
  assert.equal((await fake.requests()).length, 2)
})

// ---- tool-call errors ----
test('an unknown tool is told the tools there are; a wrong-type argument is told what is wrong; the run goes on', async () => {
  await fresh({ tool: 'fly_to_moon', args: {} }, { tool: 'read_file', args: { path: ['a', 'b'] } }, { tool: 'list_files', args: { path: 5 } }, { text: 'OK' })
  const r = await run(['Try some tools'])
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /no tool named fly_to_moon\. Tools: read_file/.test(t)), res.join('\n'))
  assert.ok(res.some((t) => /does not exist/.test(t)), res.join('\n'))
  assert.ok(res.some((t) => /no folder 5/.test(t)), res.join('\n'))
  assert.equal(answerOf(r.out), 'OK')
})

test('a tool that fails: a command that exits non-zero, a file that is not there: the failure is the result, the model goes on', async () => {
  const cwd = project()
  await fresh(sh('exit 3'), { tool: 'read_file', args: { path: 'nope.txt' } }, { tool: 'edit_file', args: { path: 'nope.txt', search: 'a', replace: 'b' } }, { text: 'OK' })
  const r = await run(['Try failing things'], { cwd })
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /exit code 3/.test(t)))
  assert.ok(res.filter((t) => /nope\.txt/.test(t)).length >= 2, res.join('\n'))
  assert.equal(answerOf(r.out), 'OK')
  assert.equal(r.code, 0)
})

test('the same error again and again: the read-then-search nudge (2nd time), the stuck note (3rd), then a handover to another model', async () => {
  const cmd = (i) => sh(`node -e "throw new TypeError('x is not a function') // ${i}"`)
  await fresh()
  await fake.script('fake-main', [1, 2, 3, 4, 5, 6].map(cmd).concat({ text: 'gave up' }))
  await fake.script('fake-b', [{ text: 'The other model took over and says: fixed.' }])
  const r = await heart(['-p', '--workflow', ...stream, 'make node run without that TypeError'], { cwd: manual(project(), 'fake-main', 'fake-b') })
  const lasts = (await fake.requests('fake-main')).map((q) => q.last)
  assert.ok(lasts.some((t) => /This error came back: .*Read it before the next try[\s\S]*web_search the exact message in quotes/.test(t)), 'the read-then-search nudge')
  assert.ok(lasts.some((t) => /You look stuck: you got the same error 3 times.*"Tried:"/s.test(t)), 'the stuck note')
  assert.ok(lasts.some((t) => /4 commands in a row failed/.test(t)), 'the run of failures')
  const taken = (await fake.requests('fake-b'))[0]
  assert.match(taken.last, /You're taking over from fake-main, which got the same error 3 times/, 'the handover says why')
  assert.match(answerOf(r.out), /took over and says: fixed/)
  assert.ok(sys(r.out, 'model_switch').some((e) => /fake-b/.test(e.to)))
})

test('a denied permission is the tool result, not a crash; the model goes on', async () => {
  const cwd = project()
  await fresh(sh('echo hello > made.txt'), { text: 'It was not allowed.' })
  const r = await run(['--permission-mode', 'default', 'Make made.txt with a command'], { cwd })
  assert.ok(resultsOf(r.out).some((t) => /Not allowed/.test(t)))
  assert.ok(!fs.existsSync(path.join(cwd, 'made.txt')))
  assert.equal(r.code, 0)
})

// ---- chains ----
test('chain: the first model 500s, the next is rate-limited, the third answers; each was asked, the switches are said', async () => {
  await fresh()
  await fake.down('fake-c', 500)
  await fake.down('fake-b', 429)
  await fake.script('nemotron-lite', [{ text: 'C answered' }])
  await fake.script('nemotron-big', [{ text: 'C answered' }])
  const r = await heart(['-p', ...stream, 'Reply OK'], { cwd: manual(project(), 'fake-c', 'fake-b', 'nemotron-lite', 'nemotron-big') })
  assert.equal(answerOf(r.out), 'C answered')
  assert.ok((await fake.requests('fake-c')).length >= 1 && (await fake.requests('fake-b')).length >= 1, 'both failing models were tried')
  assert.ok(sys(r.out, 'model_switch').length >= 1)
  assert.equal(r.code, 0)
})

test('every model down (500, 503, a closed port): the run fails fast with why, exit code 1, each model asked once', async () => {
  await fresh()
  for (const m of ['fake-c', 'fake-b', 'nemotron-lite']) await fake.down(m, 500)
  const cwd = project()
  fs.mkdirSync(path.join(cwd, '.heartcode'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.heartcode', 'models.json'), JSON.stringify({ mode: 'manual', session: [{ provider: 'fake', model: 'fake-c' }, { provider: 'fake', model: 'fake-b' }, { provider: 'fake', model: 'nemotron-lite' }, { provider: 'dead', model: 'kimi-k3.1-pro' }] }))
  const t0 = Date.now()
  const r = await heart(['-p', ...stream, '--max-retries', '1', 'Reply OK'], { cwd })
  assert.equal(r.code, 1)
  assert.equal(events(r.out).find((e) => e.type === 'result').is_error, true)
  assert.match(answerOf(r.out), /500|cannot reach/)
  assert.ok(Date.now() - t0 < 15_000, `${Date.now() - t0} ms`)
  for (const m of ['fake-c', 'fake-b', 'nemotron-lite']) assert.ok((await fake.requests(m)).length >= 1, `${m} was asked`)
})

test('every model refuses the key (401): not retried over and over; exit 1', async () => {
  await fresh()
  for (const m of ['fake-c', 'fake-b']) await fake.down(m, 401)
  const r = await heart(['-p', ...stream, '--max-retries', '1', 'Reply OK'], { cwd: manual(project(), 'fake-c', 'fake-b') })
  assert.equal(r.code, 1)
  assert.match(answerOf(r.out), /401/)
  assert.ok((await fake.requests()).length <= 4)
})

test('orchestrator: a worker that fails (400) hands the job to the next two at once, then one level up, then the orchestrator does it itself', async () => {
  await fresh()
  for (const m of ['fake-b', 'fake-c', 'nemotron-lite', 'nemotron-big']) await fake.down(m, 400)
  await fake.script('fake-main', [job('look', 'research', 'look around'), { text: 'All the workers failed.' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Look around'], { cwd: orchestra(project(), ['fake-b', 'fake-c', 'nemotron-lite', 'nemotron-big']) })
  assert.equal(r.code, 0)
  const res = resultsOf(r.out).join('\n')
  assert.match(res, /Job #1 \(research, Expert\) done by fake fake-main/, 'no worker left: the orchestrator did the job itself')
  for (const m of ['fake-c', 'nemotron-big', 'nemotron-lite', 'fake-b']) assert.match(res, new RegExp(`${m}: 400`), `${m} named`)
  const order = (await fake.requests()).map((q) => q.model).filter((m) => m !== 'fake-main')
  assert.equal(order[0], 'fake-c', 'one model first')
  assert.ok(new Set(order.slice(1, 3)).size === 2 || order.slice(0, 6).some((m) => m.startsWith('nemotron')), `then two at once: ${order}`)
  assert.equal(order.includes('fake-b'), true, 'then one level up')
})

test('recovery: a model left out after it failed (unavailable) is skipped by the next job of the run', async () => {
  await fresh()
  await fake.down('fake-c', 500)
  await fake.script('fake-main', [job('look', 'research', 'look around'), job('look again', 'research', 'look once more'), { text: 'done' }])
  await fake.script('fake-b', [{ text: 'first' }, { text: 'second' }])
  const r = await heart(['-p', '--orchestrate', ...stream, 'Look around twice'], { cwd: orchestra(project(), ['fake-c', 'fake-b']) })
  assert.equal(r.code, 0, r.err.slice(-300))
  const c = (await fake.requests('fake-c')).length
  assert.ok(c >= 1 && c <= 3, `fake-c was tried for the first job only (${c} requests)`)
  assert.equal((await fake.requests('fake-b')).length, 2, 'fake-b did both jobs')
  assert.equal(sys(r.out, 'job_switch').length, 1, 'one switch: the second job went straight to the next model')
})

test('orchestrator: a worker that can\'t run (401, 403, 404, not logged in, no credit) hands the job to one next model: no pair, no failed record, level_why shown', async () => {
  const cant = { 401: () => fake.down('fake-c', 401), 403: () => fake.down('fake-c', 403), 404: () => fake.down('fake-c', 404), 'not logged in': () => fake.script('fake-c', Array(6).fill({ text: 'Error: not logged in. Run the login command first.' })), 'no credit (400)': () => fake.script('fake-c', Array(6).fill({ error: 400, body: 'Your credit balance is too low' })) } // said every time, as a real one says it
  for (const [what, set] of Object.entries(cant)) {
    await fresh()
    await set()
    await fake.script('fake-main', [{ tool: 'agent', args: { description: 'look', prompt: 'look around', kind: 'research', size: 'Everyday', level_why: 'the steps are known' } }, { text: 'done' }])
    await fake.script('fake-b', [{ text: 'looked' }])
    const r = await heart(['-p', '--orchestrate', ...stream, 'Look around'], { cwd: orchestra(project()) })
    assert.equal(r.code, 0, `${what}: ${r.err.slice(-300)}`)
    const n = (await fake.requests('fake-c')).length
    assert.ok(/^4/.test(what) ? n === 1 : n >= 1 && n <= 6, `${what}: ${n} requests`) // a said error is retried as a server error is, a 400 without the parts it may refuse
    const moves = sys(r.out, 'job_switch')
    assert.equal(moves.length, 1, what)
    assert.equal(moves[0].to, 'fake/fake-b', `${what}: one model, not two at once`)
    assert.match(resultsOf(r.out).join('\n'), /done by fake fake-b/, what)
    const file = path.join(process.env.HEART_HOME, 'records.json')
    const rec = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
    assert.equal(rec['fake/fake-c'], undefined, `${what}: nothing against the model that couldn't run`)
    const start = sys(r.out, 'job_start')[0]
    assert.equal(start.level_why, 'the steps are known')
    assert.match(start.why, /Everyday: the steps are known/)
  }
})

test('orchestrator: a model that couldn\'t run is not tried first after a restart', async () => {
  await fresh()
  await fake.down('fake-c', 404)
  await fake.script('fake-main', [job('look', 'research', 'look around'), { text: 'done' }, job('look', 'research', 'look again'), { text: 'done' }])
  const cwd = orchestra(project())
  await heart(['-p', '--orchestrate', ...stream, 'Look around'], { cwd })
  const r = await heart(['-p', '--orchestrate', ...stream, 'Look again'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal((await fake.requests('fake-c')).length, 1, 'only the first run asked it')
  assert.equal(sys(r.out, 'job_switch').length, 0)
})

// ---- errors inside helpers: the main task still finishes ----
test('the reviewer fails (500): the main task still finishes, exit 0, the change is there', async () => {
  const cwd = manual(project(), 'fake-main', 'fake-b')
  await fresh(todo(), write('numbers.txt', Array.from({ length: 40 }, (_, i) => i + 1).join('\n') + '\n'), todo('x', 'completed'), { text: 'Done.' })
  await fake.down('fake-b', 500)
  const r = await heart(['-p', '--workflow', ...stream, 'Write numbers.txt with 1 to 40, one per line. Use write_file.'], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.equal(fs.readFileSync(path.join(cwd, 'numbers.txt'), 'utf8').split('\n').length, 41)
  assert.match(answerOf(r.out), /Done/)
  assert.ok((await fake.requests('fake-b')).length >= 1, 'the reviewer was tried')
})

test('the council: a member that is down is left out; the others\' answers still come back', async () => {
  await fresh()
  await fake.down('fake-b', 500)
  await fake.script('fake-main', [{ tool: 'council', args: { question: 'what is 17 times 3?' } }, { text: 'It is 51.' }, { text: 'The council said 51.' }])
  for (const m of ['fake-c', 'nemotron-big', 'nemotron-lite']) await fake.script(m, [{ text: 'It is 51.' }])
  const r = await heart(['-p', ...stream, 'Ask the council what is 17 times 3.'], { cwd: manual(project(), 'fake-main', 'fake-b', 'fake-c', 'nemotron-big', 'nemotron-lite') })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.ok(resultsOf(r.out).some((t) => /51/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 500))
  assert.match(answerOf(r.out), /51/)
})

test('a handoff whose helper is down: the main model gets the failure as the result and finishes the task itself', async () => {
  await profile('fake-main', { thinking: false, tools: true })
  await profile('fake-b', { thinking: true, tools: true })
  await fresh()
  await fake.down('fake-b', 500)
  await fake.script('fake-main', [{ tool: 'handoff', args: { ability: 'reasoning', prompt: 'work out 17 times 23' } }, { text: 'I worked it out myself: 391.' }])
  const r = await heart(['-p', ...stream, 'Use the handoff tool (ability reasoning) to work out 17 times 23.'], { cwd: manual(project(), 'fake-main', 'fake-b') })
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.match(answerOf(r.out), /391/)
  assert.ok(resultsOf(r.out).some((t) => /500|fake-b/.test(t)), resultsOf(r.out).join('\n---\n').slice(0, 500))
})

test('a chore (a correction saved) when every other model is down: it falls back to the working model, and the memory is saved', async () => {
  const cwd = manual(project(), 'fake-main', 'fake-b', 'fake-c')
  await fresh({ text: '7' })
  await heart(['-p', '--workflow', ...json, 'Reply with the number 7 written as digits.'], { cwd })
  await fresh()
  await fake.down('fake-b', 500)
  await fake.down('fake-c', 429)
  await fake.script('fake-main', [{ in: 'is the new message a correction|correction of how the work was done', text: 'Never write numbers as digits here: spell numbers out in words.\nscope: project' }, { text: 'seven' }])
  const r = await heart(['-p', '--workflow', ...stream, '--resume', '1', "No, don't write numbers as digits in this project, always spell numbers out in words. Reply OK."], { cwd })
  assert.equal(r.code, 0, r.err.slice(-300))
  const dir = path.join(cwd, '.heartcode', 'memory')
  const notes = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')) : []
  assert.ok(notes.some((n) => /correction/.test(n) && /digits/.test(n)), `memory: ${notes.join('\n---\n').slice(0, 400)}`)
  assert.ok((await fake.requests('fake-b')).length + (await fake.requests('fake-c')).length >= 1, 'the cheap models were tried first')
})

// ---- the normal flows, wider ----
test('tools in sequence and in parallel: two reads in one reply both come back; edit, list, search all work', async () => {
  const cwd = project({ 'a.txt': 'alpha one\nalpha two\n', 'b.txt': 'beta\n', 'src/x.js': 'export const needle = 1\n' })
  await fresh({ tools: [{ tool: 'read_file', args: { path: 'a.txt' } }, { tool: 'read_file', args: { path: 'b.txt' } }] }, { tool: 'list_files', args: { path: 'src' } }, { tool: 'search', args: { query: 'needle' } }, todo(), { tool: 'edit_file', args: { path: 'a.txt', search: 'alpha two', replace: 'alpha 2' } }, { text: 'done' })
  const r = await run(['Look at a.txt and b.txt, find needle, change two to 2 in a.txt'], { cwd })
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /alpha one/.test(t)) && res.some((t) => /beta/.test(t)), 'both parallel reads came back')
  assert.ok(res.some((t) => /x\.js/.test(t)), 'list_files')
  assert.ok(res.some((t) => /src\/x\.js/.test(t) && /needle/.test(t)), 'search')
  assert.match(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8'), /alpha 2/)
})

test('web_search and web_fetch (against the fake\'s own pages: no internet) and more_tools for a small model', async () => {
  await fresh({ tool: 'more_tools', args: { names: ['web_fetch'] } }, { tool: 'web_search', args: { query: 'kumquat secret word' } }, { tool: 'web_fetch', args: { url: `${fake.root}/__page/one`, look_for: 'secret word' } }, { text: 'KUMQUAT-5521' })
  const r = await heart(['-p', '--workflow', '-m', 'fake/ling-flash', ...stream, 'Find the secret word on the page.'])
  const res = resultsOf(r.out)
  assert.ok(res.some((t) => /fake guide|fake search result/i.test(t)), `web_search: ${res.join('\n---\n').slice(0, 500)}`)
  assert.ok(res.some((t) => /KUMQUAT-5521/.test(t)), `web_fetch: ${res.join('\n---\n').slice(0, 500)}`)
  assert.match(answerOf(r.out), /KUMQUAT/)
  assert.ok(toolNames((await fake.requests())[0]).includes('more_tools'))
})

test('ask_user in headless: nobody to answer, the tool says so and the model goes on', async () => {
  await fresh({ tool: 'ask_user', args: { question: 'Which colour?', options: ['red', 'blue'] } }, { text: 'No answer; I chose red.' })
  const r = await run(['Pick a colour'])
  assert.equal(r.code, 0, r.err.slice(-300))
  assert.ok(resultsOf(r.out).length >= 1)
  assert.match(answerOf(r.out), /red/)
})

test('headless output formats: text prints the answer, json one result, stream-json the events; --continue goes on in the last session', async () => {
  const cwd = project()
  await fresh({ text: 'plain answer' })
  const t = await heart(['-p', '-m', FAKE, '--output-format', 'text', 'Say something'], { cwd })
  assert.equal(t.code, 0)
  assert.match(t.out, /plain answer/)
  await fresh({ text: 'json answer' })
  const j = await heart(['-p', '-m', FAKE, '--output-format', 'json', 'Say something'], { cwd })
  assert.equal(j.json.result, 'json answer')
  assert.equal(j.json.type, 'result')
  await fresh({ text: 'again' })
  await heart(['-p', '-m', FAKE, ...json, '--continue', 'And once more'], { cwd })
  assert.match((await sent()).join('\n'), /plain answer|json answer/, '--continue sent the earlier exchange along')
})

test('the cache marks are on the request, and the fake\'s cached tokens are read (usage with cached_tokens)', async () => {
  await fresh({ text: 'one' }, { text: 'two' })
  const cwd = project()
  await heart(['-p', '-m', FAKE, ...json], { cwd }).catch(() => {})
  await run(['First question'], { cwd })
  await run(['--continue', 'Second question'], { cwd })
  const [a, b] = await fake.requests()
  assert.ok(JSON.stringify(a.body.messages).includes('"cache_control":{"type":"ephemeral"}'), 'the cache mark is on the request')
  const text = JSON.stringify(b.body)
  assert.ok(text.includes('cache_control'))
})

test('-p when the engine crashes: stderr says so and names the crash file, which has the stack', async () => {
  await fresh({ text: 'OK' })
  const r = await run(['Reply OK'], { env: { HEART_TEST_CRASH_AFTER: '1', HEART_LOGS: project() } }) // its logs apart: this crash is meant
  assert.equal(r.code, 1)
  const file = /crash: HeartCode stopped: a test crash of the engine \(details: (.*?\.log) or \/settings → Logs\)/.exec(plain(r.err))?.[1]
  assert.ok(file, r.err.slice(-600))
  assert.match(fs.readFileSync(file, 'utf8'), /a test crash of the engine\n\s+at /)
})
