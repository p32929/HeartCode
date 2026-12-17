// Matching a model's name to a ranking's entry for it, and a rough score for models no ranking knows.
// Names differ between a provider and a ranking ("models/gemini-3.6-flash" and "Gemini 3.6 Flash (High)"),
// so both are cut into words, and an entry is the model's when it has the same words, or those followed
// only by a size (or an effort tag), maybe after the maker's name. Ported from Nibedita's internal/rank
// (match.go, guess.go).

const DROP = new Set(['latest', 'preview', 'free', 'it', 'instruct', 'exp', 'chat'])
const EFFORT = new Set(['high', 'medium', 'low', 'xhigh', 'minimal', 'thinking', 'reasoning'])
const FAMILIES = new Set(['opus', 'sonnet', 'haiku'])
const MAKER = /^(?:[^\s/]*\/)+/ // a maker or router in front; never "480B/A35B" in a name with spaces
const MAKER_DOT = /^(?:[a-z]{2}\.)?(?:anthropic|openai|google|meta|mistral|deepseek|xai|amazon|cohere|qwen|moonshotai|zai|minimax)[.:]/ // "us.anthropic.claude-3", "openai:gpt-5"
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g // gpt-4o-2024-08-06
const MONTH_DAY = /[-_ ](?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g // gemini-2.5-pro-preview-06-05
const QUANT = /(?:^|[^a-z0-9])(?:nvfp4|bf16|fp8|fp16|fp4|int4|int8|awq|gptq|gguf)(?:[^a-z0-9]|$)/g // how the weights are stored is not another model
const DATED = /^(\d{4}|\d{6}|\d{8})$/ // 2512, 0127, 20250514
const NUMBER = /^\d+$/
const SIZE_UNIT = /^[abmkt]$/
const SIZE_SUFFIX = /^[mkbt]$/

const memo = new Map() // name → its words: thousands of models are matched against hundreds of entries, each cut once

// A name as words: "models/gemini-3.6-flash" and "Gemini 3.6 Flash (High)" are both "gemini 3 6 flash".
// Dated versions (2512, 0127) and words like latest, preview and free are left out.
export function words(name) {
  const k = String(name)
  const had = memo.get(k)
  if (had) return had
  const s = k
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(MAKER, '')
    .replace(MAKER_DOT, '')
    .replace(ISO_DATE, ' ')
    .replace(QUANT, ' ')
    .replace(MONTH_DAY, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
  let out = s.split(/[^a-z0-9]+/).filter((w) => w && !DROP.has(w) && !DATED.test(w))
  // "Claude 3.5 Sonnet" is "claude-sonnet-3.5" in another's list: the family goes before the version
  if (out.length > 2 && out[0] === 'claude') {
    for (let i = 2; i < out.length; i++) {
      if (FAMILIES.has(out[i]) && NUMBER.test(out[i - 1])) {
        out = ['claude', out[i], ...out.slice(1, i), ...out.slice(i + 1)]
        break
      }
    }
  }
  memo.set(k, out)
  return out
}

// rest is nothing but a size ("120 b", "a 12 b": a number with its unit, never a bare one: "gpt 5" is not
// "GPT-5.1") or, on a model that has a version, an effort tag ("high", "thinking")
const onlySize = (rest, tags) => rest.every((w, i) => (tags && EFFORT.has(w)) || SIZE_UNIT.test(w) || (NUMBER.test(w) && i + 1 < rest.length && SIZE_SUFFIX.test(rest[i + 1])))

// The indexes of the entries that are the model: the same words, or those followed only by a size, from the
// entry's first word or its second (a maker's name first: "NVIDIA-Nemotron-3-Super-120B-A12B")
export function match(model, entries) {
  const mine = words(model)
  if (!mine.length) return []
  const versioned = mine.some((w) => NUMBER.test(w))
  const at = []
  entries.forEach((e, i) => {
    const theirs = words(e)
    for (let from = 0; from <= 1; from++) {
      if (theirs.length < from + mine.length || !mine.every((w, k) => theirs[from + k] === w)) continue
      if (onlySize(theirs.slice(from + mine.length), versioned)) {
        at.push(i)
        break
      }
    }
  })
  return at
}

// ---- Guess: a rough 0 to 1 for models no ranking knows, from their names alone. Simple, and the same every time:
//   size: the "b" number in the name on a log scale (3b .16, 8b .30, 27b .48, 120b .69, 550b .91); an active
//     size ("a12b") counts with it, as the middle of the two; no size says .5
//   words: nano, tiny, micro, mini, lite, flash, small take .15 off; pro, max, ultra, opus, large add .15
//     (at most .3 either way)
//   newness: of models with the same name but for their version, the highest version gets .2 more, the lowest nothing
// ponytail: names only; a ranking or the model's own results replace it as soon as there is one.
const SIZE = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?:$|[^a-z])/
const ACTIVE = /(?:^|[^a-z0-9])a(\d+(?:\.\d+)?)b(?:$|[^a-z])/
const LOW = new Set(['nano', 'tiny', 'micro', 'mini', 'lite', 'flash', 'small'])
const HIGH = new Set(['pro', 'max', 'ultra', 'opus', 'large'])

function sizeScore(name) {
  const n = name.toLowerCase()
  const m = SIZE.exec(n)
  if (!m) return 0.5
  let b = Number(m[1])
  const a = ACTIVE.exec(n)
  if (a && Number(a[1]) > 0 && Number(a[1]) < b) b = Math.sqrt(b * Number(a[1]))
  return Math.min(1, Math.log10(Math.max(b, 1)) / 3)
}
const wordAdj = (name) => Math.max(-0.3, Math.min(0.3, words(name).reduce((adj, w) => adj + (LOW.has(w) ? -0.15 : HIGH.has(w) ? 0.15 : 0), 0)))

// A name without its version and size: its words up to the first number (the words after the version kept),
// and the version as one number: "gpt 5 1 codex" is family "gpt codex", 5.1. null without a version.
export function family(name) {
  const w = words(name)
  const rest = []
  const nums = []
  for (let i = 0; i < w.length; i++) {
    if (NUMBER.test(w[i])) {
      if (i + 1 < w.length && SIZE_SUFFIX.test(w[i + 1])) i++ // a size, not a version
      else if (nums.length < 2) nums.push(w[i])
    } else if (!SIZE_UNIT.test(w[i])) rest.push(w[i])
  }
  if (!nums.length) return null
  const v = Number(nums[0]) + (nums.length > 1 ? Number(nums[1]) / 10 ** nums[1].length : 0)
  return { family: rest.join(' '), version: v }
}

// pool: every model name that counts for "newest in its family" ({ family → [versions] }, built once by the caller)
export function familyVersions(names) {
  const by = new Map()
  for (const n of names) {
    const f = family(n)
    if (f) by.has(f.family) ? by.get(f.family).push(f.version) : by.set(f.family, [f.version])
  }
  return by
}

export function guess(name, byFamily) {
  let s = sizeScore(name) + wordAdj(name)
  const f = family(name)
  if (f) {
    const vs = [f.version, ...(byFamily?.get(f.family) ?? [])]
    const lo = Math.min(...vs)
    const hi = Math.max(...vs)
    if (hi > lo) s += (0.2 * (f.version - lo)) / (hi - lo)
  }
  return Math.max(0, Math.min(1, s))
}
