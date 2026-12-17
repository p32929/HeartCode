// Tool calls that come in broken (small models especially), mended where what was meant is clear:
// JSON in fences or with trailing commas, single quotes, raw line breaks; arguments as JSON inside
// a string; a tool name in the wrong case, with - for _, or with a namespace; argument names that
// are close to the schema's (only when exactly one fits). What can't be mended is said exactly.
// Driven by the tools' own JSON schemas: no list per tool.

// JSON text mended: single quotes → double, raw line breaks and tabs in strings escaped, a lone \
// doubled, commas before } or ] dropped.
function mend(t) {
  let out = ''
  let q = ''
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (q) {
      if (ch === '\\') {
        const n = t[++i] ?? ''
        out += n === "'" ? "'" : '"\\/bfnrtu'.includes(n) && n ? `\\${n}` : `\\\\${n}`
      } else if (ch === q) (out += '"'), (q = '')
      else if (ch === '"') out += '\\"'
      else if (ch === '\n') out += '\\n'
      else if (ch === '\r') out += '\\r'
      else if (ch === '\t') out += '\\t'
      else if (ch < ' ') out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
      else out += ch
    } else if (ch === '"' || ch === "'") (q = ch), (out += '"')
    else if (ch === ',' && /^\s*[}\]]/.test(t.slice(i + 1))) continue
    else out += ch
  }
  return out
}

// { value, fixed } (fixed: what was mended), or { error } with the parser's words.
export function repairJson(text) {
  if (text && typeof text === 'object') return { value: text, fixed: [] } // already parsed
  let t = String(text ?? '').trim()
  if (!t) return { value: {}, fixed: [] }
  const fixed = []
  const fence = /^```[\w-]*\s*\n?([\s\S]*?)\n?\s*```$/.exec(t)
  if (fence) (t = fence[1].trim()), fixed.push('markdown fences taken off')
  else if (!t.startsWith('"')) {
    const a = t.indexOf('{')
    const b = t.lastIndexOf('}')
    if (a >= 0 && b > a && (a > 0 || b < t.length - 1)) (t = t.slice(a, b + 1)), fixed.push('text around the JSON taken off')
  }
  let v
  try {
    v = JSON.parse(t)
  } catch (e) {
    const m = mend(t)
    try {
      if (m === t) throw e
      v = JSON.parse(m)
      fixed.push('quotes, commas or line breaks in the JSON mended')
    } catch {
      return { error: e.message }
    }
  }
  if (typeof v === 'string') {
    const r = repairJson(v) // JSON inside a string
    if (!r.error && v.trim()) return { value: r.value, fixed: [...fixed, 'the arguments were JSON inside a string', ...r.fixed] }
  }
  return { value: v, fixed }
}

const words = (k) => k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[_\-\s]+/).filter(Boolean)
// Whether an argument name is a close alias of a property: the same words joined (filePath, file_path),
// one's words among the other's (file / file_path), a prefix (comm / command) or an abbreviation
// that keeps its first and last letter (cmd / command).
function alike(k, p) {
  const a = words(k)
  const b = words(p)
  const x = a.join('')
  const y = b.join('')
  if (x === y) return true
  if (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w))) return true
  if (x.length >= 3 && y.startsWith(x)) return true
  let at = 0
  for (const ch of y) if (ch === x[at]) at++
  return x.length >= 3 && at === x.length && x[0] === y[0] && x.at(-1) === y.at(-1)
}
const typeOk = (t, v) => ({ string: typeof v === 'string', number: typeof v === 'number', integer: Number.isInteger(v), boolean: typeof v === 'boolean', array: Array.isArray(v), object: v !== null && typeof v === 'object' && !Array.isArray(v) })[t] ?? true
const fits = (p, v) => { const ty = [p?.type ?? []].flat(); return !ty.length || ty.some((t) => typeOk(t, v)) }

// Unknown argument names renamed to the one property they're alike, when that's exactly one that
// isn't given yet and the value fits it. Returns the notes of what was renamed.
function renameAliases(schema, a) {
  const props = schema?.properties
  if (!props) return []
  const fixed = []
  for (const k of Object.keys(a)) {
    if (props[k]) continue
    const hit = Object.keys(props).filter((p) => a[p] === undefined && alike(k, p) && fits(props[p], a[k]))
    if (hit.length === 1) (a[hit[0]] = a[k]), delete a[k], fixed.push(`"${k}" → "${hit[0]}"`)
  }
  return fixed
}

