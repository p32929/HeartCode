// A map of the project for the system prompt: its code files, each with the names it declares (outline.js),
// the most used first (how many other files name them), within a budget of characters. The model knows where
// things are without searching first (Aider's repo map, by line patterns and word counts instead of a parser).
// Kept per file by its modification time: a message later, only what changed is read again.
import fs from 'node:fs'
import path from 'node:path'
import { listFiles } from './files.js'
import { work } from './work.js'
import { outline, langOf } from './outline.js'

const cache = new Map() // abs → { sig, names, words }
const MAX_FILE = 256_000

function fileInfo(root, rel) {
  const abs = path.join(root, rel)
  let st
  try {
    st = fs.statSync(abs)
  } catch {
    return null
  }
  if (st.size > MAX_FILE) return null
  const sig = `${st.mtimeMs}:${st.size}`
  const was = cache.get(abs)
  if (was?.sig === sig) return was
  let text
  try {
    text = fs.readFileSync(abs, 'utf8')
  } catch {
    return null
  }
  // the top level and a class's methods (not a function's own helpers); what other files can use first
  const lang = langOf(rel)
  const items = outline(text, rel).filter((x) => x.indent === 0 || (x.indent <= 4 && /^(async\s+)?(static\s+)?[\w$#]+\s*\(|^(pub\s+)?(async\s+)?(fn|def)\b|^(public|internal)\b/.test(x.text)))
  const shared = (x) => (lang === 'js' ? /^export\b/.test(x.text) || x.indent > 0 : lang === 'go' ? /^[A-Z]/.test(x.name) : lang === 'rs' ? /^pub\b/.test(x.text) : lang === 'py' ? !x.name.startsWith('_') : true)
  const names = [...new Map(items.filter((x) => x.name.length > 2).map((x) => [x.name, shared(x) && (x.indent === 0 ? 2 : 1)])).entries()].map(([name, open]) => ({ name, open }))
    .filter((n) => n.name !== 'constructor')
  // the names this file uses from others: called (name(), name.x, x.name) or imported, not any word
  const words = new Set([...text.matchAll(/(?:\.|\b)([A-Za-z_$][\w$]{2,})(?=\s*[(.<]|\s*,?\s*[}\n])/g)].map((m) => m[1]))
  const info = { sig, names, words }
  cache.set(abs, info)
  return info
}

// The same in a worker (listing and reading every code file there): the main thread never waits for it. The names it
// read come back with it, for knownNames
const fromWorker = new Map() // root → [{ file, name }]
export async function repoMapLater(root, chars) {
  const { map, known } = await work('repomap', { root, chars })
  fromWorker.set(root.replace(/[\\/]+$/, ''), known)
  return map
}

// The map, or '' (no code files, or too few to need one). chars: the budget.
export function repoMap(root, chars = 8000, listed) {
  const files = (listed ?? listFiles(root, 2000)).filter((f) => langOf(f) && !/(^|\/)(node_modules|dist|build|vendor|\.min\.)/.test(f))
  if (files.length < 5) return ''
  const infos = files.map((f) => [f, fileInfo(root, f)]).filter(([, i]) => i?.names.length)
  // each name: in how many other files it's used (the ones others can use count fully, the rest a little)
  const used = new Map()
  for (const [, i] of infos) for (const n of i.names) used.set(n.name, 0)
  for (const [, i] of infos) for (const w of i.words) if (used.has(w)) used.set(w, used.get(w) + 1)
  const weight = (n) => Math.max(0, used.get(n.name) - 1) * (n.open === 2 ? 1 : n.open ? 0.5 : 0.2)
  const ranked = infos
    .map(([f, i]) => {
      const names = [...i.names].sort((a, b) => Number(b.open) - Number(a.open) || weight(b) - weight(a)).map((n) => n.name)
      return { f, names, score: i.names.reduce((a, n) => a + weight(n), 0) }
    })
    .sort((a, b) => b.score - a.score || a.f.localeCompare(b.f))
  const lines = []
  let size = 0
  for (const { f, names } of ranked) {
    const line = `${f}: ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, +${names.length - 12}` : ''}`
    if (size + line.length + 1 > chars) break
    lines.push(line)
    size += line.length + 1
  }
  const left = ranked.length - lines.length
  return lines.length ? lines.join('\n') + (left ? `\n(${left} more file${left === 1 ? '' : 's'}: list_files and read_file outline)` : '') : ''
}

// The names the map has read so far (repoMap fills it): [{ file, name }] of what other files can use, from the cache
// alone: no disk, no git. Empty until the first map is built.
export function knownNames(root) {
  const had = fromWorker.get(root.replace(/[\\/]+$/, '')) // the last map made in a worker
  if (had) return had
  const out = []
  const prefix = root.replace(/[\\/]+$/, '') + path.sep
  for (const [abs, info] of cache) if (abs.startsWith(prefix)) for (const n of info.names) if (n.open === 2) out.push({ file: abs.slice(prefix.length).split(path.sep).join('/'), name: n.name })
  return out
}
