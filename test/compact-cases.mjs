// Compacting a conversation that doesn't fit: in parts at the same time, merged in rounds, a part that fails,
// a provider that refuses a request as too long, a smaller model taking over, and the 85% auto-compact.
// Session tests call compact() on a Session with the fake's models; the rest run HeartCode headless.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heart, project, fake, FAKE, answerOf, fresh, profile, stream, manual } from './lib.mjs'
import { sentText } from './fake.mjs'

const { Session, size } = await import('../src/agent.js')
const { Client } = await import('../src/client.js')

const PART = { match: '<conversation>', text: 'Part summary: the user asked for work on src/app.js; error ETIMEDOUT fixed in src/net.js.', delay: 250 }
const MERGE = { match: '<parts>', text: 'MERGED: everything the user asked, in src/app.js and src/net.js.' }
const isPart = (q) => /<conversation>/.test(q.last)
const isMerge = (q) => /<parts>/.test(q.last)

// a Session on a fake model with `turns` turns of ~1800 characters each, and a window of `context` tokens
function session(model, turns, context, team = []) {
  const ui = { spinner() {}, stopSpin() {}, print() {}, warn() {}, step() {} }
  const strat = { vision: false, thinking: false, context, actions: 'tools' }
  const client = new Client({ baseUrl: fake.url, model, provider: 'fake' })
  const s = new Session({ client, profile: {}, strat, root: project(), ui })
  const messages = [{ role: 'system', content: 'You are a coding agent.' }]
  for (let i = 0; i < turns; i++) messages.push({ role: 'user', content: `Request ${i}: change src/file${i}.js ` + 'x'.repeat(900) }, { role: 'assistant', content: `Done ${i}. ` + 'y'.repeat(900) })
  s.chat.messages = messages
  s.chat.turns = [{ task: 'Request 0', files: {} }]
  s.team = () => team
  s.engineFor = async (t) => ({ client: new Client({ baseUrl: fake.url, model: t.model, provider: 'fake' }), strat: { ...strat, context: t.context } })
  return s
}

test('a conversation too big for the summarizer is summarized in parts at the same time, then merged; the result fits', async () => {
  await fresh()
  const s = session('fake-main', 14, 3000, [{ provider: 'fake', model: 'fake-b', context: 3000, tools: true }, { provider: 'fake', model: 'fake-c', context: 3000, tools: true }])
  await fake.script([...Array(8).fill(PART), MERGE])
  const before = size(s.chat.messages)
  await s.compact({ midTask: true, task: 'Request 13' })
  const reqs = await fake.requests()
  const parts = reqs.filter(isPart)
  const merges = reqs.filter(isMerge)
  assert.ok(parts.length >= 3, `several part summaries: ${parts.length}`)
  assert.ok(parts.every((q) => q.body.messages[1].content.length < 3000 * 0.6 * 3.5 + 2000), 'each part fits the summarizer')
  const [a, b] = [parts[0], parts[1]]
  assert.ok(b.at < a.end && a.at < b.end, 'two parts were in flight at the same time')
  assert.ok(new Set(parts.map((q) => q.model)).size >= 2, `spread over the cheap models: ${[...new Set(parts.map((q) => q.model))]}`)
  assert.equal(merges.length, 1)
  assert.ok(merges[0].at >= Math.max(...parts.map((q) => q.end)), 'the merge came after every part')
  assert.match(JSON.stringify(s.chat.messages), /MERGED: everything/)
  assert.ok(size(s.chat.messages) < 3000 * 0.85 && size(s.chat.messages) < before / 4, `the conversation fits now: ${size(s.chat.messages)}`)
})

test('part summaries too big for one merge are merged in rounds (a tree)', async () => {
  await fresh()
  const s = session('fake-main', 16, 3000)
  // ~2500 characters each, never repeating itself (the client cuts a reply that loops)
  const words = (tag, n) => Array.from({ length: n }, (_, i) => `${tag}${i} changed src/mod${i}.js (fix ${i * 7}).`).join(' ')
  await fake.script([...Array.from({ length: 40 }, (_, i) => ({ ...PART, text: words(`Part${i}-`, 60), delay: 0 })), ...Array.from({ length: 10 }, (_, i) => ({ ...MERGE, text: 'MERGED ' + words(`M${i}-`, 14) }))])
  await s.compact({ midTask: true, task: 'Request 15' })
  const reqs = await fake.requests()
  const merges = reqs.filter(isMerge)
  assert.ok(reqs.filter(isPart).length >= 4)
  assert.ok(merges.length >= 3, `merged in rounds: ${merges.length} merge requests; parts ${reqs.filter(isPart).length}; ${reqs.map((q) => q.last.length + (isPart(q) ? "p" : isMerge(q) ? "m" : "?")).join(" ")}`)
  assert.ok(merges.every((q) => q.last.length < 3000 * 0.6 * 3.5 + 2000), 'each merge fits')
  assert.match(JSON.stringify(s.chat.messages), /MERGED/)
})

