// Speed baseline: what HeartCode itself adds in time, measured for real and printed. A test fails only on a
// clear regression: the limits are several times the numbers measured when this was written (the
// "was" figures), so a slow machine or a busy moment doesn't fail it. Run: npm test -- --only speed
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project, heart, started, tui, bigSession, sleep, canPty, REPO, SANDBOX, fake, FAKE } from './lib.mjs'

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const ms = (f) => {
  const t = performance.now()
  const r = f()
  return r instanceof Promise ? r.then(() => performance.now() - t) : performance.now() - t
}
const show = (what, n, limit) => console.log(`  SPEED ${what}: ${n.toFixed(1)} ms (fails above ${limit} ms)`)

test('speed: the system prompt on this repo (repo map, check commands, docs rules, all parts)', async () => {
  const { systemParts } = await import('../src/agent.js')
  const s = { workflow: true, root: REPO.replace(/[\\/]+$/, ''), strat: { context: 131072 }, ui: {}, client: { provider: 'p', baseUrl: '', model: 'm' } }
  const cold = ms(() => systemParts(s)) // the first build of a session: the repo map is built beside it, not waited for
  await sleep(500) // the map is ready
  assert.ok(systemParts(s).some(([name]) => name === 'project map'), 'the project map was built in the background')
  const warm = []
  for (let i = 0; i < 20; i++) warm.push(ms(() => systemParts(s))) // a later build (each step checks the prompt is unchanged)
  const chars = systemParts(s).reduce((n, [, t]) => n + t.length, 0)
  console.log(`  SPEED system prompt: ${chars} characters`)
  show('system prompt, first build', cold, LIMIT.promptCold)
  show('system prompt, a later build (median of 20)', median(warm), LIMIT.promptWarm)
  assert.ok(cold < LIMIT.promptCold, `first build ${cold.toFixed(0)} ms`)
  assert.ok(median(warm) < LIMIT.promptWarm, `later build ${median(warm).toFixed(0)} ms`)
})

