// Docs for the exact installed version of a package, found when code first uses it in this project.
// The language and package manager come from the files that declare versions (lock file first, then
// the manifest): package.json / node_modules (npm, pnpm, yarn, bun), requirements.txt / pyproject.toml
// / uv.lock / poetry.lock (Python), go.mod, Cargo.lock / Cargo.toml. Local docs first (README, types,
// CHANGELOG, examples in node_modules), then the registry (npm, PyPI, crates.io; Go: pkg.go.dev's page
// by name). One short summary per project and version is saved in research (research.js), what changed
// since the model's training cutoff first, so a package is looked up once. Never throws; the agent runs
// it in the background and attaches the result to a later tool result.
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'
import { fetch } from './http.js'
import { researchDir, pageFile, savePage } from './research.js'

const JS = /\.(m?[jt]sx?|cjs|cts|vue|svelte)$/
const attempt = (f, d = null) => {
  try {
    return f() ?? d
  } catch {
    return d
  }
}
const read = (file) => attempt(() => fs.readFileSync(file, 'utf8'))
const json = (file) => attempt(() => JSON.parse(read(file)))
const pyName = (n) => String(n).toLowerCase().replace(/[-_.]+/g, '-')

// The packages a file uses: [{ eco: 'npm'|'pypi'|'go'|'crates', name }] (not yet checked against the project)
export function importsOf(file, text) {
  const found = []
  const add = (eco, name) => name && found.push({ eco, name })
  if (JS.test(file)) {
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g)) {
      const spec = m[1].replace(/^node:/, '')
      if (/^[./~#]/.test(spec) || builtinModules.includes(spec.split('/')[0]) || m[1].startsWith('node:')) continue
      add('npm', spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])
    }
  } else if (/\.py$/.test(file)) {
    for (const m of text.matchAll(/^[ \t]*(?:from|import)[ \t]+([A-Za-z_]\w*)/gm)) add('pypi', m[1])
  } else if (/\.go$/.test(file)) {
    for (const m of text.matchAll(/^[ \t]*(?:import[ \t]+)?(?:\w+[ \t]+)?"([a-z0-9.-]+\.[a-z]+\/[^"\s]+)"/gm)) add('go', m[1])
  } else if (/\.rs$/.test(file)) {
    for (const m of text.matchAll(/^[ \t]*(?:pub[ \t]+)?(?:use|extern[ \t]+crate)[ \t]+([a-z_]\w*)/gm)) add('crates', m[1])
  }
  return found
}

