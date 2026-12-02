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


// Giving up too soon (Nibedita's check, internal/result/effort.go there): how much a message really looked
// (different web searches, different sites, helpers started), and the least a request to find something
// does before it may say ❌, ⛔ or 🟡. MAX_PUSHES: how often one message is sent back for it.
export const MIN_SEARCHES = 3
export const MIN_SITES = 2
export const MAX_PUSHES = 2
export const FIND = /\b(find|search|look (for|up|into)|research|locate|where (can|is|are|do)|get me|download|links?|sources?|compare)\b|খুঁজ/i
export function effortOf(messages) {
  const searches = new Set()
  const sites = new Set()
  let helpers = 0
  for (const m of messages) {
    for (const call of m.tool_calls ?? []) {
      let a = {}
      try {
        a = JSON.parse(call.function.arguments || '{}')
      } catch {}
      const name = call.function.name
      if (name === 'agent') helpers++
      // a web search: HeartCode's, or an MCP server's (its tool named for it); not the code search
      if (name === 'web_search' || (name === 'mcp' && /search/i.test(String(a.tool ?? a.name ?? '')))) searches.add(JSON.stringify(a.query ?? a.args ?? a).toLowerCase())
      if (name === 'search' || name === 'read_file' || name === 'list_files') continue // the project's files: not sites
      for (const [, h] of JSON.stringify(a).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
        const host = h.toLowerCase().replace(/^www\./, '')
        if (host !== 'localhost' && !/^127\./.test(host)) sites.add(host)
      }
    }
  }
  return { searches: searches.size, sites: sites.size, helpers }
}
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
  const e = effortOf([
    { role: 'assistant', tool_calls: [{ function: { name: 'web_search', arguments: '{"query":"a b"}' } }, { function: { name: 'web_search', arguments: '{"query":"A B"}' } }, { function: { name: 'web_fetch', arguments: '{"url":"https://www.example.com/x"}' } }] },
    { role: 'assistant', tool_calls: [{ function: { name: 'search', arguments: '{"query":"todo"}' } }, { function: { name: 'web_fetch', arguments: '{"url":"http://localhost:3000"}' } }, { function: { name: 'agent', arguments: '{}' } }] },
  ])
  assert.deepEqual(e, { searches: 1, sites: 1, helpers: 1 }) // the same search twice is one; the code search and localhost don't count
  assert.ok(FIND.test('find the cheapest flight') && !FIND.test('fix the build'))
  console.log('result.js: ok')
}