test('speed: the checks after an edit (parse check, docs import scan)', async () => {
  const { syntaxError } = await import('../src/syntax.js')
  const { importsOf } = await import('../src/docs.js')
  const text = fs.readFileSync(path.join(REPO, 'src', 'agent.js'), 'utf8') // a big real file: 2300 lines
  const scan = []
  for (let i = 0; i < 20; i++) scan.push(ms(() => importsOf('src/agent.js', text)))
  const parse = []
  for (let i = 0; i < 5; i++) parse.push(await ms(() => syntaxError('src/agent.js', text)))
  const json = await ms(() => syntaxError('package.json', fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')))
  show('docs import scan of a 2300-line file (median of 20)', median(scan), LIMIT.scan)
  show('parse check of a 2300-line .js file (median of 5; starts node --check)', median(parse), LIMIT.parse)
  show('parse check of package.json', json, LIMIT.json)
  assert.ok(median(scan) < LIMIT.scan, `scan ${median(scan).toFixed(0)} ms`)
  assert.ok(median(parse) < LIMIT.parse, `parse ${median(parse).toFixed(0)} ms`)
  assert.ok(json < LIMIT.json, `json ${json.toFixed(0)} ms`)
})

test('speed: the checks Batch C adds to an edit (new-function scan, similar names) and to "done" (the diff\'s leftovers)', async () => {
  const { newFunctions, similarHelper, cleanupFindings } = await import('../src/checks.js')
  const { repoMap } = await import('../src/repomap.js')
  const text = fs.readFileSync(path.join(REPO, 'src', 'agent.js'), 'utf8')
  repoMap(REPO, 8000) // the map's names (built beside the work in a real session)
  const scan = []
  const similar = []
  for (let i = 0; i < 10; i++) {
    scan.push(ms(() => newFunctions('src/agent.js', text, `${text}\nfunction brandNewThing() {}\n`)))
    similar.push(ms(() => similarHelper(REPO, 'src/zz.js', ['parseSomeThingNew'])))
  }
  const left = ms(() => cleanupFindings(REPO, { 'src/agent.js': text.slice(0, text.length - 5000) }, 'x', ['src/agent.js']))
  show('new-function scan of a 2300-line file (median of 10)', median(scan), LIMIT.newFns)
  show('similar-name check against the map (median of 10)', median(similar), LIMIT.similar)
  show('the diff\'s leftovers check', left, LIMIT.leftovers)
  assert.ok(median(scan) < LIMIT.newFns && median(similar) < LIMIT.similar && left < LIMIT.leftovers)
})

test('speed: Batch D, the stuck watch on a tool result (a guard step, with edits and errors)', async () => {
  const { newGuard } = await import('../src/agent.js')
  const g = newGuard()
  const runs = []
  for (let i = 0; i < 200; i++) runs.push(ms(() => (g.after('edit_file', { path: 'a.js', search: `a${i}`, replace: `b${i}` }, 'edited'), g.after('run_command', { command: 'npm test' }, `exit code 1\nError: failure ${i}`))))
  show('stuck watch, an edit and a failed command (median of 200)', median(runs), LIMIT.guard)
  assert.ok(median(runs) < LIMIT.guard)
})

test('speed: Batch D, the tool list for a small model (more_tools) and a big one, built every step', async () => {
  const { toolsFor } = await import('../src/tools.js')
  const mk = (model) => ({ workflow: true, root: REPO, client: { provider: 'p', baseUrl: '', model }, strat: { vision: false, thinking: false, context: 8000 }, chat: {}, ui: {} })
  const small = mk('qwen3.5-0.8b')
  const big = mk('claude-opus-4-1')
  const a = []
  const b = []
  for (let i = 0; i < 50; i++) (a.push(ms(() => toolsFor(small))), b.push(ms(() => toolsFor(big))))
  show('tool list, a small model (median of 50)', median(a), LIMIT.tools)
  show('tool list, a big model (median of 50)', median(b), LIMIT.tools)
  assert.ok(median(a) < LIMIT.tools && median(b) < LIMIT.tools)
})

test('speed: Batch D, picking the chore model from a team of 20 (beside the work)', async () => {
  const { choreClient } = await import('../src/agent.js')
  const team = Array.from({ length: 20 }, (_, i) => ({ provider: 'p', model: `m${i}`, price: { input: 20 - i, output: 3 }, context: 8000 * (i + 1), ms: 100 * i }))
  const s = { client: { provider: 'p', model: 'me' }, team: () => team, engineFor: async (t) => ({ client: { model: t.model } }) }
  const runs = []
  for (let i = 0; i < 50; i++) runs.push(await ms(() => choreClient(s, 1000)))
  show('chore model pick (median of 50)', median(runs), LIMIT.guard)
  assert.ok(median(runs) < LIMIT.guard)
})

test('speed: Batch D, the orchestrator ladder with each model\'s strengths (a pool of 60 models)', async () => {
  const { ladder } = await import('../src/orchestrator.js')
  const pool = Array.from({ length: 60 }, (_, i) => ({ provider: `p${i % 5}`, model: `m${i}`, tools: true }))
  const runs = []
  for (let i = 0; i < 20; i++) runs.push(ms(() => ladder(pool, 'coding', false, 'code')))
  show('ladder for a job, 60 models (median of 20)', median(runs), LIMIT.ladder)
  assert.ok(median(runs) < LIMIT.ladder)
})

test('speed: Batch D, the conventions sample of this repo (background; not in front of a message)', async () => {
  const { learnConventions } = await import('../src/conventions.js')
  const home = fs.mkdtempSync(path.join(SANDBOX, 'conv-'))
  fs.cpSync(path.join(REPO, 'src'), path.join(home, 'src'), { recursive: true })
  fs.copyFileSync(path.join(REPO, 'package.json'), path.join(home, 'package.json'))
  let asked = 0
  const t0 = performance.now()
  const r = await learnConventions({ root: home }, async (s, p, m) => ((asked = m[0].content.length), '## Naming\n- camelCase functions, like readFile and loadAll.\n## Tests\n- node --test'))
  const took = performance.now() - t0
  console.log(`  SPEED conventions: sample of ${asked} characters from ${r?.count} code files`)
  show('conventions: list files, sample and write (background, once a project)', took, LIMIT.conv)
  assert.ok(took < LIMIT.conv)
  // the part of a session that every message passes: the cached text
  const { systemParts } = await import('../src/agent.js')
  const s = { workflow: true, root: home, strat: { context: 131072 }, ui: {}, client: { provider: 'p', baseUrl: '', model: 'm' } }
  systemParts(s)
  const runs = []
  for (let i = 0; i < 20; i++) runs.push(ms(() => systemParts(s)))
  assert.ok(systemParts(s).some(([n]) => n === 'conventions'))
  show('system prompt with the conventions part (median of 20)', median(runs), LIMIT.promptWarm)
  assert.ok(median(runs) < LIMIT.promptWarm)
})

test('speed: Batch D, reading ahead on this repo (what blocks a message, what happens beside the request, what read_file saves)', async () => {
  const { readAhead } = await import('../src/readahead.js')
  const { readFileTool } = await import('../src/tools.js')
  const { repoMap } = await import('../src/repomap.js')
  repoMap(REPO, 8000) // the declared names (built beside the work in a real session)
  const s = { root: REPO.replace(/[\\/]+$/, ''), changed: new Set() }
  const t0 = performance.now()
  const job = readAhead(s, 'the orchestrator picks the wrong model in the ladder, and the settings page record shows it')
  const blocking = performance.now() - t0 // what the message waits for: the call's synchronous part
  const n = await job
  const beside = performance.now() - t0
  console.log(`  SPEED read ahead: ${n} files read`)
  show('read ahead, the call itself (the agent starts it after the request is on its way)', blocking, LIMIT.aheadBlock)
  show('read ahead, in the background (list, stat, read)', beside, LIMIT.ahead)
  assert.ok(blocking < LIMIT.aheadBlock && beside < LIMIT.ahead)
  const rel = [...s.fileCache.keys()][0]
  const plain = []
  const cached = []
  for (let i = 0; i < 30; i++) (plain.push(ms(() => readFileTool(s.root, rel))), cached.push(ms(() => readFileTool(s.root, rel, undefined, undefined, 400, { cached: s.fileCache }))))
  show(`read_file of ${rel}, read from disk (median of 30)`, median(plain), LIMIT.ahead)
  show(`read_file of ${rel}, from the read-ahead cache (median of 30)`, median(cached), LIMIT.ahead)
})

test('speed: the tool list with the handoff tool (a team of 20 models, built every step)', async () => {
  const { extraTools } = await import('../src/tools.js')
  const team = Array.from({ length: 20 }, (_, i) => ({ provider: 'p', model: `m${i}`, images: i % 2 === 0, audio: i === 7, thinking: i % 3 === 0, context: 8000 * (i + 1) }))
  const s = { root: REPO, client: { provider: 'p', baseUrl: '', model: 'me' }, strat: { vision: false, thinking: false, context: 8000 }, team: () => team, myAbilities: () => ({ images: false, thinking: false, context: 8000 }) }
  const runs = []
  for (let i = 0; i < 50; i++) runs.push(ms(() => extraTools(s)))
  show('tool list incl. handoff (median of 50)', median(runs), LIMIT.tools)
  assert.ok(median(runs) < LIMIT.tools, `tool list ${median(runs).toFixed(2)} ms`)
})

test('speed: Batch E, the design theme lookup, a UI message and a plain one (the brief and council tools are in the list)', async () => {
  const { designTheme, UI_TASK } = await import('../src/design.js')
  const { extraTools } = await import('../src/tools.js')
  const dir = project({ '.heartcode/design-theme.css': ':root { --primary: #123456; }\n'.repeat(300) }) // a 9 KB theme
  const plain = []
  const ui = []
  const tools = []
  const s = { root: dir, ui: {}, client: { provider: 'p', model: 'me' }, engineFor: () => {}, team: () => [{ provider: 'p', model: 'a' }] }
  for (let i = 0; i < 50; i++) {
    plain.push(ms(() => UI_TASK.test('fix the null pointer in the parser, then run the tests and bump the version')))
    ui.push(ms(() => UI_TASK.test('build a landing page') && designTheme(dir)))
    tools.push(ms(() => extraTools(s)))
  }
  show('a plain message: the UI test (median of 50)', median(plain), LIMIT.tools)
  show('a UI message: the test and reading a 9 KB theme file (median of 50)', median(ui), LIMIT.themeRead)
  show('the tool list with brief and council (median of 50)', median(tools), LIMIT.tools)
  const { tookFiguring, parseSkill } = await import('../src/howto.js')
  const reply = 'scope: project\n---\nname: a-how-to\ndescription: Use when something fails the same way\n---\n' + '1. Do the thing that worked.\n'.repeat(20)
  const how = []
  for (let i = 0; i < 50; i++) how.push(ms(() => tookFiguring({ troubles: [], fixes: 1 }) || parseSkill(reply)))
  show('the skill check after an answer (is it worth keeping) and parsing a skill (median of 50; the request itself is in the background)', median(how), LIMIT.tools)
  assert.ok(median(plain) < LIMIT.tools && median(ui) < LIMIT.themeRead && median(tools) < LIMIT.tools && median(how) < LIMIT.tools)
})

test('speed: startup until the prompt shows (TUI)', { skip: !canPty && 'no pty' }, async () => {
  const times = []
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now()
    const t = await started([], { cwd: project() }) // the header drawn, the screen settled for 0.8 s
    times.push(performance.now() - t0 - 800)
    await t.close()
  }
  show('startup until the header is drawn and the screen is quiet (median of 3)', median(times), LIMIT.startup)
  assert.ok(median(times) < LIMIT.startup, `startup ${median(times).toFixed(0)} ms`)
})

test('speed: starting HeartCode and printing its version (process start, imports, config)', async () => {
  const times = []
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now()
    const r = await heart(['--version'])
    times.push(performance.now() - t0)
    assert.equal(r.code, 0, r.err.slice(-300))
  }
  show('process start to --version printed (median of 5)', median(times), LIMIT.version)
  assert.ok(median(times) < LIMIT.version, `version ${median(times).toFixed(0)} ms`)
})

