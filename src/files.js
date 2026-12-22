// The project's files, read the slow way: listing a folder of any size, searching every file, walking its folders,
// copying the project. Plain code with no other part of HeartCode in it: run in a worker (work.js), so a huge
// folder never stops the screen, the keys or Esc. The quick, bounded uses call it directly.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const IGNORE = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.venv', 'venv', '__pycache__', 'target', '.cache', '.DS_Store'])
// HeartCode's own records in a project: not the project's files
export const OWN_DATA = /^\.heartcode\/(?:sessions|outputs|worktrees)(?:\/|$)|^\.heartcode\/models\.json$/
export const isBinary = (buf) => buf.subarray(0, 8000).includes(0)
const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n) + '…' : String(s))

// The real place a path points to, its links followed; the part that doesn't exist yet, as it is
export function realOf(p) {
  for (let q = p; ; q = path.dirname(q)) {
    try {
      return path.join(fs.realpathSync.native(q), path.relative(q, p))
    } catch {
      if (q === path.dirname(q)) return p
    }
  }
}
// a path whose real place is in the project
export const insideReal = (root, p) => ((r, top) => r === top || r.startsWith(top + path.sep))(realOf(p), realOf(root))

// The project's files (git's list when it's a repository: what .gitignore leaves out isn't in it), sorted, at most `limit`
export function listFiles(root, limit = 2000) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20 })
    const names = out.split('\0').filter((f) => f && !OWN_DATA.test(f)).sort() // not HeartCode's own records
    const files = []
    for (const f of names) {
      if (files.length >= limit) break
      if (fs.existsSync(path.join(root, f))) files.push(f) // only as many looked at as are given
    }
    return files
  } catch {}
  const files = []
  const walk = (dir) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (files.length >= limit) return
      if (IGNORE.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && !OWN_DATA.test(path.relative(root, p).split(path.sep).join('/'))) files.push(path.relative(root, p)) // not HeartCode's own records
    }
  }
  walk(root)
  return files.sort()
}

// One folder's entries, all of them: folders end in "/", what .gitignore leaves out says "(ignored)". Names only,
// at most `limit`. { entries, more } or { error }
export function folderEntries(root, abs, limit = 200) {
  let entries
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true })
  } catch (e) {
    return { error: e.code === 'ENOENT' ? `no folder ${path.relative(root, abs) || abs}` : e.code === 'ENOTDIR' ? `${path.relative(root, abs) || abs} is a file, not a folder` : e.message }
  }
  let ignored = null // the entries .gitignore leaves out ("node_modules/", "dist/", ".env")
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', abs], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })
    ignored = new Set(out.split('\0').filter(Boolean).map((f) => f.replace(/\/$/, '')))
  } catch {}
  const here = path.relative(root, abs)
  const names = entries
    .map((e) => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && fs.statSync(path.join(abs, e.name), { throwIfNoEntry: false })?.isDirectory()) }))
    .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name))
  const shown = names.slice(0, limit).map(({ name, dir }) => {
    const p = path.join(here, name).split(path.sep).join('/')
    const off = ignored ? ignored.has(p) : IGNORE.has(name)
    return `${name}${dir ? '/' : ''}${off && name !== '.git' ? ' (ignored)' : ''}`
  })
  return { entries: shown, more: Math.max(0, names.length - limit) }
}

// Each file's size and modification time ("size:mtime"), to see after a message what it changed
export function fileState(root, limit = 20_000) {
  const m = new Map()
  for (const f of listFiles(root, limit)) {
    try {
      const st = fs.statSync(path.join(root, f))
      m.set(f, `${st.size}:${Math.floor(st.mtimeMs)}`)
    } catch {}
  }
  return m
}

// Every folder in the project (relative paths), the ignored ones (.git, node_modules…) and HeartCode's own left out
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.venv', 'venv', '__pycache__', 'target', '.cache', '.gradle', '.idea'])
export function foldersOf(root) {
  const out = new Set()
  const walk = (rel, depth) => {
    if (out.size > 20_000 || depth > 12) return
    let entries = []
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory() || IGNORED_DIRS.has(e.name) || e.name === '.heartcode') continue
      const r = rel ? `${rel}/${e.name}` : e.name
      out.add(r)
      walk(r, depth + 1)
    }
  }
  walk('', 0)
  return out
}

// The files that may hold a plain-text query: git's own search (fast, every tracked and untracked file, ignored
// ones left out), or null (not a git folder, no git: every file is read)
function gitCandidates(base, query, ci) {
  try {
    const out = execFileSync('git', ['grep', '-l', '-z', '-I', '--untracked', '-F', ...(ci ? ['-i'] : []), '-e', query], { cwd: base, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20 })
    return out.split('\0').filter((f) => f && !OWN_DATA.test(f))
  } catch (e) {
    return e.status === 1 ? [] : null // 1: nothing has it
  }
}

// The search itself (tools.js searchFiles says what to search): the matching lines, each with `around` lines of
// context, every file (or the one given). { hits: [lines], searched, stopped }
export function searchScan({ root, base, query, re, plain, ci, around, limit, prefix, only, file, away, abs }) {
  const hits = []
  let found = 0
  let searched = 0
  const some = file ? null : plain ? gitCandidates(base, query, ci) : null
  const all = file ? [file] : (some ?? listFiles(base, Infinity)).map((f) => (away ? path.join(abs, f) : f))
  for (const f of all) {
    if (prefix && f !== prefix && !f.startsWith(prefix + '/')) continue
    if (only && !only.test(f)) continue
    searched++
    let buf
    try {
      if (fs.lstatSync(path.resolve(root, f)).isSymbolicLink() && !insideReal(root, path.resolve(root, f))) continue // a link out of the project: not searched through
      buf = fs.readFileSync(path.resolve(root, f))
    } catch {
      continue
    }
    if (buf.length > 1 << 20 || isBinary(buf)) continue
    const lines = buf.toString('utf8').split('\n')
    let shown = -1 // the last line already shown (context lines overlap)
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue
      if (around && shown >= 0 && i - around > shown + 1) hits.push('--')
      for (let k = Math.max(shown + 1, i - around); k < i; k++) hits.push(`${f}-${k + 1}- ${clip(lines[k].trim(), 200)}`)
      hits.push(`${f}:${i + 1}: ${clip(lines[i].trim(), 200)}`)
      shown = i
      for (let k = i + 1; k <= Math.min(lines.length - 1, i + around) && !re.test(lines[k]); k++) (hits.push(`${f}-${k + 1}- ${clip(lines[k].trim(), 200)}`), (shown = k))
      if (++found >= limit) return { hits, searched, stopped: true }
    }
    if (shown >= 0 && around) hits.push('--')
  }
  if (some && !hits.length && !searched) searched = listFiles(base, Infinity).length // git found it in none: every file was looked at
  return { hits, searched, stopped: false }
}

// A copy of the project in `dir` (made by the caller), without node_modules, .git and HeartCode's own folder;
// node_modules linked (a junction: Windows needs no admin rights for it)
export function copyTree(root, dir) {
  fs.cpSync(root, dir, { recursive: true, filter: (src) => src === root || !['node_modules', '.git', '.heartcode'].includes(path.basename(src)) })
  if (fs.existsSync(path.join(root, 'node_modules'))) fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  return dir
}
