// HeartCode in full screen while the fake AI server (test/fake.mjs) fails: the retry wait shows its reason and
// countdown, keys still work meanwhile, Esc stops a request that never answers at once, quitting in the
// middle is quick, and the status bar shows the cache hit read from the fake's cached tokens.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { started, KEY, sleep, fake, manual, project, fresh, pty } from './lib.mjs'

const OWN_ERROR = 'hit an error of its own'
// a TUI with the real retry waits (the tests' own are scaled down: here the countdown has to be seen)
const real = async (f) => {
  const was = process.env.HEART_RETRY_SCALE
  process.env.HEART_RETRY_SCALE = '1'
  try {
    return await f()
  } finally {
    process.env.HEART_RETRY_SCALE = was
  }
}

test('a 503 with Retry-After: the screen says why and counts down, typing still works meanwhile, and it recovers by itself', { skip: pty }, async () => {
  await fresh()
  await fake.script('fake-main', [{ error: 503, body: 'service unavailable', headers: { 'retry-after': '4' } }, { text: 'Recovered fine' }])
  const t = await real(() => started([], { cwd: manual(project()) }))
  t.mark()
  t.send('hello' + KEY.enter)
  await t.waitFor(/⚠.*503.*trying again in \d+s \(try 1\)/s, 15_000)
  await t.alive() // a key typed during the wait shows up: no freeze
  await t.waitFor('Recovered fine', 15_000)
  assert.equal((await fake.requests()).length, 2)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('Esc stops a request that never answers at once; the next message works', { skip: pty }, async () => {
  await fresh()
  await fake.script('fake-main', [{ hang: true }, { text: 'second answer' }])
  const t = await started([], { cwd: manual(project()) })
  t.mark()
  t.send('hello' + KEY.enter)
  for (let i = 0; i < 100 && (await fake.requests()).length < 1; i++) await sleep(50)
  assert.equal((await fake.requests()).length, 1, 'the request was sent and is hanging')
  await t.waitFor(/waiting for fake-main/, 10_000)
  const t0 = Date.now()
  t.mark()
  t.send(KEY.esc) // Esc twice stops (the screen says so)
  await sleep(800) // (a moment apart: two at once would be one Alt+Esc)
  t.send(KEY.esc)
  const t1 = Date.now()
  await t.waitFor(/stopped/, 5000) // the screen says so, and the input answers again
  console.log(`  Esc to "stopped": ${Date.now() - t1} ms`)
  assert.ok(Date.now() - t1 < 3000, `the second Esc stopped it after ${Date.now() - t1} ms`)
  await t.alive()
  t.mark()
  t.send('again' + KEY.enter)
  await t.waitFor('second answer', 15_000)
  assert.ok(!t.all().includes(OWN_ERROR))
  await t.close()
})

test('every model down: it keeps trying and says why, Esc stops it, the screen is intact', { skip: pty }, async () => {
  await fresh()
  await fake.down('fake-main', 500)
  const t = await started([], { cwd: manual(project()) })
  t.mark()
  t.send('hello' + KEY.enter)
  await t.waitFor(/⚠.*500.*trying again/s, 15_000)
  await sleep(300)
  t.send(KEY.esc)
  await sleep(800) // (a moment apart: two at once would be one Alt+Esc)
  t.send(KEY.esc)
  await t.waitFor(/⏹ stopped/, 5000)
  await sleep(300)
  const n = (await fake.requests()).length
  await sleep(500)
  assert.equal((await fake.requests()).length, n, 'it stopped asking the server')
  await t.alive()
  assert.ok(!t.all().includes(OWN_ERROR), t.all().slice(-600))
  assert.ok(n >= 1)
  await t.close()
})

test('quitting in the middle of a hanging request is quick (Ctrl+C: arm, stop, quit)', { skip: pty }, async () => {
  await fresh()
  await fake.script('fake-main', [{ hang: true }])
  const t = await started([], { cwd: manual(project()) })
  t.send('hello' + KEY.enter)
  for (let i = 0; i < 100 && (await fake.requests()).length < 1; i++) await sleep(50)
  const t0 = Date.now()
  for (let i = 0; i < 3; i++) (t.send(KEY.ctrlC), await sleep(300)) // the first arms, the second stops, the third quits
  for (let i = 0; i < 100 && t.exited === null; i++) await sleep(50)
  assert.notEqual(t.exited, null, 'it left')
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`)
})

test('the status bar shows the cache hit from the cached tokens the server reports', { skip: pty }, async () => {
  await fresh({ text: 'first answer' }, { text: 'second answer' })
  const t = await started([], { cwd: manual(project()) })
  t.send('one' + KEY.enter)
  await t.waitFor('first answer', 20_000)
  await t.settle({ quiet: 800, max: 8000 })
  t.mark()
  t.send('two' + KEY.enter)
  await t.waitFor('second answer', 15_000)
  await t.settle({ quiet: 800, max: 8000 })
  assert.match(t.since(), /cache \d+%/, t.since().slice(-500))
  const reqs = await fake.requests()
  assert.ok(reqs.length >= 2 && JSON.stringify(reqs[1].body.messages).includes('cache_control'), 'the cache marks were on the request')
  await t.close()
})
