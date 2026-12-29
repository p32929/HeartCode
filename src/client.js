// OpenAI-compatible chat client: plain fetch, SSE streaming, <think> stripping.
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { log, logRequest, requestLog } from './log.js'
import { loadRankings, scoreOf, noteSpeed } from './rankings.js'
import { byRecord, unreliable, record, failedTest } from './record.js'
import { resultBlock } from './result.js'
import { fetch } from './http.js' // not the built-in one: see http.js
import { cliOf, cliModels, cliChat, fixable } from './clis.js'

// Tokens in a text, estimated the way tokenizers split it: a word or a number is about one, a long
// word more, every symbol one. Prose comes out near characters ÷ 4; code, CSS, JSON and SVG paths,
// dense with symbols and digits, far higher (a flat characters ÷ 3.5 was 2× low on them: a request
// estimated to fit was refused, and compacting never started).
const PIECE = /[A-Za-z]+|\d{1,3}|[^\sA-Za-z\d]/g
export const est = (text) => {
  const t = String(text ?? '')
  let n = 0
  for (const [w] of t.matchAll(PIECE)) n += w.length > 7 && /[A-Za-z]/.test(w[0]) ? Math.ceil(w.length / 6) : 1
  return Math.max(n, Math.ceil(t.length / 4))
}
// An error that may go away by itself: a rate limit, a server error or overload, a timeout, no
// connection (no status). Anything else (a wrong model name, key or request) won't.
// A 403 that is a web page, not the API's own (JSON) answer, comes from a gateway or proxy in
// front of it, often for a moment (seen: the same request working a second later): an outage too.
export const outage = (e) => !e.status || [408, 409, 429].includes(e.status) || e.status >= 500 || (e.status === 403 && e.page)
// A reply that is only a provider's error, sent as the model's words ("Error: rate limit exceeded",
// {"error": …}, "401 Unauthorized"): short, no tool calls, and it starts like an error or is (shorter
// still) one of the usual provider messages. The error to treat it as (a rate limit: waited on like one; a key or
// access problem: the next model), or null.
// HEART_RETRY_SCALE: the waits between retries times this (tests only: 0.02 makes a 2 s wait 40 ms)
const WAIT_SCALE = Number(process.env.HEART_RETRY_SCALE) > 0 ? Number(process.env.HEART_RETRY_SCALE) : 1
const SAYS_ERROR = /^\W{0,4}(error\s*[:\[({#-]|error \d{3}\b|api error\b|request failed\b|upstream error\b|\{\s*"error"|\[error\b|[45]\d\d( [A-Z][a-z]+){0,3}\s*($|[:.-]))/i
const PROVIDER_ERROR = /\b(rate.?limited|rate.?limit (exceeded|reached)|too many requests|quota (exceeded|reached|used up)|exceeded your (current )?quota|insufficient (balance|credits?|quota|funds)|not enough credits|payment required|invalid (api )?key|incorrect api key|401 unauthori[sz]ed|no available (channels?|accounts?|providers?)|model (\S+ )?(not found|does not exist|is not available)|service (is )?(temporarily )?unavailable|overloaded|bad gateway|internal server error)\b/i
// messages: the request's; what the latest message of yours already says isn't taken for an error
// (asked about a 401, the model talking about one is answering)
export function errorReply(r, messages = []) {
  const text = String(r?.content ?? '').trim()
  if (!text || r.toolCalls?.length || text.length > 400) return null
  if (resultBlock(text)) return null // an answer's Result block, a ❌ line in it naming a 401 or a rate limit: what it found, not its own error
  const hit = SAYS_ERROR.exec(text)?.[0] ?? (text.length < 200 && PROVIDER_ERROR.exec(text)?.[0])
  if (!hit) return null
  const asked = String(messages.findLast?.((m) => m.role === 'user' && typeof m.content === 'string')?.content ?? '').toLowerCase()
  const words = hit.toLowerCase().replace(/^\W+/, '').trim()
  if (words && asked.includes(words)) return null
  const status = /rate.?limit|too many|quota|overloaded|unavailable/i.test(text) ? 429 : /key|unauthori|payment|credit|balance|funds/i.test(text) ? 401 : 502
  return Object.assign(new Error(`it answered with an error instead of a reply: "${text.replace(/\s+/g, ' ').slice(0, 160)}"`), { status, saidError: true })
}

// A failure that says nothing about the model's work: it couldn't run at all (no key or credit, not signed in, not
// there, at a limit, busy, down, silent). A 400 in the words a CLI or a provider uses for those counts too.
export const cantRun = (e) => [401, 402, 403, 404, 408, 429].includes(e?.status) || e?.status >= 500 || e?.name === 'TimeoutError' || Boolean(e?.cantRun) || (e?.status === 400 && !e.filtered && fixable(e.message)) || (!e?.status && /fetch failed|ECONN|ENOTFOUND|socket|network|didn't start|not answering|stalled/i.test(e?.message ?? ''))

// What went wrong with a model, in a few plain words (not the raw error)
// a finish_reason saying the provider's filter stopped the reply, however it spells it
export const FILTERED = /content[-_ ]?filter|safety|refusal|blocked|prohibited/i
export function failReason(e) {
  if (e.filtered) return "its provider's content filter blocked it"
  if (e.saidError) return 'answered with an error'
  if (e.status === 429) return 'rate-limited'
  if (e.status === 401) return 'key refused (401)'
  if (e.status === 403) return 'no access (403)'
  if (e.status === 404) return 'not available at its provider (404)'
  if (e.status >= 500) return `its provider had an error (${e.status})`
  if (e.status) return `refused the request (${e.status})`
  return /time|didn't start|stalled|not answering/i.test(e.message) ? "didn't answer in time" : "couldn't reach its provider"
}

// The model can't be used as it's set up (a wrong key, no access to it, no such model): waiting
// won't help, but the next one in the list may work.
export const unusable = (e) => [401, 403, 404].includes(e.status) && !outage(e)
// A request's messages, estimated: an image's data isn't text (about 800 tokens, not its base64)
// Each message's count is kept while its content is the same (a long conversation is counted
// several times a step). chars: its length, for the floor below.
const counted = new WeakMap()
function estMessage(m) {
  const had = counted.get(m)
  if (had && had.content === m.content && had.calls === m.tool_calls) return had
  let images = 0
  const text = JSON.stringify(m, (k, v) => (k === 'url' && typeof v === 'string' && v.startsWith('data:') ? (images++, '') : v))
  const got = { content: m.content, calls: m.tool_calls, tokens: est(text) + images * 800, chars: text.length }
  if (m && typeof m === 'object') counted.set(m, got)
  return got
}
export function estMessages(messages, chars = false) {
  let n = 0
  for (const m of messages ?? []) n += estMessage(m)[chars ? 'chars' : 'tokens']
  return n
}
// The same, off the main thread's way: in slices of a few milliseconds (a long conversation's count took
// a second at once, with the keys waiting), then done(tokens). Each message is remembered as in estMessages.
export function estLater(messages, done, slice = 6) {
  let i = 0
  let n = 0
  const step = () => {
    const end = performance.now() + slice
    while (i < messages.length && performance.now() < end) n += estMessage(messages[i++]).tokens
    if (i < messages.length) setTimeout(step, 1)
    else done(n)
  }
  setTimeout(step, 1)
}
// A request's size in a model's tokens, estimated: its messages and tools, by that model's ratio of
// counted to estimated tokens (context.js). The same measure decides when to compact (agent.js) and
// whether a request fits the model the list moves on to.
// The learned ratio never takes it below characters ÷ 4: a ratio learned on prose would otherwise
// make code look smaller than it is.
export const tokensOf = (messages, tools, ratio = 1) => {
  const e = estMessages(messages) + (tools?.length ? est(JSON.stringify(tools)) : 0)
  const floor = (estMessages(messages, true) + (tools?.length ? JSON.stringify(tools).length : 0)) / 4
  return Math.round(Math.max(e * ratio, Math.min(e, floor)))
}
// The share of a model's window a conversation may take: the rest is room for the reply. Past it,
// the conversation is compacted first.
export const COMPACT_SHARE = 0.85

// "Request too large" (the context window, or a provider's per-request or per-minute input cap):
// the same request can never work, so it isn't retried; the caller sends less. Returns the
// limit in tokens (from the message; else 3/4 of what was sent, but not below what is known to
// work), or null for other errors.
export function inputLimit(e, sent, known = 0) {
  const big =
    e.status === 413 ||
    (e.status >= 400 && e.status < 500 && /\b(request|prompt|input|message|messages|context|payload|body)\b[^.]{0,30}\btoo (large|long|big)|reduce the length|reduce your message|context length|context window|context size|too many (input )?tokens|exceeds? the (maximum|available|context)|maximum (number of )?(input |context )?tokens/i.test(e.message))
  if (!big) return null
  const n = Number(LIMIT_IN_MESSAGE.map((re) => re.exec(e.message)?.[1]).find(Boolean))
  return n > 0 ? n : Math.max(Math.floor(sent * 0.75), known)
}

// The limit when the error states it: { tokens, rate } (rate: a per-minute cap on your account,
// not the model's window), or null (no number in it: nothing is learned from a guess).
export function limitSaid(e) {
  if (!inputLimit(e, 0)) return null
  const n = Number(LIMIT_IN_MESSAGE.map((re) => re.exec(e.message)?.[1]).find(Boolean))
  return n > 0 ? { tokens: n, rate: /per (minute|hour|day)|tokens per (min|hour|day)|\bTP[MHD]\b|rate.?limit|quota/i.test(e.message) } : null
}

// How servers say the limit: OpenAI and vLLM, Mistral, llama.cpp, Anthropic-style, Gemini,
// "context window of N", Groq's per-request cap ("Limit N").
const LIMIT_IN_MESSAGE = [
  /maximum context length is (\d+)/i,
  /(\d+) maximum context length/i,
  /available context size \((\d+)/i,
  /> ?(\d+) maximum/i,
  /allowed \((\d+)\)/i,
  /context (?:window|length|size) (?:of|is) (\d+)/i,
  /\bLimit (\d+)/,
]

// A model's window from a /models entry, whatever the provider calls it. OpenRouter/Together:
// context_length (and top_provider.context_length) · vLLM: max_model_len · Groq: context_window ·
// Mistral: max_context_length · LiteLLM: max_input_tokens · Gemini: inputTokenLimit.
export function windowOf(m) {
  if (!m) return undefined
  return m.context_length ?? m.top_provider?.context_length ?? m.max_model_len ?? m.context_window ?? m.max_context_length ?? m.max_input_tokens ?? m.inputTokenLimit ?? m.context_size ?? m.n_ctx ?? m.meta?.n_ctx_train
}

export function normalizeBaseUrl(url) {
  const u = new URL(url)
  if (u.pathname === '/' || u.pathname === '') u.pathname = '/v1'
  return u.toString().replace(/\/+$/, '')
}

// Removes the thinking some models put in the normal content: a <think> block the reply starts
// with (<thought> from Gemini; still open: all of it so far). A reply that only mentions the tag
// later keeps its text. A closing tag with no opening one counts only for a model that thinks (some
// leave the opening out).
export function stripThink(text, thinks = false) {
  const t = String(text ?? '')
  const lead = /^\s*<(think|thought)>[\s\S]*?(<\/\1>|$)/.exec(t)
  if (lead) return t.slice(lead[0].length).trimStart()
  const close = thinks && !t.includes('<think>') ? t.indexOf('</think>') : -1
  return close !== -1 ? t.slice(close + 8).trimStart() : t
}

// What can be shown so far while streaming: holds back a half-received "<think>" or "<thought>".
function visible(full, thinks) {
  let v = stripThink(full, thinks)
  for (const tag of ['<thought>', '<think>']) for (let k = tag.length - 1; k > 0; k--) if (v.endsWith(tag.slice(0, k)) && v.trim() === tag.slice(0, k)) return v.slice(0, -k)
  return v
}

// The text inside the <think> (or <thought>) block the reply starts with, so far (an unclosed one
// counts), holding back a half-received closing tag.
export function thinkOf(full) {
  const m = /^\s*<(think|thought)>/.exec(full)
  if (!m) return ''
  const end = `</${m[1]}>`
  const close = full.indexOf(end, m[0].length)
  if (close !== -1) return full.slice(m[0].length, close)
  let rest = full.slice(m[0].length)
  for (let k = end.length; k > 0; k--) {
    if (rest.endsWith(end.slice(0, k))) return rest.slice(0, -k)
  }
  return rest
}

// The conversation as the model asked now can take it. It may have been written with others (the
// model list moving on, helpers), so: images only for a model that sees them (else a note), tool
// calls only for one that calls tools (else as text), tool call ids in one form every provider
// takes (9 letters and digits), tool arguments always JSON, and only its own thinking sent back.
// can: { vision, actions } (the model's abilities); the saved conversation stays as it is.
// writer: the model that wrote an assistant message (agent.js), kept on it so a resumed or forked
// chat still knows; never sent (providers refuse unknown fields).
const IMAGE_NOTE = "(an image is here, but you can't see images: to know what's in it, ask a model that can, with the agent tool's images)"
const callId = (id) => (/^[A-Za-z0-9]{9}$/.test(id) ? id : createHash('sha256').update(String(id)).digest('hex').slice(0, 9))
const asJson = (a) => {
  try {
    JSON.parse(a || '{}')
    return a || '{}'
  } catch {
    return '{}'
  }
}
// The system prompt's text and the latest message's, each with a cache mark on its last text part
export function cacheMarks(messages) {
  const mark = (m) => {
    if (typeof m.content === 'string' && m.content) return { ...m, content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }] }
    if (Array.isArray(m.content)) {
      const at = m.content.findLastIndex((p) => p?.type === 'text' && p.text)
      if (at >= 0) return { ...m, content: m.content.map((p, i) => (i === at ? { ...p, cache_control: { type: 'ephemeral' } } : p)) }
    }
    return m
  }
  const sys = messages.findIndex((m) => m.role === 'system')
  const last = messages.findLastIndex((m) => (typeof m.content === 'string' && m.content) || Array.isArray(m.content))
  return messages.map((m, i) => (i === sys || i === last ? mark(m) : m))
}

export function fitFor(messages, can, model) {
  const tools = can.actions !== 'guided'
  return messages.map(({ writer, ...m }) => {
    let x = m
    if (Array.isArray(x.content) && x.content.some((p) => p.file)) x.content = x.content.map(({ file, ...p }) => p) // where an image is saved: HeartCode's own note (agent.js trimOldImages), never sent
    if (x.reasoning_content && writer && writer !== model) delete x.reasoning_content
    if (Array.isArray(x.content) && !can.vision) {
      const parts = x.content.map((p) => (p.type === 'image_url' ? { type: 'text', text: IMAGE_NOTE } : p))
      x.content = parts.some((p) => p.type === 'input_audio') ? parts : parts.map((p) => p.text ?? '').join('\n') // audio (only sent to a model that hears it) stays a part
    }
    if (!tools && x.role === 'tool') return { role: 'user', content: `(the result of your earlier tool call)\n${x.content}` }
    if (!tools && x.tool_calls) {
      const { tool_calls, ...rest } = x
      return { ...rest, content: [x.content, ...tool_calls.map((c) => `(called ${c.function.name} ${c.function.arguments || '{}'})`)].filter(Boolean).join('\n') }
    }
    const own = !writer || writer === model // extra_content (Gemini's thought_signature) only back to its writer: others refuse it (Mistral: 422 extra_forbidden)
    if (x.tool_calls) x.tool_calls = x.tool_calls.map(({ extra_content, ...c }) => ({ ...c, ...(own && extra_content && { extra_content }), id: callId(c.id), function: { ...c.function, arguments: asJson(c.function.arguments) } }))
    if (x.role === 'tool') x.tool_call_id = callId(x.tool_call_id)
    return x
  })
}

// Refusals a provider may make of one part of a request, learned when sending it without that
// part works (then kept in the model's profile for a day): temperature, reasoning_effort, the
// usage in a stream, the thinking sent back, the tools' full schemas, images.
export const QUIRKS = ['noCache', 'noTemperature', 'noEffort', 'noThoughts', 'noStreamUsage', 'noReasoningBack', 'simpleSchemas', 'noImages', 'noParallel']

// A model's name without its version: its date, "latest", "preview" ("mistral-large-2411" → "mistral-large").
export const family = (m) => {
  let f = String(m).split('/').pop().toLowerCase()
  for (let was; was !== f; ) (was = f), (f = f.replace(/[-_:@.]?(latest|preview|exp|\d{4}(-\d{2}){0,2}|\d{6,8})$/, ''))
  return f
}

export class Client {
  constructor({ baseUrl, apiKey, model, provider, timeout = 600_000 } = {}) {
    this.provider = provider // its name in config.json, for the requests log
    this.baseUrl = normalizeBaseUrl(baseUrl)
    this.apiKey = apiKey
    this.model = model
    this.timeout = timeout
    this.quirks = {}
    this.retryBase = 1000 * WAIT_SCALE // first wait before retrying a failed request (then ×2 each time)
    // how long a streamed reply may go without sending anything before it counts as stalled (then
    // tried again, or the next model asked); a reply that keeps coming has no limit, however long
    this.idleMs = 150_000
    // how long a streamed reply may take to start (text, thinking or a tool call; a provider's
    // keep-alive pings while it queues don't count): then it's a failure, and the next model goes on
    this.startMs = 60_000
    this.tokenRatio = 1 // the server's token count / est(): calibrated from usage (context.js)
    this.knownGood = 0 // the biggest request known to work, in tokens
    this.onUsage = null // (prompt tokens the server counted, estimate of what was sent): learns the window
    this.speed = { tokens: 0, ms: 0 } // generated tokens and time, for the average tok/s
    this.rotation = null // setRotation
  }

  // Models to go on to when one fails (the settings page's numbered list), in order and round
  // again: list [{ provider, baseUrl, apiKey, model }] (#1 is this client's own), on: when to move
  // on ('failure': rate limits, server errors, timeouts, no connection; 'retries': after `retries`
  // failed tries of the same one; 'any': any error), next: what a new message starts with ('first' or
  // 'stay' on the one that worked). onSwitch(target): a different model answered than before.
  setRotation(list, { on = 'failure', retries = 2, next = 'stay' } = {}) { // next: a new message starts on the model that answered last
    if (!list || list.length < 2) {
      const t = list?.[0] ?? this.rotation?.list[0] // one model: that one (a new #1 from the settings page too)
      if (t && (t.model !== this.model || normalizeBaseUrl(t.baseUrl) !== this.baseUrl || t.apiKey !== this.apiKey)) this.#use(t)
      this.rotation = null
      return
    }
    const was = this.rotation
    list = list.map((t) => ({ ...t, quirks: was?.list.find((x) => x.baseUrl === t.baseUrl && x.model === t.model)?.quirks ?? {} }))
    if (!was) list[0].quirks = this.quirks
    this.rotation = { list, on, retries, next, at: 0, good: list[0] }
    this.#use(list[0])
  }
  // the coding CLI this model is one of (a provider at cli://claude…: clis.js), or null
  get cli() {
    return cliOf(this.baseUrl)
  }
  get target() {
    return this.rotation?.list[this.rotation.at] ?? null
  }
  // The model in use answers but gives nothing usable (agent.js: empty replies, again and again):
  // the next one in the list takes over. False when there's no list.
  // Another version of the same model (voxtral-small-latest → voxtral-small-2507) would likely do the
  // same: skipped for the next one in your order, while there is one.
  // avoid: models ("provider/model") given up on already (this message): not gone back to; false when
  // every other model is one of them.
  moveOn(why, avoid = new Set()) {
    if (!this.rotation) return false
    const r = this.rotation
    const n = r.list.length
    const was = family(r.list[r.at].model)
    const ok0 = (t) => !avoid.has(`${t.provider}/${t.model}`) && t !== r.list[r.at]
    // the first of your models not given up on: not another version of this one, and not one that failed its
    // test; then those; a failed test only comes later, never out
    let k = 0
    for (const [fresh, other] of [[1, 1], [1, 0], [0, 1], [0, 0]]) {
      k = 1
      while (k < n && !(ok0(r.list[(r.at + k) % n]) && (!fresh || !failedTest(r.list[(r.at + k) % n])) && (!other || family(r.list[(r.at + k) % n].model) !== was))) k++
      if (k < n) break
    }
    if (k === n) return false
    this.#next(why, () => (r.at + k) % n)
    return true
  }
  #next(why, pick) {
    const r = this.rotation
    r.at = pick ? pick() : (r.at + 1) % r.list.length
    log('rotate', `${why} → ${r.list[r.at].provider} · ${r.list[r.at].model}`)
    this.#use(r.list[r.at])
  }
  // Jump straight to a particular model in the list — the caller found it has room the current one
  // doesn't (the conversation outgrew this model's window), so move there instead of compacting.
  // No-op (false) without a list, or if it's not in the list or already the one in use.
  switchTo(target, why) {
    const r = this.rotation
    if (!r) return false
    const i = r.list.indexOf(target)
    if (i < 0 || i === r.at) return false
    this.#next(why, () => i)
    return true
  }
  // Which model of the list to go on to after this one failed, for one request (tried: the places
  // tried, down: the providers that answered with an error, 400 or above). A provider that answered
  // with an error isn't asked again through its next model: the next one is from another provider.
  // The best-ranked of your models first (scoreOf: the next in a list is often a much smaller model,
  // and the work goes on with it), then the unranked ones in your order. Your #1 still starts each
  // message. When every provider has failed, the models not tried yet; when all have been tried,
  // simply the next one (round again).
  #pick(e, tried, down) {
    const r = this.rotation
    tried.add(r.at)
    if (e?.status >= 400) down.add(r.list[r.at].provider)
    const n = r.list.length
    const data = loadRankings()
    const order = [...Array(n - 1).keys()].map((k) => (r.at + k + 1) % n).map((i) => ({ i, t: r.list[i], score: (r.list[i].score ??= scoreOf(r.list[i].model, data)) })).sort(byRecord).map((x) => x.i) // stable: unranked keep your order; moved by each model's track record (record.js)
    const pool = [...order.filter((i) => !failedTest(r.list[i])), ...order.filter((i) => failedTest(r.list[i]))] // a failed test: later, not out
    const after = (ok) => pool.find(ok) ?? -1
    let i = after((i) => !tried.has(i) && !down.has(r.list[i].provider))
    if (i < 0) i = after((i) => !tried.has(i))
    if (i < 0) {
      tried.clear() // all tried: round again
      i = pool[0] ?? (r.at + 1) % n
    }
    return i
  }
  // A new message: back to #1 (unless it stays on the one that worked); #1 failed most of its work
  // (its track record, record.js): the first in your order that hasn't
  newMessage() {
    const r = this.rotation
    if (!r || r.next !== 'first') return
    const i = Math.max(0, r.list.findIndex((t) => !unreliable(t) && !failedTest(t)) >= 0 ? r.list.findIndex((t) => !unreliable(t) && !failedTest(t)) : r.list.findIndex((t) => !unreliable(t))) // a fresh failed test skips a model too, unless that leaves none
    if (r.at !== i) {
      if (i) {
        log('rotate', `${r.list[0].model} failed most of its recent work or its test: this message starts with ${r.list[i].model}`)
        this.onNotice?.(`↻ ${r.list[i].model} takes over from ${r.list[0].model} · ${r.list[0].model} failed its test or most of its recent tasks (/select_model to choose)`) // your order skipped: said, not hidden in a log
      }
      this.#use(r.list[(r.at = i)])
    }
  }
  // onUse(target): the model the next request goes to changed (its abilities and profile follow)
  #use(t) {
    const changed = this.model !== t.model || this.baseUrl !== normalizeBaseUrl(t.baseUrl)
    Object.assign(this, { baseUrl: normalizeBaseUrl(t.baseUrl), apiKey: t.apiKey, model: t.model, provider: t.provider })
    this.quirks = t.quirks ?? (t.quirks = {})
    if (changed) this.onUse?.(t)
  }
  // After a failure: go on to the next model? (then it's tried at once)
  #rotate(e, tries, pick) {
    const r = this.rotation
    if (!r) return false
    // at any failure; "after retries": a failure waiting can fix (a rate limit, an outage) is tried again first
    if (r.on === 'retries' && outage(e) && tries < r.retries) return false
    r.at = pick ? pick() : (r.at + 1) % r.list.length
    log('rotate', `${e.message.slice(0, 200)} → ${r.list[r.at].provider} · ${r.list[r.at].model}`)
    this.#use(r.list[r.at])
    return true
  }

  // The requests log (src/log.js): one request to the model, how it ended, and where it is in your
  // list of models (#2 of 3: a fallback).
  #record(req, sent, { error, reply, firstAt } = {}) {
    if (error) error.recorded = true
    if (!requestLog.on) return
    const r = this.rotation
    logRequest({
      ok: !error,
      stopped: error?.name === 'AbortError',
      purpose: this.purpose ?? 'chat',
      provider: this.provider ?? null,
      model: this.model,
      place: r ? r.at + 1 : 1,
      of: r ? r.list.length : 1,
      url: `${this.baseUrl}/chat/completions`,
      status: error ? (error.status ?? null) : 200,
      error: error?.message,
      errorBody: error?.body,
      ms: Date.now() - sent,
      firstTokenMs: firstAt ? firstAt - sent : undefined,
      usage: reply?.usage,
      finishReason: reply?.finishReason,
      request: req,
      reply: reply && { content: reply.content, reasoning: reply.reasoning, toolCalls: reply.toolCalls, ...(reply.raw && { raw: reply.raw }) }, // raw: the stream as it came, for a reply with nothing in it
    })
  }

  get tps() {
    return this.speed.ms ? Math.round(this.speed.tokens / (this.speed.ms / 1000)) : 0
  }

  async #fetch(url, init = {}, { signal, timeout = this.timeout } = {}) {
    const limit = AbortSignal.timeout(timeout)
    const headers = { 'content-type': 'application/json', ...(this.apiKey && { authorization: `Bearer ${this.apiKey}` }) }
    const t0 = Date.now()
    log('http', `→ ${init.method ?? 'GET'} ${url}`, init.body ?? '')
    let res
    try {
      res = await fetch(url, { ...init, headers, signal: signal ? AbortSignal.any([signal, limit]) : limit })
    } catch (e) {
      log('http', `✗ ${url} after ${Date.now() - t0}ms: ${e.name} ${e.cause?.code ?? ''} ${e.message}`)
      if (e.name === 'AbortError' || e.name === 'TimeoutError') throw e
      throw new Error(`cannot reach ${url} (${e.cause?.code || e.cause?.message || e.message})`)
    }
    log('http', `← ${res.status} ${url} in ${Date.now() - t0}ms`)
    if (!res.ok) {
      let body = await res.text().catch(() => '')
      log('http', `error body: ${body.slice(0, 5000)}`)
      const raw = body.slice(0, 20_000)
      const page = /^\s*</.test(body) // proxies and gateways answer with a web page
      if (page) body = /<title>([^<]*)/i.exec(body)?.[1]?.trim() ?? 'an HTML error page'
      const err = new Error(`${res.status} from ${url}: ${body.slice(0, 300)}${!raw.trim() ? '(the server gave no reason)' : ''}`)
      err.status = res.status
      err.page = page
      err.body = raw // all of it, for the requests log
      err.retryAfter = res.headers.get('retry-after') ?? /"retryDelay":\s*"(\d+)s"/.exec(body)?.[1] // Gemini says it in the body
      throw err
    }
    return res
  }

  async #json(url, init, timeout = 5000) {
    return (await this.#fetch(url, init, { timeout })).json()
  }

  async listModels(timeout = 60_000) {
    return (await this.modelEntries(timeout)).map((m) => m.id ?? m.name)
  }
  // The server's own entries for its models ({ id, owned_by, context_length, pricing… }, as it sends them).
  async modelEntries(timeout = 60_000) {
    if (this.cli) return (await cliModels(this.cli)).map((m) => ({ ...m, name: m.name ?? m.id })) // a coding CLI (clis.js): its own list
    const data = await this.#json(this.baseUrl + '/models', undefined, timeout)
    // { result: [...] } (Cloudflare's shape): there the id is an internal one and the name is the model's
    if (Array.isArray(data.result)) return data.result.filter((m) => m?.name).map((m) => ({ ...m, id: m.name }))
    return (Array.isArray(data) ? data : (data.data ?? data.models ?? [])).filter((m) => m && (m.id ?? m.name)) // a bare list too (Typhoon)
  }

  // Best effort: asks the server how big the loaded context window is.
  // What the server is, and the window it says: { size, server }. server: llama.cpp, lmstudio,
  // ollama, ollama-cloud, vllm, or null (a provider or proxy that doesn't say what it is). Only a
  // server that is one of these is treated as a model server on this machine or network; its
  // address (localhost, 192.168…) says nothing (a proxy there may serve Gemini).
  async contextSize() {
    if (this.cli) return { size: undefined, server: null }
    const root = this.baseUrl.replace(/\/v1$/, '')
    const host = new URL(root).hostname
    const n = (x) => (Number(x) > 0 ? Number(x) : undefined)
    const tries = [
      async () => {
        const p = await this.#json(root + '/props')
        if (p.default_generation_settings || 'n_ctx' in p) return { size: n(p.default_generation_settings?.n_ctx ?? p.n_ctx), server: 'llama.cpp' }
      },
      async () => {
        const m = await this.#json(`${root}/api/v0/models/${encodeURIComponent(this.model)}`)
        return { size: n(m.loaded_context_length ?? m.max_context_length), server: 'lmstudio' }
      },
      async () => {
        // Ollama (it answers /api/version), or Ollama's cloud (ollama.com): the window of the model
        // as loaded now, else its num_ctx, else on this machine Ollama's default and in the cloud
        // the model's own length
        const cloud = host === 'ollama.com' || host.endsWith('.ollama.com')
        if (!cloud) await this.#json(root + '/api/version')
        const ps = cloud ? null : await this.#json(root + '/api/ps').catch(() => null)
        const loaded = ps?.models?.find((m) => m.name === this.model || m.model === this.model)?.context_length
        const s = await this.#json(root + '/api/show', { method: 'POST', body: JSON.stringify({ model: this.model }) }).catch(() => null)
        const set = /num_ctx\s+(\d+)/.exec(s?.parameters ?? '')?.[1]
        const trained = Object.entries(s?.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1]
        return { size: n(loaded) ?? n(set) ?? (cloud ? n(trained) : s ? 4096 : undefined), server: cloud ? 'ollama-cloud' : 'ollama' }
      },
      async () => {
        const d = await this.#json(this.baseUrl + '/models')
        const m = (Array.isArray(d) ? d : (d.data ?? d.models ?? [])).find((x) => x.id === this.model || x.name === this.model)
        return { size: n(windowOf(m)), server: m?.owned_by === 'vllm' || m?.max_model_len ? 'vllm' : null }
      },
      async () => ({ size: n(windowOf(await this.#json(`${this.baseUrl}/models/${encodeURIComponent(this.model)}`))), server: null }),
    ]
    let server = null
    for (const t of tries) {
      try {
        const r = await t()
        if (r?.server) server ??= r.server
        if (r?.size) return { size: r.size, server: server ?? r.server ?? null }
      } catch {}
    }
    return { size: undefined, server }
  }

  // The settings page's Measure: one request far bigger than any window (about 2.2 million
  // tokens), which servers refuse with their limit in the error ("maximum context length is
  // 131072"). Refused requests aren't charged. If it's accepted (a window that big), it's stopped
  // at once. Returns { limit } | { over } (it took that many) | { error }. Not logged: it's 4 MB.
  async measureContext({ signal, tokens = 2_200_000 } = {}) {
    if (this.cli) return { error: 'a coding CLI keeps its own context' }
    const headers = { 'content-type': 'application/json', ...(this.apiKey && { authorization: `Bearer ${this.apiKey}` }) }
    const body = JSON.stringify({ model: this.model, messages: [{ role: 'user', content: 'a '.repeat(tokens) }], stream: true })
    const stop = new AbortController()
    let res
    try {
      res = await fetch(this.baseUrl + '/chat/completions', { method: 'POST', headers, body, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]) })
    } catch (e) {
      return { error: `couldn't send it: ${e.cause?.code || e.cause?.message || e.message}` }
    }
    if (res.ok) {
      stop.abort()
      return { over: tokens }
    }
    const text = await res.text().catch(() => '')
    const e = Object.assign(new Error(`${res.status} ${text.slice(0, 4000)}`), { status: res.status })
    const said = limitSaid(e)
    log('measure', `${this.model}: ${res.status}`, text.slice(0, 1000))
    if (said && !said.rate) return { limit: said.tokens }
    const why = /^\s*</.test(text) ? (/<title>([^<]*)/i.exec(text)?.[1]?.trim() ?? 'an HTML error page') : (() => {
      try {
        const j = JSON.parse(text)
        return j.error?.message ?? j.error ?? j.message ?? text
      } catch {
        return text
      }
    })()
    return { error: `${res.status}: ${String(why).slice(0, 300)}${said?.rate ? ' (a per-minute cap on the account, not the window)' : ''}` }
  }

  // Returns { content, reasoning, toolCalls, usage, finishReason, thinking }.
  // While streaming, onToken gets answer text and onReasoning gets thinking text.
  // With this.onRetry set (during tasks), any failure is retried after 1s, 2s, 4s, … (capped at
  // 60s, or the server's Retry-After) until it works or the signal aborts. onRetry(error, ms,
  // attempt) reports each wait; onRetry(null) reports the recovery.
  async chat(body, opts = {}) {
    this.refresh?.() // the settings and this model's profile as they are now (bin/heartcode.js)
    if (!this.onRetry) {
      return await this.#timed(body, opts)
    }
    let tries = 0 // of the model being tried now
    let round = 0 // models tried since the last wait (a whole round of them failing: a short pause)
    let hard = true // every failure in this round was one that waiting can't fix (see outage)
    let rounds = 0 // whole rounds of the list that failed
    const tried = new Set() // places in the model list tried for this request
    const down = new Set() // providers that answered it with an error (400 or above): their other models are skipped
    const blamed = new Set() // models already given a "no-answer" for this request
    const failures = new Map() // "provider/model" → its last failure, for this request (carried by the error thrown: e.failures)
    for (let attempt = 0; ; attempt++) {
      // The list moved on to a model whose window can't hold this request (a smaller one): not sent
      // to it as it is; the caller compacts the conversation for that model, then sends it (fit: the
      // caller can; agent.js).
      if (attempt && opts.fit && this.can?.context && tokensOf(body.messages, body.tools, this.tokenRatio) > this.can.context * COMPACT_SHARE) {
        throw Object.assign(new Error(`the conversation is too big for ${this.provider} · ${this.model} (~${tokensOf(body.messages, body.tools, this.tokenRatio)} tokens; its window is ${this.can.context})`), { tooBig: true })
      }
      if (attempt) this.onRetry(null) // the wait is over and the retried request is starting: drop the countdown, back to the normal spinner
      try {
        const r = await this.#timed(body, { ...opts, once: true })
        const said = (this.rotation?.list.length > 1 || (this.jobWorker && !body.messages?.some((m) => m.tool_calls))) && errorReply(r, body.messages) // one model: nobody to hand over to, so never (a mistaken match would only fail a real answer); a job's worker has others: its first reply
        if (said) opts.onRetract?.() // what was shown of it goes
        if (said) throw said // the provider's error as its words: a failure like any other (the next model, or waited on)
        // stopped by its provider's filter (content_filter, content-filter, SAFETY, refusal…: what it wrote is
        // its words, "The request was rejected…"): with other models, a failed request too; the next one answers
        if (this.rotation?.list.length > 1 && FILTERED.test(String(r.finishReason ?? ''))) {
          opts.onRetract?.()
          throw Object.assign(new Error(`its provider's content filter stopped the reply (finish_reason: ${r.finishReason})`), { status: 400, filtered: true })
        }
        const rot = this.rotation
        if (rot && rot.good !== rot.list[rot.at]) this.onSwitch?.((rot.good = rot.list[rot.at]))
        return r
      } catch (e) {
        if (e.name === 'AbortError' || opts.signal?.aborted) throw e
        this.onFail?.(e, { provider: this.provider, model: this.model }) // what it says is learned (a stated limit)
        failures.set(`${this.provider}/${this.model}`, e)
        e.failures = failures
        // its track record: refused the key, no such model, a bad request… once per request; an outage
        // (no connection, a timeout, a server error, a rate limit) isn't the model's doing
        const who = `${this.provider}/${this.model}`
        if (!outage(e) && !e.filtered && !(this.jobWorker && cantRun(e)) && !blamed.has(who)) blamed.add(who), record({ provider: this.provider, model: this.model }, 'no-answer') // (a filter is its provider's rule, not how the model does)
        // With a list of models, any failure makes way for the next one (another provider's first).
        // Without one, only what waiting can fix is tried again.
        if (!(this.rotation?.list.length > 1) && !outage(e)) throw e
        if (this.retryIf && !this.retryIf(e, tries)) throw e // headless: --max-retries for one model
        hard &&= !outage(e)
        tries++
        if (this.#rotate(e, tries, () => this.#pick(e, tried, down))) {
          tries = 0
          // ponytail: a 1s pause after a whole round fails (no connection at all: not thousands of
          // requests a minute); the user chose "round again at once"
          if (++round >= this.rotation.list.length) {
            if (hard) throw e // every model refused it outright: going round again won't change that
            if (this.retryIf && !this.retryIf(e, ++rounds)) throw e // headless: --max-retries whole rounds
            hard = true
            round = 0
            this.onRetry(e, 1000 * WAIT_SCALE, attempt + 1, this.target)
            await sleep(1000 * WAIT_SCALE, null, { signal: opts.signal })
          } else this.onRetry(e, 0, attempt + 1, this.target)
          continue
        }
        // a server error or no connection, again and again: waited out like a rate limit (the wait
        // grows to a minute), until it comes back or Esc — never given up on; unless the server
        // says it's out for longer than that (a day's quota used up): no use waiting a minute
        if (Number(e.retryAfter) > 60) throw e
        const wait = Math.min((Number(e.retryAfter) * 1000 * WAIT_SCALE) || this.retryBase * 2 ** (tries - 1), 60_000)
        log('retry', `attempt ${attempt + 1} failed, waiting ${wait}ms: ${e.message}`)
        this.onRetry(e, wait, attempt + 1)
        await sleep(wait, null, { signal: opts.signal })
      }
    }
  }

  // inFlight: when the request being waited on now was sent (null between requests), for the spinner.
  async #timed(body, opts) {
    this.inFlight = Date.now()
    try {
      if (this.cli) return await cliChat(this, body, opts) // a coding CLI (clis.js) answers it
      return await this.#chat(body, opts)
    } catch (e) {
      if (!e.recorded && this.last) this.#record(this.last.req, this.last.sent, { error: e }) // failed while the reply streamed in
      throw e
    } finally {
      this.inFlight = null
    }
  }

  // One request. Without `once`, rate limits and server errors get three quiet retries.
  async #chat(body, { onToken, onReasoning, onToolDelta, signal, once } = {}) {
    const req = { model: this.model, ...body }
    // a request that doesn't say (a review, a pick, a summary…) is streamed too, when it has no tools:
    // a model that goes silent is then given up on after idleMs, not after the whole timeout
    if (body.stream === undefined && !body.tools?.length && !this.quirks.noStream) req.stream = true
    const can = this.can && { ...this.can, vision: this.can.vision && !this.quirks.noImages }
    if (req.messages) req.messages = can ? fitFor(req.messages, can, this.model) : req.messages.map(({ writer, ...m }) => (Array.isArray(m.content) && m.content.some((p) => p.file) ? { ...m, content: m.content.map(({ file, ...p }) => p) } : m))
    if (can?.actions === 'guided') delete req.tools
    const thinks = Boolean(this.can?.thinking)
    // The model's thinking on its earlier steps (agent.js keeps it as reasoning_content): sent by the
    // name this provider sends it by (reasoning_content: DeepSeek, vLLM…; reasoning: OpenRouter,
    // Ollama), or not at all if it refused it once.
    if (req.messages?.some((m) => m.reasoning_content)) {
      const field = this.quirks.noReasoningBack ? null : (this.quirks.reasoningField ?? 'reasoning_content')
      req.messages = req.messages.map(({ reasoning_content, ...m }) => (reasoning_content && field ? { ...m, [field]: reasoning_content } : m))
    }
    // cache marks, for every provider: where the part that stays the same ends (the system prompt) and the
    // latest message. Providers that cache by themselves (OpenAI, DeepSeek, Gemini, Groq…) ignore them; those
    // that cache only when asked (Anthropic's models, Gemini's explicit cache, through OpenRouter and proxies)
    // then read the rest from their cache (~0.1× the price). One that refuses them: sent without, learned.
    const marked = !this.quirks.noCache && req.messages?.length > 1
    if (marked) req.messages = cacheMarks(req.messages)
    if (this.quirks.simpleSchemas && req.tools) req.tools = req.tools.map((t) => ({ ...t, function: { ...t.function, parameters: simpleSchema(t.function.parameters) } }))
    if (this.quirks.noTemperature) delete req.temperature
    if (this.effort && !this.quirks.noEffort) req.reasoning_effort = this.effort
    // Google's own Gemini (gemini-…, models/gemini-…) sends its thinking only when asked, in <thought> tags
    if (this.effort && /^(models\/)?gemini/.test(this.model) && !this.quirks.noThoughts) req.extra_body = { google: { thinking_config: { include_thoughts: true } } }
    if (req.stream && !this.quirks.noStreamUsage) req.stream_options = { include_usage: true } // token counts for the status bar
    if (req.tools?.length && !this.quirks.noParallel) req.parallel_tool_calls = true // several calls in one reply (llama.cpp's default is one)
    let res
    let sent
    let firstAt
    // a stream that stops sending: stalled (see idleMs)
    const idle = req.stream ? new AbortController() : null
    let timer
    const poke = () => {
      if (!idle) return
      clearTimeout(timer)
      timer = setTimeout(() => idle.abort(Object.assign(new Error(`${this.model} sent nothing for ${this.idleMs / 1000}s`), { name: 'TimeoutError' })), this.idleMs)
      timer.unref?.()
    }
    const stop = idle ? (signal ? AbortSignal.any([signal, idle.signal]) : idle.signal) : signal
    // not started answering in startMs: given up on like a failure (the next model of the list takes it)
    let startTimer = idle && setTimeout(() => idle.abort(Object.assign(new Error(`${this.model} didn't start answering within ${Math.round(this.startMs / 1000)}s`), { name: 'TimeoutError', notStarted: true })), this.startMs)
    startTimer?.unref?.()
    const started = () => startTimer && (clearTimeout(startTimer), (startTimer = null))
    try {
      for (let attempt = 0; ; attempt++) {
        sent = Date.now()
        this.last = { req, sent }
        try {
          poke()
          res = await this.#fetch(this.baseUrl + '/chat/completions', { method: 'POST', body: JSON.stringify(req) }, { signal: stop, timeout: idle ? 86_400_000 : this.timeout })
          break
        } catch (e) {
          this.#record(req, sent, { error: e })
          // Rate limits and server errors, the same set the OpenAI SDKs retry: wait (Retry-After, else 2s, 4s, 8s).
          if (once || !outage(e) || !e.status || attempt === 3 || signal?.aborted) throw e
          const wait = Math.min((Number(e.retryAfter) * 1000 * WAIT_SCALE) || 2000 * WAIT_SCALE * 2 ** attempt, 30_000)
          log('retry', `quiet retry ${attempt + 1} in ${wait}ms: ${e.message}`)
          await sleep(wait, null, { signal })
        }
      }
    } catch (e) {
      clearTimeout(timer), started()
      // A provider that refuses one part of the request (400, or 422 from the ones that check
      // requests against a schema): the same request without that part. Learned (onLearn: kept in
      // the model's profile) only when that works; else it's put back and the refusal stands. The
      // part the error names first; with none named, images (a model listed as seeing them that
      // doesn't take them here), then the thinking sent back.
      const refused = e.status === 400 || e.status === 422
      if (!refused || inputLimit(e, 1)) throw e // "too large": the caller sends less
      const said = String(e.body ?? e.message)
      const without = async (quirk) => {
        this.quirks[quirk] = true
        log('quirk', `${this.model}: sending it without what ${quirk} leaves out`)
        try {
          const r = await this.#chat(body, { onToken, onReasoning, onToolDelta, signal, once })
          this.onLearn?.(quirk)
          return r
        } catch (e2) {
          if (e2.status === 400 || e2.status === 422) delete this.quirks[quirk]
          throw e2.status === 400 || e2.status === 422 ? e : e2
        }
      }
      const reasoningSent = !this.quirks.noReasoningBack && req.messages?.some((m) => m.reasoning_content || m.reasoning)
      const imagesSent = !this.quirks.noImages && req.messages?.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'))
      if (/temperature/i.test(said) && 'temperature' in req && !this.quirks.noTemperature) return without('noTemperature')
      if (/reasoning_effort/.test(said) && 'reasoning_effort' in req && !this.quirks.noEffort) return without('noEffort')
      if (/extra_body|thinking_config|include_thoughts/i.test(said) && req.extra_body && !this.quirks.noThoughts) return without('noThoughts')
      if (/stream_options/.test(said) && req.stream_options && !this.quirks.noStreamUsage) return without('noStreamUsage')
      if (/parallel_tool_calls/.test(said) && req.parallel_tool_calls && !this.quirks.noParallel) return without('noParallel')
      if (/stream/i.test(said) && req.stream && body.stream === undefined && !this.quirks.noStream) return without('noStream') // streamed by HeartCode's choice: not again
      if (reasoningSent && /reasoning(?!_effort)/i.test(said)) return without('noReasoningBack')
      if (imagesSent && /image|vision|multimodal|modalit|content.{0,20}(type|part)/i.test(said)) return without('noImages')
      if (req.tools?.length && !this.quirks.simpleSchemas && /schema|function_declarations|parameters|additionalProperties|exclusiveM|minItems|unknown name|invalid.{0,40}(tool|function)|tools\[/i.test(said)) return without('simpleSchemas')
      if (imagesSent) return without('noImages')
      if (reasoningSent) return without('noReasoningBack')
      if (marked && /cache_control|cache|content.{0,30}(array|list|string|type)/i.test(said)) return without('noCache')
      if (marked) return without('noCache') // refused without naming it: the marks (they change the messages' shape) first
      if (req.parallel_tool_calls && !this.quirks.noParallel) return without('noParallel') // refused without naming it
      throw e
    }
    // Tokens the last request used (prompt + reply): what the status bar shows against the context size.
    // Speed counts from the first streamed token (or the request, if not streaming) to the end.
    const count = (r) => {
      if (r.usage?.prompt_tokens) this.onUsage?.(r.usage.prompt_tokens, estMessages(req.messages) + est(JSON.stringify(req.tools ?? '')))
      if ((this.purpose ?? 'chat') === 'chat') this.lastTokens = r.usage?.total_tokens || estMessages(req.messages) + est(r.content + r.reasoning) // the conversation's size: not a side request's (a review, the wrap-up, a lesson)
      // how much of the request the provider read from its cache, when it says (the status bar's "cache 82%")
      const cachedTok = r.usage?.prompt_tokens_details?.cached_tokens ?? r.usage?.cache_read_input_tokens
      if ((this.purpose ?? 'chat') === 'chat' && r.usage?.prompt_tokens && typeof cachedTok === 'number') this.cacheHit = Math.round((cachedTok / r.usage.prompt_tokens) * 100)
      const out = r.usage?.completion_tokens || est(r.content + r.reasoning + r.toolCalls.map((t) => t.function.arguments).join(''))
      this.onSpend?.(r.usage?.prompt_tokens || r.usage?.completion_tokens ? r.usage : { prompt_tokens: estMessages(req.messages), completion_tokens: out, estimated: true }) // usage and cost (usage.js)
      const ms = Date.now() - (firstAt ?? sent)
      if (out > 0 && ms > 0) {
        this.speed.tokens += out
        this.speed.ms += ms
        noteSpeed(this.provider, this.model, out, ms) // kept: the faster of two about as good goes first (rankings.js)
      }
      log('reply', `${this.model} in ${Date.now() - sent}ms`, { content: r.content, reasoning: r.reasoning, toolCalls: r.toolCalls, usage: r.usage, finishReason: r.finishReason })
      this.#record(req, sent, { reply: r, firstAt })
      return r
    }
    if (!req.stream) {
      const data = (await res.json()) ?? {}
      const choice = data.choices?.[0] ?? {}
      const msg = choice.message ?? {}
      this.#reasoningField(msg)
      const r = count(done(textOf(msg.content), textOf(msg.reasoning_content ?? msg.reasoning ?? msg.thinking), msg.tool_calls, data.usage, choice.finish_reason, thinks))
      if (msg.images?.length) r.images = msg.images // a model that makes images (OpenRouter: [{ image_url: { url: 'data:…' } }]), asked without streaming
      return r
    }

    poke()
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let content = ''
    let reasoning = ''
    let emitted = ''
    let thought = ''
    let usage
    let finishReason
    let sawDone = false
    let grace = null // a reply said it's finished: what's left of the stream (its token counts) for a moment, then done
    const calls = []
    let raw = '' // the stream as it came (its start), kept for a reply that turns out empty
    // A reply going round (a small model repeating itself, which could fill the window): checked
    // every 2000 characters of its thinking, its text and each call's arguments; cut where it began.
    let looped = null
    const checked = new Map()
    const watch = (what, text) => {
      if (looped || text.length - (checked.get(what) ?? 0) < 2000) return
      checked.set(what, text.length)
      const at = loopStart(text)
      if (at >= 0) looped = { what, at, sample: text.slice(-200).replace(/\s+/g, ' ').trim().slice(0, 120) }
    }
    const emit = (v) => {
      if (onToken && v.startsWith(emitted) && v.length > emitted.length) {
        onToken(v.slice(emitted.length))
        emitted = v
      }
    }
    for (;;) {
      let value, end
      try {
        ;({ value, done: end } = await reader.read())
      } catch (e) {
        clearTimeout(timer), started()
        throw e
      }
      poke()
      firstAt ??= Date.now()
      buf += end ? dec.decode() + '\n' : dec.decode(value, { stream: true }) // the end: its last line too, even without a line break after it
      let nl
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (raw.length < 100_000 && line) raw += line + '\n'
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (payload === '[DONE]') {
          sawDone = true
          break
        }
        let chunk
        try {
          chunk = JSON.parse(payload)
        } catch {
          continue
        }
        if (!chunk) continue
        if (chunk.error) {
          // an error sent in the stream: its status from its code, else a "too large" one as 400
          // (sent smaller, not again as it is), else a server error (tried again, a few times)
          clearTimeout(timer), started()
          const said = chunk.error.message ?? JSON.stringify(chunk.error)
          const code = Number(chunk.error.code ?? chunk.error.status)
          const err = Object.assign(new Error(`server error: ${said}`), { body: payload })
          err.status = code >= 400 && code < 600 ? code : 502
          if (err.status === 502 && inputLimit({ status: 400, message: said }, 1)) err.status = 400
          throw err
        }
        if (chunk.usage) usage = chunk.usage
        const ch = chunk.choices?.[0]
        if (!ch) continue
        if (ch.finish_reason) finishReason = ch.finish_reason
        // finished, and the connection kept open (some providers, some proxies): not waited on until it
        // counts as stalled (the answer then went to the next model too); the usage often comes just after
        if (ch.finish_reason && !grace) grace = setTimeout(() => reader.cancel().catch(() => {}), 3000)
        const d = ch.delta ?? ch.message ?? {} // some proxies send the whole message in a chunk
        // it answers: words, thinking, a tool call or the end (a first chunk with only its role, sent
        // before it queues the request, isn't an answer yet; nor a keep-alive)
        if (ch.finish_reason || d.content?.length || d.reasoning_content || d.reasoning || d.thinking || d.tool_calls?.length) started()
        this.#reasoningField(d)
        if (Array.isArray(d.content)) d.content = textOf(d.content)
        const r = textOf(d.reasoning_content || d.reasoning || d.thinking)
        if (r) {
          reasoning += r
          onReasoning?.(r)
          watch('reasoning', reasoning)
        }
        for (const tc of [d.tool_calls ?? []].flat()) {
          if (!tc) continue
          const i = tc.index ?? (tc.id ? calls.length : Math.max(calls.length - 1, 0))
          const call = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } })
          if (tc.id) call.id = tc.id
          if (tc.function?.name) call.function.name ||= tc.function.name
          if (tc.function?.arguments) call.function.arguments += argsText(tc.function.arguments)
          if (tc.extra_content) call.extra_content = { ...call.extra_content, ...tc.extra_content } // Gemini's thought_signature: refused next time without it
          onToolDelta?.(call.function.name, call.function.arguments, i, calls)
          watch(`call ${i}`, call.function.arguments)
        }
        if (typeof d.content === 'string' && d.content) {
          content += d.content
          const t = thinkOf(content)
          if (onReasoning && t.length > thought.length && t.startsWith(thought)) {
            onReasoning(t.slice(thought.length))
            thought = t
          }
          emit(visible(content, thinks))
          watch('content', content)
        }
        if (looped) break
      }
      if (looped) {
        await reader.cancel().catch(() => {}) // the server stops generating
        break
      }
      if (sawDone) {
        reader.cancel().catch(() => {}) // [DONE]: the reply is over, whether the connection is or not
        break
      }
      if (end) break
    }
    clearTimeout(grace)
    // closed with neither [DONE] nor a reason it ended: the connection ended early, the reply may be cut
    if (!looped && !sawDone && !finishReason) {
      finishReason = 'incomplete'
      log('reply', `${this.model}: the stream ended without [DONE] or a finish reason: the reply may be cut off`)
    }
    clearTimeout(timer), started()
    if (looped) {
      log('reply', `${this.model}: went into a loop in its ${looped.what} (cut after ${looped.at} characters): "${looped.sample}"`)
      if (looped.what === 'reasoning') reasoning = reasoning.slice(0, looped.at)
      if (looped.what === 'content') content = content.slice(0, looped.at)
    }
    const result = done(content, reasoning, looped ? [] : calls.filter(Boolean), usage, looped ? 'loop' : finishReason, thinks) // a call cut short isn't made
    if (looped) result.looped = looped.sample
    emit(result.content)
    if (!result.content.trim() && !result.toolCalls.length && !result.reasoning) {
      result.raw = raw // nothing read from it: what came, for the requests log
      log('reply', `${this.model}: an empty reply${usage?.completion_tokens ? ` of ${usage.completion_tokens} tokens` : ''}; the stream:`, raw.slice(0, 4000))
    }
    return count(result)
  }

  // The name this provider gives the model's thinking, to send it back by the same one.
  #reasoningField(d) {
    if (this.quirks.reasoningField) return
    if (d.reasoning_content) this.quirks.reasoningField = 'reasoning_content'
    else if (typeof d.reasoning === 'string' && d.reasoning) this.quirks.reasoningField = 'reasoning'
  }
}