// A call mended: { name, args, fixed } (fixed: notes on what was mended), or { name, error } with what is
// wrong, and for a known tool a correct example call. defs: [{ name, parameters }] (what's offered).
export function repairCall(name, text, defs) {
  const fixed = []
  let def = defs.find((d) => d.name === name)
  if (!def && !/^mcp__/.test(name)) {
    const key = (n) => n.toLowerCase().replace(/-/g, '_')
    const bare = key(name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf(':'), name.lastIndexOf('/')) + 1)) // functions.read_file, default_api:read_file
    const hits = defs.filter((d) => key(d.name) === bare)
    if (hits.length === 1) (def = hits[0]), fixed.push(`the tool "${name}" is "${def.name}"`)
  }
  const tool = def?.name ?? name
  const r = repairJson(text)
  const example = def ? `\nA correct call: ${exampleCall(def)}` : ''
  if (r.error) return { name: tool, error: `error: ${tool}'s arguments are not valid JSON (${r.error}). They were: ${String(text).replace(/\s+/g, ' ').slice(0, 200)}. Send one JSON object with double quotes, like the example.${example}` }
  if (!r.value || typeof r.value !== 'object' || Array.isArray(r.value)) return { name: tool, error: `error: ${tool}'s arguments must be one JSON object, not ${Array.isArray(r.value) ? 'a list' : r.value === null ? 'null' : `a ${typeof r.value}`}.${example}` }
  const args = { ...r.value }
  fixed.push(...r.fixed, ...(def ? renameAliases(def.parameters, args) : []).map((x) => `the argument ${x}`))
  return { name: tool, args, fixed }
}

// What is wrong with a call to a tool: a required argument left out, a text or number that is an object
// or a list. [] when it fits, or when an argument isn't one of its own (a form the tool takes itself:
// edit_file's edits). Said with a correct example.
export function callProblems(def, a) {
  const props = def?.parameters?.properties ?? {}
  if (!a || typeof a !== 'object' || Object.keys(a).some((k) => !props[k])) return []
  const out = (def.parameters.required ?? []).filter((k) => a[k] === undefined || a[k] === null).map((k) => `"${k}" is required`)
  for (const [k, v] of Object.entries(a)) {
    const ty = props[k]?.type
    if (v !== null && typeof v === 'object' && (ty === 'string' || ty === 'integer' || ty === 'number') && !(ty === 'string' && Array.isArray(v))) out.push(`"${k}" must be ${ty === 'string' ? 'text' : 'a number'}, not ${Array.isArray(v) ? 'a list' : 'an object'}`)
  }
  return out
}

// A value for a property from its type and name, plausible enough to show the form.
const SAMPLE = [[/path|file|dir|folder/, 'src/index.js'], [/command|cmd/, 'npm test'], [/url|link/, 'https://example.com'], [/query|search|pattern|look/, 'what to look for'], [/name|title|header|question/, 'name']]
function sample(key, p = {}) {
  if (p.enum) return p.enum[0]
  const t = [p.type ?? 'string'].flat()[0]
  if (t === 'integer' || t === 'number') return p.minimum ?? 1
  if (t === 'boolean') return true
  if (t === 'array') return [sample(key, p.items ?? {})]
  if (t === 'object') return Object.fromEntries((p.required ?? []).map((k) => [k, sample(k, p.properties?.[k])]))
  return SAMPLE.find(([re]) => re.test(key.toLowerCase()))?.[1] ?? 'text'
}

// One correct call for a tool, from its schema: `name {"required":"values"}` (its first argument when none are required).
export function exampleCall(def) {
  const props = def.parameters?.properties ?? {}
  const keys = def.parameters?.required?.length ? def.parameters.required : Object.keys(props).slice(0, 1)
  return `${def.name} ${JSON.stringify(Object.fromEntries(keys.map((k) => [k, sample(k, props[k])])))}`
}
