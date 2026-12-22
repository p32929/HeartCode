// The engine in a worker thread (src/host.js, src/engine.js, src/remote-ui.js): the screen stays live while the
// engine is busy, Esc stops at once, tabs work at the same time, a question is answered while another tab streams,
// Ctrl+C leaves nothing running, a crashed engine is started again, and headless runs in the worker too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { started, heart, KEY, sleep, fake, fresh, manual, project, bigSession, stream, FAKE, SANDBOX, pty, config, sh } from './lib.mjs'

const OWN_ERROR = 'hit an error of its own'
// how long a typed key takes to show on screen (the pseudo-terminal is read every 25 ms)
const echo = async (t) => {
  t.mark()
  const t0 = Date.now()
  t.send('z')
  await t.waitFor('z', 5000)
  const ms = Date.now() - t0
  await t.type(KEY.backspace, { quiet: 100 })
  return ms
}
// the main thread's event loop, measured by HeartCode itself (HEART_LOOP_STATS): read after it quit
const withLoopStats = async (fn) => {
  const file = path.join(SANDBOX, `loop-${process.pid}-${Date.now()}.json`)
  process.env.HEART_LOOP_STATS = file
  try {
    await fn()
  } finally {
    delete process.env.HEART_LOOP_STATS
  }
  for (let i = 0; i < 40 && !fs.existsSync(file); i++) await sleep(50)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
// every text log of the sandbox, as one string
const logs = () => {
  const out = []
  const walk = (d) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.log') && out.push(fs.readFileSync(path.join(d, e.name), 'utf8'))
  }
  walk(process.env.HEART_LOGS)
  return out.join('\n')
}
// the processes under a pid (children, their children…), from ps: [{ pid, command }]
const under = (top) => {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }))
  const out = []
  const walk = (p) => rows.filter((r) => r.ppid === p).forEach((r) => (out.push(r), walk(r.pid)))
  walk(top)
  return out
}
const alive = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('headless: the engine runs in a worker thread, the output as before', async () => {
  await fresh({ text: 'Hello from the worker' })
  const r = await heart(['-p', '-m', FAKE, ...stream, 'say hello'])
  assert.equal(r.code, 0, r.err)
  const types = r.out.trim().split('\n').map((l) => JSON.parse(l).type)
  assert.deepEqual(types.slice(0, 1), ['system'])
  assert.equal(types.at(-1), 'result')
  assert.equal(r.json.result, 'Hello from the worker')
  assert.match(logs(), /engine in a worker thread/, 'the start line says the engine is in a worker')
})