// Where a text started going round: its newest 200 characters are already there 6+ times in its
// last 12,000 (a phrase or a block of up to 2000 characters, repeated). -1: it isn't.
export function loopStart(text) {
  if (text.length < 2000) return -1
  const probe = text.slice(-200)
  const win = text.slice(-12_000)
  let n = 0
  let first = -1
  for (let i = win.indexOf(probe); i !== -1; i = win.indexOf(probe, i + 1)) {
    n++
    if (first < 0) first = i
  }
  return n >= 6 ? text.length - win.length + first : -1
}

// A tool's arguments as the most limited providers take them (Gemini's function declarations):
// only types, properties, required, items, enum and descriptions; a choice of types (anyOf, oneOf,
// ["string", "null"]) becomes its first real one.
const KEEP = new Set(['type', 'properties', 'required', 'items', 'enum', 'description'])
export function simpleSchema(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return x
  const alt = x.anyOf ?? x.oneOf
  if (alt?.length) {
    const pick = alt.find((a) => a?.type !== 'null') ?? alt[0]
    return simpleSchema({ ...pick, ...(x.description && { description: x.description }) })
  }
  const out = {}
  for (const [k, v] of Object.entries(x)) {
    if (!KEEP.has(k)) continue
    if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v ?? {}).map(([n, s]) => [n, simpleSchema(s)]))
    else if (k === 'items') out.items = simpleSchema(Array.isArray(v) ? v[0] : v)
    else if (k === 'type' && Array.isArray(v)) out.type = v.find((y) => y !== 'null') ?? 'string'
    else out[k] = v
  }
  out.type ??= out.properties ? 'object' : 'string'
  if (Array.isArray(out.required) && out.properties) out.required = out.required.filter((r) => r in out.properties)
  return out
}

// Message content as text: a string, or a list of parts ({ type: 'text', text }).
const textOf = (c) => (Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('') : typeof c === 'string' ? c : (c?.text ?? ''))
// A call's arguments as the text they are meant to be (some servers send the object itself)
const argsText = (a) => (typeof a === 'string' ? a : JSON.stringify(a ?? {}))

function done(raw, reasoning, toolCalls, usage, finishReason, thinks) {
  // whatever a server sent: from here on every call has a name, its arguments as text and an id
  const calls = [toolCalls ?? []].flat().filter((c) => typeof c?.function?.name === 'string' && c.function.name)
  calls.forEach((c, i) => {
    c.function.arguments = argsText(c.function.arguments ?? '')
    c.id = String(c.id || callId(`${Date.now()}_${i}_${Math.random()}`))
  })
  return {
    content: stripThink(raw, thinks),
    reasoning: (reasoning || thinkOf(raw)).trim(),
    toolCalls: calls,
    usage,
    finishReason,
    thinking: Boolean(reasoning) || /<\/?think>/.test(raw),
  }
}
