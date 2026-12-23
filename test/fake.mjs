#!/usr/bin/env node
// A scripted fake AI server (OpenAI-compatible, node:http, port 0): the tests' only "model". It answers
// what a test scripted and records every request, so a test checks what HeartCode sent (prompts, tools,
// system prompt parts), which is stronger than asking a real model. By hand: node test/fake.mjs
//
//   GET  /v1/models                  the known models (anything else: 404 "model not found")
//   POST /v1/chat/completions        streaming (SSE, reasoning_content, usage with cached tokens) or not
//   POST /__script                   replies for the next model requests: [reply…] (any model), or
//                                    {model, replies:[…]} (only that model; its own replies come first)
//   POST /__down {model, status}     a model that always fails with that status (500, 429…); null clears
//   POST /__models [names]           the models it knows
//   GET  /__requests[?model=x]       every request received: [{n, model, stream, last, body, …}] (but HeartCode's own
//                                    question about a folder's snapshots, asked beside or after a message: ?side=1 for those)
//   POST /__reset                    scripts, down models and the request list cleared
//
// A reply (any mix): {text} {think} {tool, args} {tools:[{tool,args}…]} (parallel calls) {raw} (the tool's
// arguments as this bad JSON text) {error: 429|500|…, body, headers} {delay: ms} {cut: true} (the stream stops
// half way) {hang: true} (never answers) {stall: true} (answers a little, then goes quiet) {reset: true} (the connection reset) {finish: 'length'|…} {sse: [raw
// data lines]} {streamError: {…}} (an error event in the stream) {usage} {match: "regex"} (answers only a request whose last message matches; it waits
// for one otherwise) {in: "regex"} (the same, on the whole conversation sent). With nothing scripted the reply is the text "OK".
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MODELS = ['fake-main', 'fake-b', 'fake-c', 'nemotron-lite', 'nemotron-big', 'ling-flash']

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? '').join('') : '')
const tokens = (x) => Math.ceil(JSON.stringify(x ?? '').length / 4)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function start({ port = 0, models = MODELS } = {}) {
  let known = [...models]
  let queues = new Map() // model (or '*') → replies
  let down = new Map() // model → status
  let log = []
  let prompt = new Map() // model → the last prompt's tokens (what the next one may have cached)
  let ids = 0
  const queue = (m) => queues.get(m) ?? queues.set(m, []).get(m)

  // the first scripted reply that fits this request (the model's own first, then the shared ones)
  const take = (model, last, all) => {
    // HeartCode's own question about a folder's snapshots (asked beside a message's first request) takes only a reply
    // scripted for it ({match: 'HeartCode copies'}), never one of the task's: unscripted, it gets "OK" (no decision)
    const side = /^HeartCode copies a folder's files/.test(last)
    for (const q of [queue(model), queue('*')]) {
      const i = q.findIndex((r) => (!side || r.match) && (!r.match || new RegExp(r.match, 'i').test(last)) && (!r.in || new RegExp(r.in, 'i').test(all)))
      if (i >= 0) return q.splice(i, 1)[0]
    }
    return { text: 'OK' }
  }

  const calls = (r) => (r.tools ?? (r.tool ? [{ tool: r.tool, args: r.args, raw: r.raw }] : r.raw ? [{ tool: 'run_command', raw: r.raw }] : [])).map((t, i) => ({
    index: i,
    id: `call_${++ids}`,
    type: 'function',
    function: { name: t.tool, arguments: t.raw ?? (typeof t.args === 'string' ? t.args : JSON.stringify(t.args ?? {})) },
  }))

  const usageOf = (model, body, r, out) => {
    const p = tokens(body.messages) + tokens(body.tools)
    const cached = Math.min(p, prompt.get(model) ?? 0)
    prompt.set(model, p)
    return { prompt_tokens: p, completion_tokens: out, total_tokens: p + out, prompt_tokens_details: { cached_tokens: cached }, ...r.usage }
  }

  async function chat(req, res, body) {
    const model = body.model
    const last = (() => {
      const m = body.messages?.at(-1)
      return m ? textOf(m.content) : ''
    })()
    const entry = { n: log.length + 1, path: req.url, model, stream: Boolean(body.stream), last, body, at: Date.now(), side: /^HeartCode copies a folder's files/.test(last) } // at/end: when it came and when it was answered (overlapping = at the same time)
    log.push(entry)
    res.on('close', () => (entry.end = Date.now()))
    const fail = (status, text, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(typeof text === 'string' && /^[{[]/.test(text) ? text : JSON.stringify({ error: { message: text ?? `error ${status}`, type: 'fake_error', code: status } }))
    }
    if (!known.includes(model)) return fail(404, `The model \`${model}\` does not exist`)
    if (down.has(model)) return fail(down.get(model), `${model} is down (${down.get(model)})`)
    const r = take(model, last, JSON.stringify(body.messages))
    entry.reply = r
    if (r.delay) await sleep(r.delay)
    if (r.reset) return req.socket.destroy() // the connection reset before any answer
    if (r.hang) return new Promise((done) => req.on('close', done)) // no answer, ever (until the client gives up)
    if (r.error) return fail(r.error, r.body ?? `scripted error ${r.error}`, r.headers)
    const tc = calls(r)
    const out = Math.ceil(((r.text ?? '').length + (r.think ?? '').length + tc.reduce((n, t) => n + t.function.arguments.length, 0)) / 4) || 1
    const usage = usageOf(model, body, r, out)
    const finish = r.finish ?? (tc.length ? 'tool_calls' : 'stop')
    const base = { id: `chatcmpl-${++ids}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model }
    if (!body.stream) {
      if (r.cut) return res.destroy()
      const message = { role: 'assistant', content: r.text ?? (tc.length ? null : ''), ...(r.think && { reasoning_content: r.think }), ...(tc.length && { tool_calls: tc.map(({ index, ...t }) => t) }) }
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage }))
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const send = (delta, finish_reason = null, extra = {}) => res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`)
    send({ role: 'assistant', content: '' })
    for (const line of r.sse ?? []) res.write(`data: ${line}\n\n`) // raw lines, as they are (a malformed chunk, an error event)
    if (r.streamError) res.write(`data: ${JSON.stringify({ error: r.streamError })}\n\n`)
    if (r.think) for (const piece of r.think.match(/[\s\S]{1,40}/g)) send({ reasoning_content: piece })
    const pieces = r.text ? r.text.match(/[\s\S]{1,40}/g) : []
    for (const [i, piece] of pieces.entries()) {
      send({ content: piece })
      if (r.cut && i >= Math.max(0, Math.floor(pieces.length / 2) - 1)) return res.destroy() // cut half way
    }
    if (r.stall) return new Promise((done) => req.on('close', done)) // a stream that starts, then goes quiet
    for (const t of tc) {
      const a = t.function.arguments
      send({ tool_calls: [{ index: t.index, id: t.id, type: 'function', function: { name: t.function.name, arguments: '' } }] })
      send({ tool_calls: [{ index: t.index, function: { arguments: a.slice(0, Math.ceil(a.length / 2)) } }] })
      if (r.cut) return res.destroy()
      send({ tool_calls: [{ index: t.index, function: { arguments: a.slice(Math.ceil(a.length / 2)) } }] })
    }
    if (r.cut) return res.destroy()
    send({}, finish)
    if (body.stream_options?.include_usage) res.write(`data: ${JSON.stringify({ ...base, choices: [], usage })}\n\n`)
    res.end('data: [DONE]\n\n')
  }

  const root = () => `http://127.0.0.1:${server.address().port}`
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    let raw = ''
    for await (const d of req) raw += d
    let body = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {}
    const json = (x, status = 200) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(x)))
    const p = url.pathname
    if (req.method === 'GET' && p.endsWith('/models')) return json({ object: 'list', data: known.map((id) => ({ id, object: 'model', owned_by: 'fake' })) })
    if (req.method === 'POST' && p.endsWith('/chat/completions')) return chat(req, res, body).catch((e) => (res.headersSent ? res.destroy() : json({ error: { message: String(e) } }, 500)))
    // a web search page and two pages, so web_search and web_fetch need no internet (HEART_SEARCH_URL points here)
    if (p === '/__search') return res.writeHead(200, { 'content-type': 'text/html' }), res.end(`<html><body><div class="result"><a class="result__a" href="${root()}/__page/howto">How to do it: the fake guide</a><a class="result__snippet" href="x">Install ffmpeg with brew, then run it. The fake search result.</a></div></body></html>`)
    if (p.startsWith('/__page/')) return res.writeHead(200, { 'content-type': 'text/html' }), res.end(`<html><head><title>The fake page ${p.slice(8)}</title></head><body><h1>The fake page</h1><p>The secret word on this page is KUMQUAT-5521.</p></body></html>`)
    if (p === '/__script') {
      const items = Array.isArray(body) ? [{ replies: body }] : [].concat(body)
      for (const { model, replies = [] } of items) queue(model ?? '*').push(...replies)
      return json({ ok: true })
    }
    if (p === '/__down') return body.status ? (down.set(body.model, body.status), json({ ok: true })) : (down.delete(body.model), json({ ok: true }))
    if (p === '/__models') return (known = Array.isArray(body) ? body : models), json({ ok: true })
    if (p === '/__requests') return json(log.filter((x) => Boolean(x.side) === Boolean(url.searchParams.get('side')) && (!url.searchParams.get('model') || x.model === url.searchParams.get('model'))))
    if (p === '/__reset') return (queues = new Map()), (down = new Map()), (log = []), (prompt = new Map()), json({ ok: true })
    json({ error: { message: `no ${req.method} ${p}` } }, 404)
  })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  const base = root()
  const api = (p, body) => fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
  return {
    url: `${base}/v1`,
    root: base,
    // script([replies]) for any model, script('model', [replies]) for one
    script: (a, b) => (typeof a === 'string' ? api('/__script', { model: a, replies: b }) : api('/__script', a)),
    down: (model, status = 500) => api('/__down', { model, status }),
    up: (model) => api('/__down', { model, status: 0 }),
    requests: (model) => api(`/__requests${model ? `?model=${encodeURIComponent(model)}` : ''}`),
    sideRequests: () => api('/__requests?side=1'),
    reset: () => api('/__reset', {}),
    close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))),
    unref: () => server.unref(),
  }
}

