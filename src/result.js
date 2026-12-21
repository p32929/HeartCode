// The "### Result" block a finished answer ends with: the heading, then one line per part of the
// task, each starting with its state. It says "finished" in plain text (a done tool was easy to
// forget for small models), and how each part went: done, partly, failed, or waiting for the user.
// The same block Nibedita reads (internal/result/result.go there).

export const STATES = {
  '✅': 'done', // done, and checked
  '☑': 'unchecked', // done, but it couldn't check it
  '⚠': 'warning', // done, with a warning
  '🟡': 'partly', // partly done
  '❌': 'failed',
  '⛔': 'blocked', // needs something only the user has: a login, a key, a payment
  '❓': 'question', // a question or a choice only the user can answer
  '⏭': 'skipped', // on purpose
  '⏳': 'running', // handed off, its result comes later
  '🗓': 'scheduled',
}
// read loosely: "## Result", "### Results", "**Result:**" (a model isn't sent back over the hashes)
const HEADING = /^(?:#{1,6}\s*|\*\*)?results?:?(?:\*\*)?:?\s*$/i

// The last Result block in text: { lines (as written, under the heading), items [{ state, text }],
// waiting (❓ ⛔: needs the user), failed (❌), partly (🟡), before (the text above its heading) };
// null when there's none, or no line in it starts with a state.
export function resultBlock(text) {
  const lines = String(text ?? '').split('\n')
  let at = -1
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (HEADING.test(lines[i].trim())) at = i
  if (at < 0) return null
  const kept = lines.slice(at + 1).map((l) => l.trim()).filter(Boolean)
  const items = []
  for (const l of kept) {
    const t = l.replace(/^[-*•\s]+/, '')
    const mark = Object.keys(STATES).find((m) => t.startsWith(m))
    if (mark) items.push({ state: STATES[mark], text: t.slice(mark.length).replace(/^\uFE0F/, '').trim() }) // the emoji form of ☑ ⚠ ⏭ 🗓
  }
  if (!items.length) return null
  const has = (...s) => items.some((x) => s.includes(x.state))
  return { lines: kept, items, waiting: has('question', 'blocked'), failed: has('failed'), partly: has('partly'), before: lines.slice(0, at).join('\n').trim() }
}


// How often one message is sent back for Result lines that don't say what was tried; FIND: a request to find something
export const MAX_PUSHES = 2
export const FIND = /\b(find|search|look (for|up|into)|research|locate|where (can|is|are|do)|get me|download|links?|sources?|compare)\b|খুঁজ/i
// ponytail: a self-check, `node src/result.js`
if (import.meta.url === `file://${process.argv[1]}`) {
  const assert = (await import('node:assert')).default
  const b = resultBlock('Fixed it.\n\n### Result\n- ✅ Login works: tested\n☑️ Docs updated\n🟡 Tests: 3 of 4\n❓ Deploy now?\nsome note')
  assert.equal(b.items.length, 4)
  assert.deepEqual(b.items.map((x) => x.state), ['done', 'unchecked', 'partly', 'question'])
  assert.equal(b.items[1].text, 'Docs updated')
  assert.ok(b.waiting && b.partly && !b.failed)
  assert.equal(b.lines.at(-1), 'some note')
  assert.equal(b.before, 'Fixed it.')
  assert.equal(resultBlock('### Result\n✅ x').before, '')
  assert.equal(resultBlock('**Result:**\n❌ build fails').failed, true)
  assert.equal(resultBlock('## Results\n✅ ok').items[0].state, 'done')
  assert.equal(resultBlock('All done, nothing else.'), null)
  assert.equal(resultBlock('### Result\nnothing marked'), null)
  assert.equal(resultBlock('### Result\n✅ old\n\nmore text\n### Result\n❌ new').items[0].state, 'failed') // the last one
  assert.ok(resultBlock('### Result\n✅ a\n⛔ needs a key').waiting)
  assert.ok(FIND.test('find the cheapest flight') && !FIND.test('fix the build'))
  console.log('result.js: ok')
}