test('a part that fails goes to the next model; one that nobody can take is split; the compaction never fails', async () => {
  await fresh()
  const s = session('fake-main', 14, 3000, [{ provider: 'fake', model: 'fake-b', context: 3000, tools: true }])
  await fake.script('fake-b', [{ error: 400, body: JSON.stringify({ error: { message: 'bad request' } }) }])
  await fake.script('fake-main', [{ error: 400, body: JSON.stringify({ error: { message: "This model's maximum context length is 3000 tokens" } }) }])
  await fake.script([...Array(30).fill({ ...PART, delay: 0 }), MERGE])
  await s.compact({ midTask: true, task: 'Request 13' })
  const reqs = await fake.requests()
  assert.ok(reqs.some((q) => q.model === 'fake-b' && q.reply?.error), 'a part failed on fake-b')
  assert.match(JSON.stringify(s.chat.messages), /MERGED/, 'and the compaction finished')
  // every model failing: the user's lines stand in, still no error
  await fresh()
  const t = session('fake-main', 6, 3000)
  await fake.script('fake-main', Array(40).fill({ error: 400, body: JSON.stringify({ error: { message: 'bad request' } }) }))
  await t.compact({ midTask: true, task: 'Request 5' })
  assert.match(JSON.stringify(t.chat.messages), /Request 0/, 'what the user asked is kept')
})

test('a model that takes over with a smaller window gets the conversation compacted first (nothing too big is sent to it)', async () => {
  await fresh()
  await profile('fake-b', { tools: true, stream: true, context: 8000 })
  const cwd = manual(project(), 'fake-main', 'fake-b')
  await fake.script('fake-main', [{ error: 500, body: 'down' }]) // its first request fails: the list moves on to the small model
  await fake.script([...Array(12).fill({ match: '<conversation>', text: 'SUMMARY of the long message: the user pasted notes.' }), ...Array(6).fill({ match: '<parts>', text: 'MERGED notes.' }), { match: 'earlier part of this conversation will be replaced', text: 'notes' }])
  await fake.script('fake-b', [{ text: 'SMALL MODEL DONE' }])
  const r = await heart(['-p', ...stream, '--max-retries', '3', 'Summarize this: ' + 'lorem ipsum src/a.js. '.repeat(2000)], { cwd })
  await profile('fake-b', { tools: true, stream: true })
  assert.equal(r.code, 0, r.err.slice(-400))
  const reqs = (await fake.requests()).filter((q) => !q.reply?.error)
  const first = reqs.findIndex((q) => !isPart(q) && !isMerge(q) && !/earlier part of this conversation/.test(q.last))
  const last = reqs.at(-1)
  assert.ok(reqs.some((q) => isPart(q) || isMerge(q)), 'the conversation was summarized')
  assert.ok(reqs.indexOf(last) > reqs.findIndex(isPart), 'and the task went on after it')
  assert.ok(!reqs.some((q) => q.model === 'fake-b' && sentText(q).length > 8000 * 3.5), 'nothing bigger than its window went to the small model')
  assert.ok(sentText(last).length < 8000 * 3.5, `what was sent last fits ${sentText(last).length}`)
})

test('the 85% auto-compact still works: a conversation past it is summarized before the request goes on', async () => {
  await fresh()
  await profile('fake-main', { tools: true, stream: true, context: 14000 })
  await fake.script('fake-main', [...Array(12).fill({ match: '<conversation>', text: 'AUTO SUMMARY: the user pasted notes.' }), ...Array(6).fill({ match: '<parts>', text: 'MERGED notes.' }), { match: 'earlier part of this conversation will be replaced', text: 'notes' }, { match: 'Continue the task|AUTO SUMMARY|Remember these notes', text: 'AUTO DONE' }])
  const r = await heart(['-p', '-m', FAKE, ...stream, 'Remember these notes: ' + 'lorem ipsum src/a.js. '.repeat(2000)])
  await profile('fake-main', { tools: true, stream: true })
  assert.equal(r.code, 0, r.err.slice(-400))
  const reqs = await fake.requests()
  assert.ok(reqs.some((q) => isPart(q) || isMerge(q)), `a summary was asked for: ${reqs.map((q) => q.model + ':' + sentText(q).length).join(' ')} ${r.err.slice(-300)}`)
  const dump = reqs.map((q) => `${q.model} ${sentText(q).length} ${q.reply?.error ?? ''} ${JSON.stringify(q.last.slice(0, 50))}`).join('\n')
  assert.match(answerOf(r.out), /AUTO DONE/, dump)
})

test('the summary is made ahead (from 70% full) in the background; the compaction then uses it, and what came after stays word for word', async () => {
  await fresh()
  const s = session('fake-main', 8, 20000)
  await fake.script([{ match: '<conversation>', text: 'AHEAD: the user asked for changes in src/file0.js to src/file7.js.' }])
  s.prepareCompact()
  for (let i = 0; i < 50 && !s.pre?.summary; i++) await new Promise((r) => setTimeout(r, 20))
  assert.match(s.pre?.summary ?? '', /AHEAD/, 'ready in the background')
  s.chat.messages.push({ role: 'user', content: 'Request 8: one more' }, { role: 'assistant', content: 'Done 8.' })
  const asked = (await fake.requests()).length
  await s.compact({ midTask: true, task: 'Request 8' })
  assert.equal((await fake.requests()).length, asked, 'no summary request at compaction time: the one made ahead was used')
  const text = JSON.stringify(s.chat.messages)
  assert.match(text, /AHEAD: the user asked/)
  assert.match(text, /Request 8: one more/, 'the turn after it, word for word')
})