// What a request carried, flattened: every message's text, the tool names, and the system text
export const sentText = (r) => JSON.stringify(r.body.messages)
export const toolNames = (r) => (r.body.tools ?? []).map((t) => t.function?.name ?? t.name)
export const systemOf = (r) => textOf(r.body.messages?.find((m) => m.role === 'system')?.content)

// The sandbox's settings pointing at the fake: its provider and models (a closed port too: a model that is down),
// every log on (a crash anywhere is caught), nothing that reaches you (no sound, popup, Telegram, update check)
export function writeConfig(home, url, extra = {}) {
  const list = [...MODELS.map((model) => ({ provider: 'fake', model })), { provider: 'dead', model: 'kimi-k3.1-pro' }] // nothing listens at the dead one
  const cfg = {
    providers: { fake: { baseUrl: url }, dead: { baseUrl: 'http://127.0.0.1:9/v1' } },
    provider: list[0].provider,
    model: list[0].model,
    rotation: { then: list.slice(1) },
    logs: Object.fromEntries(['tools', 'models', 'agent', 'errors', 'conversation', 'debug', 'requests'].map((k) => [k, true])),
    alerts: { sound: false, popup: false },
    updateCheck: false,
    replyStart: 60,
    picks: {}, // the settings page's global picks: none (each test's folder sets its own); no older folder's picks moved in
    search: { order: ['duckduckgo'], off: ['searxng', 'searx', 'mwmbl', 'stackoverflow', 'npm', 'github'] }, // web_search asks only the fake's own search page (HEART_SEARCH_URL): no internet
    ...extra,
  }
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(cfg, null, 2))
  // what each model can do, as if said by hand on /settings (so HeartCode makes no "not in models.dev" note of it)
  const u = new URL(url)
  for (const model of MODELS) {
    const file = path.join(home, 'models', `${u.host}${u.pathname.replace(/\/v1$/, '')}_${model}`.replace(/[^\w.-]+/g, '_') + '.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ version: 2, model, baseUrl: url, source: 'you', at: new Date().toISOString(), set: { tools: true, stream: true } }))
  }
  // the rankings (what HeartCode picks and sizes models by) made up: fake-main the strongest, fake-b big, the
  // rest medium, ling-flash in none (a small model); a day's worth fresh, so nothing is fetched
  const at = { 'fake-main': 1, 'fake-b': 25, 'fake-c': 50, 'nemotron-big': 52, 'nemotron-lite': 55 }
  const ranked = () => Array.from({ length: 100 }, (_, i) => ({ name: Object.entries(at).find(([, r]) => r === i + 1)?.[0] ?? `filler-model-${i + 1}`, rank: i + 1, score: 1500 - i, votes: 1000 }))
  const lists = Object.fromEntries(['text:overall', 'text:coding', 'text:hard_prompts', 'webdev:webdev', 'agent:overall'].map((k) => [k, ranked()]))
  fs.writeFileSync(path.join(home, 'rankings.json'), JSON.stringify({ v: 3, fetched: Date.now(), source: 'made up (test/fake.mjs)', lists }))
  return cfg
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start({ port: Number(process.env.PORT) || 0 })
  console.log(`fake AI server: ${s.url}  (models: ${MODELS.join(', ')})\nscript it: curl -d '[{"text":"hi"}]' ${s.root}/__script`)
}