test('the screen stays live while the engine is busy: a long list of models, a streamed reply, the settings page building its state, a compaction of a long session; the main thread never stalls long', { skip: pty, timeout: 150_000 }, async () => {
  // a model list of 1500 (each is looked up and scored: the engine has work), a long saved session (big tool results: the compaction has work)
  const cfgFile = path.join(process.env.HEART_HOME, 'config.json')
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'))
  cfg.providers.many = { baseUrl: 'http://127.0.0.1:9/v1', list: false }
  cfg.rotation.then.push(...Array.from({ length: 1500 }, (_, i) => ({ provider: 'many', model: `model-${i}` })))
  fs.writeFileSync(cfgFile, JSON.stringify(cfg))
  const echoes = []
  let state = null
  // 1. a fresh folder: a reply streamed for a while, then the settings page's state (1500 models) built three times
  await fresh({ match: 'stream a lot', text: Array.from({ length: 4000 }, (_, i) => `word${i}`).join(' ') })
  const a = await withLoopStats(async () => {
    const t = await started([], { cwd: manual(project()) })
    echoes.push(await echo(t))
    t.mark()
    t.send('stream a lot' + KEY.enter)
    await t.waitFor(/word\d+/, 20_000)
    echoes.push(await echo(t))
    await t.waitFor('word3999', 30_000)
    await t.settle({ quiet: 800, max: 10_000 })
    const shown = await t.type('/settings' + KEY.enter, { quiet: 1500, max: 20_000 })
    const url = /http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/.exec(shown.replace(/\s+/g, ''))?.[0]
    assert.ok(url, shown.slice(-600))
    const u = new URL(url)
    // the page's state, three at once (the main thread's loop is measured meanwhile: the dialog takes no keys by design)
    state = (await Promise.all([0, 1, 2].map(() => fetch(`${u.origin}/api/state`, { headers: { 'x-heart-token': u.searchParams.get('t') } }).then((r) => r.json()))))[0]
    await t.type(KEY.esc, { quiet: 300, max: 3000 })
    echoes.push(await echo(t))
    await t.settle({ quiet: 800, max: 10_000 })
    assert.ok(!t.all().includes(OWN_ERROR), t.all().slice(-800))
    await t.close()
  })
  // 2. the long session opened again, then compacted (the engine's own work, then the summary request)
  await fresh({ in: 'summar|compact', delay: 1500, text: 'A summary of the whole conversation.' })
  const cwd = manual(await bigSession(30, { read: 1500, shown: 20 }))
  const b = await withLoopStats(async () => {
    const t = await started([], { cwd })
    if (/Continue the last session/.test(t.all())) await t.type(KEY.enter, { quiet: 800 })
    echoes.push(await echo(t))
    t.mark()
    t.send('/compact' + KEY.enter)
    await sleep(300)
    echoes.push(await echo(t))
    await t.waitFor(/compact|summar/i, 30_000)
    await t.settle({ quiet: 800, max: 15_000 })
    echoes.push(await echo(t))
    assert.ok(!t.all().includes(OWN_ERROR), t.all().slice(-800))
    await t.close()
  })
  console.log(`  SPEED a key typed while the engine works: ${echoes.join(', ')} ms · main thread's longest event-loop stall: ${a.max.toFixed(1)} ms (streaming, settings; p99 ${a.p99.toFixed(1)} ms) and ${b.max.toFixed(1)} ms (a long session, compaction; p99 ${b.p99.toFixed(1)} ms)`)
  assert.ok(state && state.order.length >= 1500, 'the page built its state for the whole list')
  for (const ms of echoes) assert.ok(ms < 1500, `a key took ${ms} ms to show`)
  // (the same scenarios with the engine on the main thread, 0.1.270: 219 ms and 144 ms; the second is mostly the screen's own drawing of a 5,000-line log)
  assert.ok(a.max < 150, `the main thread stalled for ${a.max.toFixed(0)} ms while the engine streamed and built the settings state`)
  assert.ok(b.max < 250, `the main thread stalled for ${b.max.toFixed(0)} ms in a long session`)
})