// The installed version, from the lock file or the manifest (null: the project doesn't declare it, so it
// isn't a package of this project). Also where it is installed, if it is.
export function versionOf(root, { eco, name }) {
  if (eco === 'npm') {
    const dir = path.join(root, 'node_modules', name)
    const own = json(path.join(dir, 'package.json'))
    if (own?.version) return { version: own.version, dir, pkg: own }
    const m = json(path.join(root, 'package.json'))
    const range = { ...m?.peerDependencies, ...m?.optionalDependencies, ...m?.devDependencies, ...m?.dependencies }[name]
    return range ? { version: String(range).replace(/^[^\d]*/, '') || String(range) } : null
  }
  if (eco === 'pypi') {
    const want = pyName(name)
    for (const lock of ['uv.lock', 'poetry.lock']) {
      for (const b of (read(path.join(root, lock)) ?? '').split(/\n\[\[package\]\]\n/)) {
        const n = /^name = "([^"]+)"/m.exec(b)?.[1]
        const v = /^version = "([^"]+)"/m.exec(b)?.[1]
        if (n && v && pyName(n) === want) return { version: v }
      }
    }
    for (const f of ['requirements.txt', 'requirements-dev.txt', 'pyproject.toml', 'Pipfile']) {
      for (const l of (read(path.join(root, f)) ?? '').split('\n')) {
        const m = /^\s*["']?([A-Za-z0-9_.-]+)["']?\s*(?:\[[^\]]*\])?\s*(?:(?:==|~=|>=|=|<=|~|\^|>)\s*["']?\s*([\w.*+-]+))?/.exec(l)
        if (m && pyName(m[1]) === want && /[=<>~^]|^\s*["']?[\w.-]+["']?\s*,?\s*$/.test(l)) return { version: m[2] ?? 'latest' }
      }
    }
    return null
  }
  if (eco === 'go') {
    const mod = read(path.join(root, 'go.mod')) ?? ''
    const hits = [...mod.matchAll(/^\s*(?:require\s+)?(\S+)\s+(v[\w.+-]+)/gm)].filter((m) => name === m[1] || name.startsWith(`${m[1]}/`)).sort((a, b) => b[1].length - a[1].length)
    return hits[0] ? { version: hits[0][2], name: hits[0][1] } : null
  }
  if (eco === 'crates') {
    const want = name.replace(/_/g, '-')
    const lock = read(path.join(root, 'Cargo.lock'))
    for (const b of (lock ?? '').split(/\n\[\[package\]\]\n/)) {
      const n = /^name = "([^"]+)"/m.exec(b)?.[1]
      if (n && n.replace(/_/g, '-') === want) return { version: /^version = "([^"]+)"/m.exec(b)?.[1] ?? 'latest' }
    }
    const toml = read(path.join(root, 'Cargo.toml')) ?? ''
    const m = new RegExp(`^\\s*${want.replace(/-/g, '[-_]')}\\s*=\\s*(?:"([^"]+)"|\\{[^}]*version\\s*=\\s*"([^"]+)")`, 'm').exec(toml)
    return m ? { version: (m[1] ?? m[2]).replace(/^[^\d]*/, '') } : null
  }
  return null
}

const SITE = { npm: (n, v) => `https://www.npmjs.com/package/${n}/v/${v}`, pypi: (n, v) => `https://pypi.org/project/${n}/${v}/`, go: (n, v) => `https://pkg.go.dev/${n}@${v}`, crates: (n, v) => `https://crates.io/crates/${n}/${v}` }
export const docsUrl = (eco, name, version) => SITE[eco](name, version)
const API = { npm: (n, v) => `https://registry.npmjs.org/${n.replace('/', '%2F')}/${v}`, pypi: (n, v) => `https://pypi.org/pypi/${n}/${v === 'latest' ? '' : `${v}/`}json`, crates: (n, v) => `https://crates.io/api/v1/crates/${n}${v === 'latest' ? '' : `/${v}`}` }

async function get(url, as = 'text') {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'HeartCode' } })
    return res.ok ? await res[as]() : null
  } catch {
    return null
  }
}

