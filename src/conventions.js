// The project's conventions, learned once: a cheap model reads a sample of its files and writes
// .heartcode/conventions.md (naming, errors, tests, layout, libraries). It goes in the system prompt from the next
// session on (the prompt is fixed within one). The user can edit it: a file HeartCode wrote and nobody changed is
// written again when the project changed a lot; one that was edited is never overwritten (a fresh version goes
// beside it, conventions.new.md); one without HeartCode's first line is the user's own and left alone.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { projectDir } from './config.js'
import { listFilesAsync } from './tools.js'
import { prompt } from './prompts.js'
import { log } from './log.js'

const HEAD = /^<!-- heartcode:conventions files=(\d+) hash=([0-9a-f]+) -->\r?\n/
const CODE = /\.(js|mjs|cjs|jsx|ts|tsx|py|go|rs|java|kt|swift|rb|php|cs|c|cc|cpp|h|hpp|dart|vue|svelte|scala|ex|exs|lua|sh)$/
const TESTS = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.|_test\./
const CONFIG = /(^|\/)(\.editorconfig|\.prettierrc[^/]*|\.eslintrc[^/]*|eslint\.config\.[^/]+|biome\.json|tsconfig\.json|ruff\.toml|rustfmt\.toml|\.golangci[^/]*|package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/
const MIN_FILES = 5 // fewer code files than this: nothing to learn from yet
const hash = (t) => createHash('sha1').update(t.trim()).digest('hex').slice(0, 12)

export const conventionsPath = (root, name = 'conventions.md') => path.join(projectDir(root, '.'), name)

// The text for the system prompt: the file without HeartCode's first line; '' when there is none
export function conventionsText(root) {
  try {
    return fs.readFileSync(conventionsPath(root), 'utf8').replace(HEAD, '').trim().slice(0, 6000)
  } catch {
    return ''
  }
}

// What to do about the file: 'write' (none, or HeartCode's and unchanged by the user, and the project changed a lot),
// 'beside' (the user edited it and the project changed a lot: a fresh one goes beside it), or null (leave it)
export function conventionsAction(root, count) {
  let text
  try {
    text = fs.readFileSync(conventionsPath(root), 'utf8')
  } catch {
    return count >= MIN_FILES ? 'write' : null
  }
  const m = HEAD.exec(text)
  if (!m) return null // the user's own
  const then = Number(m[1])
  const changed = Math.abs(count - then) >= Math.max(10, then * 0.3)
  if (!changed) return null
  return hash(text.slice(m[0].length)) === m[2] ? 'write' : 'beside'
}

// A sample of the project for the model: the manifest and config files, and a few source files from different
// folders (their first lines), a test or two
function sampleOf(root, files) {
  const read = (f, lines, chars) => {
    try {
      const st = fs.statSync(path.join(root, f))
      if (st.size > 60_000) return null
      return fs.readFileSync(path.join(root, f), 'utf8').split('\n').slice(0, lines).join('\n').slice(0, chars)
    } catch {
      return null
    }
  }
  const out = []
  for (const f of files.filter((x) => CONFIG.test(x) && x.split('/').length <= 2).slice(0, 8)) {
    const t = read(f, 60, 1500)
    if (t) out.push(`--- ${f}\n${t}`)
  }
  const dirOf = (f) => f.split('/').slice(0, -1).slice(0, 2).join('/')
  const pick = (list, n) => {
    const groups = new Map()
    for (const f of list) (groups.get(dirOf(f)) ?? groups.set(dirOf(f), []).get(dirOf(f))).push(f)
    const picked = []
    for (let round = 0; picked.length < n; round++) {
      let any = false
      for (const g of groups.values()) {
        const f = g[Math.floor(((round + 1) * g.length) / (round + 2))] // spread through a folder, not its first
        if (g.length > round && f && !picked.includes(f)) (picked.push(f), (any = true))
        if (picked.length >= n) break
      }
      if (!any) break
    }
    return picked
  }
  const code = files.filter((f) => CODE.test(f))
  const tests = code.filter((f) => TESTS.test(f))
  for (const f of [...pick(code.filter((f) => !TESTS.test(f)), 10), ...pick(tests, 2)]) {
    const t = read(f, 70, 2500)
    if (t) out.push(`--- ${f}\n${t}`)
  }
  return out.join('\n\n')
}

// Writes the conventions file (or the one beside it) in the background; says so once. Resolves to what it did.
// s: the session (chore: the cheap model), say(line): shows a note
export async function learnConventions(s, chore, say = () => {}) {
  const files = await listFilesAsync(s.root, 5000)
  const count = files.filter((f) => CODE.test(f)).length
  const action = conventionsAction(s.root, count)
  log('learn', `conventions: ${count} code files, ${action ?? 'nothing to do'}`)
  if (!action) return null
  const sample = sampleOf(s.root, files)
  const text = await chore(s, 'conventions', [{ role: 'user', content: prompt('agent/conventions', { root: path.basename(s.root), files: files.filter((f) => !CODE.test(f)).slice(0, 40).join(', '), sample }) }], undefined, Math.ceil(sample.length / 3) + 1500)
  const body = String(text ?? '').trim()
  if (body.length < 40 || /^\W*none\b/i.test(body)) return (log('learn', 'conventions: no usable answer'), null)
  const name = action === 'write' ? 'conventions.md' : 'conventions.new.md'
  const file = conventionsPath(s.root, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `<!-- heartcode:conventions files=${count} hash=${hash(body)} -->\n${body}\n`)
  log('conventions', `${name} written from ${count} code files`)
  say(action === 'write' ? `wrote .heartcode/${name} from ${count} code files; edit it freely, it is used from the next session` : `the project changed a lot; a fresh version is in .heartcode/${name} (yours is not touched)`)
  return { name, count, action }
}
