// The model checks its own work: what runs after an edit or before "done", each only when its condition is met.
// Type errors of the edited files (typeCheck), a name that already exists elsewhere (similarHelper), a diff's
// leftovers (cleanupFindings), tests for new code (testsNote), a bug fix started without reproducing it (bugFix).
// No model is asked here; these are plain code, so they cost milliseconds (the type checker runs in the background).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnCmd, onPath } from './spawn.js'
import { outline, langOf } from './outline.js'
import { knownNames } from './repomap.js'
import { listFilesAsync } from './tools.js'
import { diffLines } from './ui.js'
import { prompt } from './prompts.js'
import { log } from './log.js'

const posix = (p) => p.split(path.sep).join('/')
const DOC = /\.(md|mdx|txt|rst|adoc)$/i
export const isTestFile = (f) => /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.\w+$|(^|\/)test_[^/]*\.py$|_test\.(go|py|rs)$|Tests?\.(java|kt|cs|swift)$/i.test(posix(f))

// ── 23. Type errors of the edited files ─────────────────────────────────────────────────────────────────
// The project's own checker, found from its files: tsc with the project's tsconfig (incremental, its build info
// in the temp folder), cargo check, go vet, pyright or mypy when installed. Null: none for this file.
const bin = (root, name) => {
  for (let dir = root; ; dir = path.dirname(dir)) {
    for (const f of process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`] : [name]) {
      const p = path.join(dir, 'node_modules', '.bin', f)
      if (fs.existsSync(p)) return p
    }
    if (path.dirname(dir) === dir) break
  }
  return onPath(name)
}
const nearest = (root, rel, file) => {
  for (let dir = path.dirname(path.resolve(root, rel)); dir.startsWith(root); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, file))) return dir
    if (dir === root) break
  }
  return null
}
export function checkerFor(root, rel) {
  const ext = path.extname(rel).toLowerCase()
  const cache = path.join(os.tmpdir(), 'heartcode-types')
  const id = createHash('sha1').update(root).digest('hex').slice(0, 12)
  if (/^\.(ts|tsx|mts|cts)$/.test(ext)) {
    const dir = nearest(root, rel, 'tsconfig.json')
    const tsc = dir && bin(root, 'tsc')
    if (tsc) return { name: 'tsc', cmd: tsc, args: ['--noEmit', '--incremental', '--tsBuildInfoFile', path.join(cache, `${id}.tsbuildinfo`), '-p', path.join(dir, 'tsconfig.json'), '--pretty', 'false'], cwd: root }
  }
  if (ext === '.rs' && (nearest(root, rel, 'Cargo.toml') ?? false) && onPath('cargo')) return { name: 'cargo check', cmd: 'cargo', args: ['check', '--message-format', 'short', '--quiet'], cwd: nearest(root, rel, 'Cargo.toml') }
  if (ext === '.go' && nearest(root, rel, 'go.mod') && onPath('go')) return { name: 'go vet', cmd: 'go', args: ['vet', './...'], cwd: nearest(root, rel, 'go.mod') }
  if (ext === '.py') {
    if (onPath('pyright')) return { name: 'pyright', cmd: onPath('pyright'), args: [rel], cwd: root }
    if (onPath('mypy')) return { name: 'mypy', cmd: onPath('mypy'), args: ['--no-error-summary', '--show-column-numbers', '--cache-dir', path.join(cache, `${id}-mypy`), rel], cwd: root }
  }
  return null
}

// One at a time per project folder (two edits close together: the second check starts when the first ends)
const chains = new Map()
// The checker's errors that name the files edited this message, or ''. Never rejects.
export function typeCheck(s, rel) {
  const k = checkerFor(s.root, rel)
  if (!k) return null
  const edited = [...new Set([rel, ...(s.changed ?? [])])].map((f) => posix(path.relative(s.root, path.resolve(s.root, f))))
  const run = () =>
    new Promise((resolve) => {
      fs.mkdirSync(path.join(os.tmpdir(), 'heartcode-types'), { recursive: true })
      let out = ''
      let child
      try {
        child = spawnCmd(k.cmd, k.args, { cwd: k.cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', NO_COLOR: '1' } })
      } catch {
        return resolve('')
      }
      const timer = setTimeout(() => child.kill(), 120_000)
      child.stdout.on('data', (d) => (out += d))
      child.stderr.on('data', (d) => (out += d))
      child.on('error', () => (clearTimeout(timer), resolve('')))
      child.on('close', () => {
        clearTimeout(timer)
        const abs = (f) => posix(path.resolve(s.root, f))
        const lines = out
          .replace(/\x1b\[[0-9;]*m/g, '')
          .split('\n')
          .filter((l) => (/\berror\b/i.test(l) || /:\d+:\d+: /.test(l)) && edited.some((f) => l.includes(f) || l.includes(abs(f))))
          .map((l) => l.trim().slice(0, 300))
        log('types', `${k.name} on ${edited.join(', ')}: ${lines.length} error line(s)${lines.length ? '' : `; its output: ${out.trim().slice(0, 200)}`}`)
        resolve(lines.length ? prompt('agent/type-errors', { checker: k.name, errors: lines.slice(0, 15).join('\n'), more: lines.length > 15 ? `(${lines.length - 15} more)` : '' }) : '')
      })
    })
  const was = chains.get(s.root) ?? Promise.resolve()
  const p = was.then(run, run)
  chains.set(s.root, p.catch(() => {}))
  return p
}

// The check's result for an edit: waited for up to `wait` ms; later than that it goes into s.typeLate and comes with a
// later tool result (typeLate). null: nothing to check here, or not ready yet; '' nothing wrong.
export async function typeNote(s, rel, wait = 1500) {
  const p = typeCheck(s, rel)
  if (!p) return null
  let t
  const got = await Promise.race([p, new Promise((r) => (t = setTimeout(r, wait, null)))])
  clearTimeout(t)
  if (got !== null) return got
  const job = { done: false, note: '' }
  ;(s.typeLate ??= []).push(job)
  job.promise = p.then((n) => ((job.note = n), (job.done = true)))
  return null
}
// What finished since: added to the next tool result. wait: also wait for the ones still running (before "done")
export async function typeLate(s, wait = false) {
  const jobs = s.typeLate
  if (!jobs?.length) return ''
  if (wait) await Promise.all(jobs.map((j) => j.promise))
  const done = jobs.filter((j) => j.done)
  s.typeLate = jobs.filter((j) => !j.done)
  return [...new Set(done.map((j) => j.note).filter(Boolean))].map((n) => `\n\n${n}`).join('')
}

// ── functions an edit adds ──────────────────────────────────────────────────────────────────────────────
const NOT_FUNCTION = /^(export\s+)?(default\s+)?(abstract\s+)?(pub\s+)?(class|interface|type|enum|namespace|struct|trait|mod|impl|object|module)\b/
const topNames = (text, rel) => new Set(outline(text ?? '', rel).filter((x) => x.indent === 0 && !NOT_FUNCTION.test(x.text)).map((x) => x.name))
// the top-level functions a text has that the one before didn't
export const newFunctions = (rel, before, after) => {
  if (!langOf(rel) || isTestFile(rel)) return []
  const was = topNames(before, rel)
  return [...topNames(after, rel)].filter((n) => !was.has(n))
}

// ── 25. A function like it already exists ───────────────────────────────────────────────────────────────
const wordsOf = (name) =>
  new Set(
    name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[^A-Za-z0-9]+/)
      .map((w) => w.toLowerCase().replace(/(?<=.{3})s$/, ''))
      .filter(Boolean),
  )
// the same words, or one's words are all in the other's with one more at most (parseDate, parseDates, parseDateString)
export function closeNames(a, b) {
  const A = wordsOf(a)
  const B = wordsOf(b)
  const both = [...A].filter((w) => B.has(w)).length
  const least = Math.min(A.size, B.size)
  if (a.toLowerCase() === b.toLowerCase()) return a.length >= 8 || A.size >= 2
  return least >= 2 && both === least && Math.max(A.size, B.size) - least <= 1
}
export function similarHelper(root, rel, names) {
  if (!names.length) return ''
  const known = knownNames(root).filter((k) => k.file !== rel && !isTestFile(k.file))
  const found = []
  for (const n of names) {
    const hit = known.find((k) => closeNames(n, k.name))
    if (hit) found.push(`${n} → ${hit.name} in ${hit.file}`)
  }
  return found.length ? prompt('agent/similar-helper', { found: found.slice(0, 3).join('; ') }) : ''
}

// ── 26. What a diff leaves behind ───────────────────────────────────────────────────────────────────────
const DEBUG = /\b(console\.(log|debug|dir|trace)\(|debugger\b|\bprint\(|pprint\(|println!\(|dbg!\(|var_dump\(|System\.out\.println\()/
const MARK = /debug|\bdbg\b|here\b|xxx|asdf|\btest\b|\bfoo\b|\bworks\b/i
const COMMENTED = /^\s*(\/\/|#)\s*[\w.$[\]]+[^\n]*[;{})]\s*$|^\s*(\/\/|#)\s*(if|for|while|return|const|let|var|def|import|from)\b[^\n]*$/
const LEFTOVER_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|\.DS_Store)$|(^|\/)(dist|build|out|coverage|\.next)\/|\.log$/
// the names an added import line brings in
const importedNames = (line, lang) => {
  let m
  if (lang === 'js' && (m = /^\s*import\s+(?:type\s+)?(.+?)\s+from\s+['"]/.exec(line))) {
    const names = (/\{([^}]*)\}/.exec(m[1])?.[1] ?? '').split(',').map((x) => x.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()).filter(Boolean)
    const rest = m[1].replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim()
    const ns = /\*\s+as\s+([\w$]+)/.exec(rest)
    return [...names, ...(ns ? [ns[1]] : rest ? [rest.split(/\s+/)[0]] : [])]
  }
  if (lang === 'py') {
    if ((m = /^\s*from\s+[\w.]+\s+import\s+(.+?)\s*$/.exec(line)) && !m[1].includes('*')) return m[1].replace(/[()]/g, '').split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)
    if ((m = /^\s*import\s+(.+?)\s*$/.exec(line))) return m[1].split(',').map((x) => (x.trim().split(/\s+as\s+/).pop() ?? '').split('.')[0]).filter(Boolean)
  }
  return []
}
const mentions = (text, name) => (text.match(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')) ?? []).length

// What this message's changes leave behind, one line each: debug prints, commented-out code, TODOs, unused imports, files
// that are build output or lock files the task never named. turnFiles: each file's text before the first change.
export function cleanupFindings(root, turnFiles, task, changed = []) {
  const out = []
  const asked = String(task ?? '').toLowerCase()
  for (const [rel, before] of Object.entries(turnFiles ?? {})) {
    if (DOC.test(rel) || isTestFile(rel)) continue
    let now
    try {
      now = fs.readFileSync(path.join(root, rel), 'utf8')
    } catch {
      continue
    }
    if (now === before) continue
    const lang = langOf(rel)
    const added = diffLines(before ?? '', now).filter(([t]) => t === '+').map(([, l]) => l)
    const had = (re) => typeof before === 'string' && re.test(before)
    const prints = added.filter((l) => DEBUG.test(l) && !/^\s*(\/\/|#|\*)/.test(l) && (MARK.test(l) || !had(DEBUG) && before !== null))
    if (prints.length) out.push(`${rel}: debug output added (${prints.slice(0, 2).map((l) => l.trim().slice(0, 60)).join(' | ')})`)
    let run = 0
    let blocks = 0
    for (const l of added) (COMMENTED.test(l) ? ++run === 2 && blocks++ : (run = 0))
    if (blocks) out.push(`${rel}: commented-out code added`)
    const todos = asked.includes('todo') ? [] : added.filter((l) => /\b(TODO|FIXME|XXX|HACK)\b/.test(l))
    if (todos.length) out.push(`${rel}: ${todos.length} TODO/FIXME added (${todos[0].trim().slice(0, 60)})`)
    const unused = added.flatMap((l) => importedNames(l, lang)).filter((n) => mentions(now, n) < 2)
    if (unused.length) out.push(`${rel}: unused import${unused.length > 1 ? 's' : ''} ${[...new Set(unused)].slice(0, 5).join(', ')}`)
  }
  for (const f of new Set([...Object.keys(turnFiles ?? {}), ...changed])) if (LEFTOVER_FILE.test(posix(f)) && !asked.includes(path.basename(f).toLowerCase())) out.push(`${f}: changed, and the request doesn't name it`)
  return out
}

// ── 27. Tests for new code, 21. a bug fix starts by reproducing it ─────────────────────────────────────
export const looksLikeBugFix = (task) => /\b(bug|bugs|fix|fixes|fixing|broken|crash(es|ed|ing)?|fails|failing|failed|wrong|regression|exception|stack ?trace|doesn'?t work|does not work|not working|isn'?t working|no longer works)\b/i.test(String(task ?? ''))
const testedRoots = new Map()
export async function hasTests(root) {
  if (!testedRoots.has(root)) testedRoots.set(root, listFilesAsync(root, 3000).then((l) => l.some(isTestFile))) // the list in a worker; asked once a folder
  return testedRoots.get(root)
}