// The changelog's sections that came after the model's training cutoff ("2025-01-31"), newest first;
// without dates in it (or a cutoff), its top.
export function changesSince(log, cutoff, max = 2500) {
  const parts = String(log).split(/\n(?=#{1,3}\s)/)
  const head = parts.filter((p) => /\d+\.\d+/.test(p.split('\n')[0]))
  const dated = head.filter((p) => /\d{4}-\d{2}-\d{2}/.test(p.split('\n')[0]))
  let keep = head.slice(0, 3)
  if (cutoff && dated.length >= 2) keep = head.filter((p) => (/\d{4}-\d{2}-\d{2}/.exec(p.split('\n')[0])?.[0] ?? '9') > cutoff.slice(0, 10)).slice(0, 8)
  return (keep.length ? keep.join('\n') : String(log)).slice(0, max).trim() // headings it can't read (a line of === under the title): its top
}

const github = (pkg) => /github\.com[/:]([^/]+\/[^/#.]+)/.exec(String(pkg?.repository?.url ?? pkg?.repository ?? pkg?.homepage ?? ''))?.[1]
const clipText = (t, n) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t)

// Looks the package up and saves its summary in research. Returns { file, version, changes, examples, again }
// (again: it was saved before, nothing fetched), or null when the project doesn't declare it.
export async function lookUp(root, pkg, { cutoff = '' } = {}) {
  const found = versionOf(root, pkg)
  if (!found) return null
  const name = found.name ?? pkg.name
  const url = docsUrl(pkg.eco, name, found.version)
  const rel = path.relative(root, path.join(researchDir(root), pageFile(url)))
  if (fs.existsSync(path.join(root, rel))) return { file: rel, version: found.version, name, again: true }
  const lines = []
  let changes = ''
  let examples = ''
  let home = ''
  const dir = found.dir
  if (dir && fs.existsSync(dir)) {
    const names = attempt(() => fs.readdirSync(dir), [])
    const pick = (re) => names.find((n) => re.test(n))
    const readme = pick(/^readme(\.md|\.markdown|\.txt)?$/i)
    const change = pick(/^(changelog|changes|history|releases?)(\.md|\.markdown|\.txt)?$/i)
    const types = found.pkg?.types ?? found.pkg?.typings
    const ex = names.filter((n) => /^(examples?|samples?|demos?|docs?|tests?|__tests__)$/i.test(n))
    if (types) lines.push(`Types: node_modules/${name}/${types}`)
    else if (names.some((n) => n.endsWith('.d.ts'))) lines.push(`Types: node_modules/${name}/${names.find((n) => n.endsWith('.d.ts'))}`)
    if (ex.length) examples = ex.map((e) => `node_modules/${name}/${e}/`).join(', ')
    if (change) changes = changesSince(read(path.join(dir, change)) ?? '', cutoff)
    if (readme) lines.push('', `README (node_modules/${name}/${readme}):`, clipText(read(path.join(dir, readme)) ?? '', 3000))
    home = found.pkg?.homepage ?? ''
  }
  if (!lines.some((l) => l.startsWith('README')) && API[pkg.eco]) { // not installed here (or no README): the registry
    const info = await get(API[pkg.eco](name, found.version), 'json')
    const meta = pkg.eco === 'pypi' ? info?.info : pkg.eco === 'crates' ? info?.version ?? info?.crate : info
    const text = pkg.eco === 'pypi' ? meta?.description : meta?.readme ?? meta?.description
    if (meta) lines.push(`${meta.summary ?? meta.description ?? ''}`.slice(0, 300), '', clipText(String(text ?? ''), 3000))
    home ||= meta?.homepage ?? meta?.home_page ?? (meta?.project_urls && Object.values(meta.project_urls)[0]) ?? ''
    const repo = github(pkg.eco === 'npm' ? meta : { homepage: [home, ...Object.values(meta?.project_urls ?? {})].join(' ') })
    if (repo && !changes) {
      for (const f of ['CHANGELOG.md', 'Changelog.md', 'HISTORY.md', 'History.md', 'CHANGES.md']) {
        const log = await get(`https://raw.githubusercontent.com/${repo}/HEAD/${f}`)
        if (log) {
          changes = changesSince(log, cutoff)
          break
        }
      }
    }
    if (repo) examples ||= `https://github.com/${repo} (examples/ or tests/), or search GitHub code for the calls`
  } else if (pkg.eco === 'go') {
    lines.push(`Docs: ${url}`)
    examples = `${url} (Examples section), or the module's _test.go files`
  }
  const body = [`Installed: ${name}@${found.version} (project ${path.basename(root)})`, home && `Docs site: ${home}`, changes && `\nChanged since the model's training${cutoff ? ` (${cutoff})` : ''}, newest first:\n${changes}`, ...lines].filter((l) => l !== '' && l != null && l !== false).join('\n')
  const saved = savePage(root, { url, title: `${name}@${found.version} docs (installed)`, text: body, query: `docs for ${name} ${found.version}` })
  return { file: saved.file, version: found.version, name, changes, examples }
}