test('Esc twice stops a reply in flight at once', { skip: pty }, async () => {
  await fresh({ delay: 8000, text: 'too late' }, { text: 'second answer' })
  const t = await started([], { cwd: manual(project()) })
  t.mark()
  t.send('hello' + KEY.enter)
  for (let i = 0; i < 100 && (await fake.requests()).length < 1; i++) await sleep(50)
  const t0 = Date.now()
  t.send(KEY.esc)
  await sleep(150)
  t.send(KEY.esc)
  await t.waitFor('stopped', 5000)
  const took = Date.now() - t0
  console.log(`  SPEED Esc Esc to "stopped": ${took} ms`)
  assert.ok(took < 2000, `${took} ms`)
  await t.type('again' + KEY.enter, { quiet: 500 })
  await t.waitFor('second answer', 15_000)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('two tabs work at the same time, each on its own answer', { skip: pty }, async () => {
  const cwd = manual(project())
  await fresh({ match: 'alpha', delay: 2500, text: 'ANSWER-ALPHA' }, { match: 'beta', delay: 300, text: 'ANSWER-BETA' })
  const t = await started([], { cwd })
  t.send('alpha' + KEY.enter)
  await sleep(300)
  await t.type(KEY.alt('t'), { quiet: 800 }) // a second tab, this folder
  t.mark()
  t.send('beta' + KEY.enter)
  await t.waitFor('ANSWER-BETA', 15_000)
  assert.ok(!t.since().includes('ANSWER-ALPHA'), 'the first tab\'s answer stays in the first tab')
  t.mark()
  t.send(KEY.alt('1'))
  await t.waitFor('ANSWER-ALPHA', 15_000)
  assert.equal((await fake.requests()).length, 2)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('a question of the model is answered while another tab streams its reply', { skip: pty }, async () => {
  const cwd = manual(project())
  await fresh(
    { match: 'ask me', tool: 'ask_user', args: { question: 'Which color?', options: ['Red', 'Blue'] } },
    { match: 'long one', text: Array.from({ length: 3000 }, (_, i) => `token${i}`).join(' ') },
    { in: 'Red|Blue', text: 'You chose a color.' },
  )
  const t = await started([], { cwd })
  t.mark()
  t.send('ask me' + KEY.enter)
  await t.waitFor('Which color?', 20_000)
  await t.type(KEY.alt('t'), { quiet: 800 })
  t.mark()
  t.send('long one' + KEY.enter)
  await t.waitFor(/token\d+/, 15_000)
  t.mark()
  t.send(KEY.alt('1'))
  await t.waitFor('Which color?', 5000)
  t.send(KEY.enter) // Red
  await t.waitFor('You chose a color', 20_000)
  const asked = (await fake.requests()).find((q) => q.body.messages.some((m) => m.role === 'tool' && /Red/.test(JSON.stringify(m.content))))
  assert.ok(asked, 'the answer reached the model')
  t.mark()
  t.send(KEY.alt('2'))
  await t.waitFor('token2999', 20_000)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('Ctrl+C in the middle of a command: the command and everything HeartCode started are gone, nothing is left running', { skip: pty || process.platform === 'win32', timeout: 60_000 }, async () => {
  const cwd = manual(project())
  await fresh(sh('sleep 120'), { text: 'never' })
  const t = await started([], { cwd })
  t.send('run the sleep' + KEY.enter)
  let kids = []
  for (let i = 0; i < 100 && !kids.some((k) => /sleep 120/.test(k.command)); i++) (await sleep(100)), (kids = under(t.pid))
  assert.ok(kids.some((k) => /sleep 120/.test(k.command)), `the command runs: ${JSON.stringify(kids)}`)
  const node = kids.find((k) => /heartcode\.js/.test(k.command))
  assert.ok(node, 'HeartCode itself')
  t.send(KEY.ctrlC)
  await sleep(300)
  t.send(KEY.ctrlC) // stops the work
  await sleep(800)
  t.send(KEY.ctrlC)
  await sleep(300)
  t.send(KEY.ctrlC) // quits
  const end = Date.now() + 10_000
  while (t.exited === null && Date.now() < end) await sleep(100)
  assert.notEqual(t.exited, null, 'HeartCode quit')
  await sleep(500)
  const left = kids.filter((k) => alive(k.pid))
  assert.deepEqual(left, [], `left running: ${JSON.stringify(left)}`)
})

test('the engine crashes: the screen says so, starts it again, and the next message is answered', { skip: pty, timeout: 60_000 }, async () => {
  const cwd = manual(project())
  await fresh({ text: 'back at work' })
  process.env.HEART_TEST_CRASH_AFTER = '2500'
  let t
  try {
    t = await started([], { cwd })
  } finally {
    delete process.env.HEART_TEST_CRASH_AFTER
  }
  await t.waitFor(/started again/, 15_000)
  await t.alive()
  t.mark()
  t.send('hello' + KEY.enter)
  await t.waitFor('back at work', 20_000)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

// Esc twice stops everything at work: the orchestrator's jobs, helpers, and the commands they run
const { job, orchestra } = await import('./lib.mjs')
const escEsc = async (t) => {
  const t0 = Date.now()
  t.send(KEY.esc)
  await sleep(150)
  t.send(KEY.esc)
  await t.waitFor('stopped', 8000).catch(() => {})
  return Date.now() - t0
}
const ended = async (model, ms = 3000) => {
  for (let i = 0; i < ms / 50; i++) {
    const open = (await fake.requests(model)).filter((q) => !q.end)
    if (!open.length) return true
    await sleep(50)
  }
  return false
}

test('Esc twice stops an orchestrator job whose worker is still answering: the worker\'s request ends at once', { skip: pty }, async () => {
  await fresh(job('wait', 'shell', 'Wait for the thing.'), { text: 'never reached' })
  await fake.script('fake-b', [{ hang: true }])
  const t = await started([], { cwd: orchestra(project(), ['fake-b']) })
  t.mark()
  t.send('Do the job.' + KEY.enter)
  for (let i = 0; i < 200 && !(await fake.requests('fake-b')).length; i++) await sleep(50)
  assert.ok((await fake.requests('fake-b')).length, 'the worker was asked')
  const took = await escEsc(t)
  console.log(`  SPEED Esc Esc with a worker at work: ${took} ms`)
  assert.ok(await ended('fake-b'), "the worker's request was still open after Esc Esc")
  assert.ok(took < 3000, `${took} ms`)
  await t.close()
})

test('Esc twice stops a helper (manual mode) still answering, and a command a worker runs', { skip: pty }, async () => {
  await fresh({ tool: 'agent', args: { description: 'look around', prompt: 'Look around.' } }, { hang: true })
  const t = await started([], { cwd: manual(project()) })
  t.send('Use a helper.' + KEY.enter)
  for (let i = 0; i < 200 && (await fake.requests()).length < 2; i++) await sleep(50)
  const took = await escEsc(t)
  console.log(`  SPEED Esc Esc with a helper at work: ${took} ms`)
  assert.ok(await ended('fake-main'), "the helper's request was still open after Esc Esc")
  assert.ok(took < 3000, `${took} ms`)
  await t.close()
  // a worker running a long command: the command is stopped too
  const cwd = orchestra(project(), ['fake-b'])
  const mark = path.join(cwd, 'still-running.txt')
  await fresh(job('wait', 'shell', 'Run the slow command.'), { text: 'never reached' })
  await fake.script('fake-b', [sh(`sleep 3 && echo late > "${mark}"`), { text: 'done' }])
  const t2 = await started([], { cwd })
  t2.send('Do the job.' + KEY.enter)
  for (let i = 0; i < 200 && (await fake.requests('fake-b')).length < 1; i++) await sleep(50)
  await sleep(600) // the command has started
  const took2 = await escEsc(t2)
  console.log(`  SPEED Esc Esc with a worker's command running: ${took2} ms`)
  await sleep(3500)
  assert.ok(!fs.existsSync(mark), "the worker's command kept running after Esc Esc")
  await t2.close()
})

test('Esc twice stops a job with items (a worker each, all at once), and the screen no longer shows them at work', { skip: pty }, async () => {
  await fresh({ tool: 'agent', args: { description: 'look', prompt: 'Look at it.', kind: 'research', size: 'Quick', items: ['a', 'b', 'c'] } }, { text: 'never reached' })
  await fake.script('fake-b', [{ hang: true }, { hang: true }, { hang: true }])
  const t = await started([], { cwd: orchestra(project(), ['fake-b']) })
  t.send('Look at a, b and c.' + KEY.enter)
  for (let i = 0; i < 200 && (await fake.requests('fake-b')).length < 3; i++) await sleep(50)
  assert.equal((await fake.requests('fake-b')).length, 3, 'three workers at once')
  const took = await escEsc(t)
  console.log(`  SPEED Esc Esc with three workers at work: ${took} ms`)
  assert.ok(await ended('fake-b'), 'a worker was still answering after Esc Esc')
  await sleep(1200) // the screen's state, pushed from the engine
  t.mark()
  const bar = await t.type(' ', { quiet: 700 })
  assert.doesNotMatch(bar, /\d+ jobs?\b|Jobs at work|look: [abc]/, 'the screen still shows workers at work')
  await t.close()
})

test('two helpers thinking at the same time: both finish, the held-back thinking is shown (no "thinkMark" error)', { skip: pty }, async () => {
  await fresh(
    { tools: [{ tool: 'agent', args: { description: 'first part', prompt: 'Do part ONE.' } }, { tool: 'agent', args: { description: 'second part', prompt: 'Do part TWO.' } }] },
    { match: 'part ONE', think: 'pondering part one', delay: 400, text: 'one done' },
    { match: 'part TWO', think: 'pondering part two', delay: 400, text: 'two done' },
    { text: 'Both parts are done.' },
  )
  const t = await started([], { cwd: manual(project()) })
  t.mark()
  t.send('Do both parts with helpers.' + KEY.enter)
  await t.waitFor('Both parts are done', 20_000).catch((e) => assert.fail(`${e.message}\n${t.since().slice(-1200)}`))
  const screen = t.since()
  assert.doesNotMatch(screen, /thinkMark|reading '/, 'a helper failed')
  assert.match(screen, /pondering part (one|two)/, "the held-back helper's thinking is on the screen")
  await t.close()
})

test('a helper\'s held-back thinking is printed through the screen\'s thinkBlock, called on it (unbound, it lost `this`: jobs failed with "reading \'thinkMark\'")', async () => {
  const { helperUI } = await import('../src/agent.js')
  const printed = []
  const ui = {
    thinkMark: null,
    thinkBlock(fn) { const was = this.thinkMark; this.thinkMark = 'TH'; try { return fn() } finally { this.thinkMark = was } },
    print(x) { printed.push([this.thinkMark, x]) },
    write() {},
    response: () => ({ think() {}, text() {}, end() {} }),
  }
  const one = helperUI(ui, 'one', 'm').response()
  const two = helperUI(ui, 'two', 'm').response() // a second at the same time: its thinking held until it ends
  two.think('pondering two')
  assert.doesNotThrow(() => two.end())
  assert.ok(printed.some(([mark, x]) => mark === 'TH' && /pondering two/.test(x)), 'printed as thinking')
  one.end()
})