test('speed: headless "Reply with just OK": HeartCode\'s own time against the (instant) fake model\'s', async () => {
  await fake.reset()
  const logs = path.join(SANDBOX, 'speed-logs')
  fs.rmSync(logs, { recursive: true, force: true })
  const t0 = performance.now()
  const r = await heart(['-p', '-m', FAKE, '--output-format', 'json', '--max-retries', '1', 'Reply with just OK'], { env: { HEART_LOGS: logs } })
  const total = performance.now() - t0
  assert.equal(r.code, 0, r.err.slice(-500))
  const dirs = fs.existsSync(path.join(logs, 'requests')) ? fs.readdirSync(path.join(logs, 'requests')) : []
  const lines = dirs.flatMap((d) => fs.readFileSync(path.join(logs, 'requests', d, 'index.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)))
  assert.ok(lines.length, 'no request was logged')
  const model = lines.reduce((n, l) => n + (l.ms ?? 0), 0) // the time inside the requests (waiting for the model, its failed tries included)
  const own = total - model
  console.log(`  SPEED headless OK: total ${total.toFixed(0)} ms = the model ${model} ms (${lines.length} request${lines.length === 1 ? '' : 's'}) + HeartCode ${own.toFixed(0)} ms`)
  show('HeartCode\'s own part of a headless run (process start, config, prompt, answer, exit)', own, LIMIT.headlessOwn)
  assert.ok(own < LIMIT.headlessOwn, `HeartCode's own time ${own.toFixed(0)} ms`)
})

// the limits: 3 to 50x the numbers measured when this was written (the ones that are noise-sized get the most room)
// (was, after the speed fix: prompt first build 100-280 ms (git started once), later 0.1 ms, scan 0.2, parse 70, package.json 0.2,
// startup 260-310, headless own 250-270; Batch C: new-function scan 7 ms, similar names 1.5 ms, leftovers 3 ms. Before it: prompt 372 / 34 ms, startup 380, headless own 400-1500)
// (the model here is the fake server: instant, so what is measured is HeartCode's own time)
const LIMIT = { aheadBlock: 30, ahead: 500, conv: 1500, ladder: 100, guard: 5, newFns: 60, similar: 30, leftovers: 60, tools: 5, promptCold: 1500, promptWarm: 5, scan: 25, parse: 500, json: 50, startup: 1200, headlessOwn: 8000, version: 1000, themeRead: 10, resumeKey: 3000, resumeList: 100, rewind: 3000 }

test('speed: Alt+H on a long conversation (400 thinking blocks, 5000 lines) hides and shows it at once', async () => {
  const { UI } = await import('../src/ui.js')
  const ui = new UI({ input: { isTTY: true, on() {}, off() {} }, output: { isTTY: true, columns: 120, rows: 40, write() {}, on() {}, off() {} } })
  ui.full = true
  for (let b = 0; b < 400; b++) {
    const r = ui.response('')
    r.think(`thought ${b} line one\nthought ${b} line two\nline three\n`)
    r.text(`answer ${b}\n${Array.from({ length: 6 }, (_, i) => `result line ${i}`).join('\n')}`)
    r.end()
  }
  ui.render()
  const both = []
  for (let i = 0; i < 9; i++) both.push(ms(() => (ui.toggleThinking(true), ui.toggleThinking(false))))
  const one = median(both) / 2
  console.log(`  SPEED Alt+H toggle on ${ui.log.length} lines: ${one.toFixed(1)} ms`)
  assert.ok(one < 100, `toggling took ${one} ms`)
})

// Resuming a long session: the screen is up at once and the input answers within a moment, whatever the session's size
// (was, before it opened lazily: a first screen after 1.0 s and a key shown after 1.0-1.3 s for 142,000 lines, 3.1 s for 568,000
// lines; 18.5 s for a real session of 91 MB of screen lines, 127 MB of compacted conversations and 410 MB of branches;
// now 0.25-0.45 s, and 0.3 s for that real one)
test('speed: resuming a session of 2000 messages (142,000 screen lines): the first typed key shows within a moment, the end of it on screen', { skip: !canPty && 'needs a pseudo-terminal' }, async () => {
  const cwd = await bigSession(2000)
  const t0 = performance.now()
  const t = tui(['--resume', '1'], { cwd })
  await t.waitFor('HeartCode', 20_000)
  const screen = performance.now() - t0
  t.mark()
  t.send('Q9')
  await t.waitFor('Q9', 15_000)
  const key = performance.now() - t0
  await t.settle({ quiet: 500, max: 10_000 })
  assert.match(t.all(), /output line 29 for 2000/, 'the end of the conversation is drawn')
  await t.close()
  console.log(`  SPEED resume of 142,000 screen lines: screen up after ${screen.toFixed(0)} ms, first key shown after ${key.toFixed(0)} ms (fails above ${LIMIT.resumeKey} ms)`)
  assert.ok(key < LIMIT.resumeKey, `first key after ${key.toFixed(0)} ms`)
})

test('speed: /resume and --continue list the sessions of a folder without reading them (a long one among them)', async () => {
  const cwd = await bigSession(1000)
  const { listChats, chatInfo } = await import('../src/sessions.js')
  listChats(cwd) // the first listing writes the shortcuts
  const list = []
  for (let i = 0; i < 5; i++) list.push(ms(() => (listChats(cwd), chatInfo('1', cwd))))
  show('listing a folder with a long session (median of 5)', median(list), LIMIT.resumeList)
  assert.ok(median(list) < LIMIT.resumeList, `listing took ${median(list).toFixed(0)} ms`)
})

// (was, rewinding a session of 142,000 screen lines, 70 MB: 0.5 s to a key; your real 604 MB one: 14 s; now 0.2 s both)
test('speed: /rewind in a session of 2000 messages (142,000 screen lines): from the pick to a key shown', { skip: !canPty && 'needs a pseudo-terminal' }, async () => {
  const cwd = await bigSession(2000, { edits: true })
  const t = await started(['--resume', '1'], { cwd })
  t.send('\x1b')
  await sleep(80)
  t.send('\x1b')
  await t.waitFor('before which message', 10_000)
  t.send('\x1b[B'.repeat(1900)) // newest first: message 100
  await sleep(500)
  t.send('\r')
  await t.waitFor('Restore what?', 10_000)
  const t0 = performance.now()
  t.send('\r')
  t.send('Q9')
  await t.waitFor('Q9', 20_000)
  const took = performance.now() - t0
  await t.close()
  console.log(`  SPEED rewind to message 100 of 2000: key shown ${took.toFixed(0)} ms after the pick (fails above ${LIMIT.rewind} ms)`)
  assert.ok(took < LIMIT.rewind, `rewind took ${took.toFixed(0)} ms`)
})
