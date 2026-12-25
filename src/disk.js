// The settings page's Disk use: each kind of HeartCode's data, how much room it takes, what's in it (a list, a
// file shown), a kind deleted. Run in a worker (worker.js: diskuse, dropkind, disklist, diskread) but the check
// of what may be shown or opened (inHeart), which is cheap.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { list, readJson, alive, sizeOf, readInfo } from './snapstore.js'
import { sessionDirs } from './tidy.js'

const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const SHOWN = 512 * 1024 // a file's text shown: its first half MB (the rest: Open folder)
const real = (p) => {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}
const research = (dirs) => dirs.filter((d) => path.basename(d) === 'sessions' && path.basename(path.dirname(d)) === '.heartcode').map((d) => path.join(path.dirname(d), 'research')).filter((d) => fs.existsSync(d))
// where each kind is (several folders for sessions and saved pages: one per project)
function roots({ home, logs }) {
  const out = path.join(home, 'outputs')
  const sessions = [...sessionDirs(home), path.join(home, 'sessions')].filter((d) => fs.existsSync(d))
  return { snapshots: [path.join(home, 'snapshots')], outputs: [out], background: [path.join(out, 'background')], pastes: [path.join(out, 'pastes')], logs: [logs], sessions, research: research(sessions), other: [home] }
}
const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep)
// only what's HeartCode's: its folder, its logs, the projects' sessions and saved pages (a link out of them: not)
export function inHeart({ home, logs }, p) {
  const at = real(p)
  return Object.values(roots({ home, logs })).flat().some((d) => inside(at, real(d)))
}

export function diskUse({ home, logs }) {
  const r = roots({ home, logs })
  const out = r.outputs[0]
  const kinds = { snapshots: sizeOf(r.snapshots[0]), outputs: 0, background: sizeOf(r.background[0]), pastes: sizeOf(r.pastes[0]), logs: sizeOf(logs), sessions: 0, research: 0 }
  for (const id of list(out)) if (id !== 'background' && id !== 'pastes') kinds.outputs += sizeOf(path.join(out, id))
  for (const d of r.sessions) kinds.sessions += sizeOf(d)
  for (const d of r.research) kinds.research += sizeOf(d)
  // the rest of HeartCode's folder: settings, model lists, rankings, profiles… (what's counted above and in it, taken off)
  const counted = kinds.snapshots + sizeOf(out) + sizeOf(path.join(home, 'sessions')) + (inside(path.resolve(logs), path.resolve(home)) ? kinds.logs : 0)
  kinds.other = Math.max(0, sizeOf(home) - counted)
  return { kinds, total: Object.values(kinds).reduce((a, b) => a + b, 0) }
}

// One kind deleted (snapshots and logs have their own): saved outputs, finished background commands' logs, pasted text
export function dropKind({ home, kind }) {
  const out = path.join(home, 'outputs')
  const before = sizeOf(out)
  if (kind === 'outputs') for (const id of list(out)) id !== 'background' && id !== 'pastes' && fs.rmSync(path.join(out, id), { recursive: true, force: true })
  else if (kind === 'background') for (const f of list(path.join(out, 'background'))) !alive(Number(f.split('-')[0])) && fs.rmSync(path.join(out, 'background', f), { recursive: true, force: true }) // a command still running keeps its log
  else if (kind === 'pastes') fs.rmSync(path.join(out, 'pastes'), { recursive: true, force: true })
  else throw new Error(`nothing to delete called ${kind}`)
  return { freed: before - sizeOf(out) }
}

const entry = (p, label) => {
  const st = fs.statSync(p)
  return { path: p, name: path.basename(p), label, size: st.isDirectory() ? sizeOf(p) : st.size, at: st.mtimeMs, dir: st.isDirectory() }
}
// What's in a kind (or in one of its folders: dir), biggest first
export function diskList({ home, logs, kind, dir }) {
  const r = roots({ home, logs })
  let items
  if (dir) {
    if (!inHeart({ home, logs }, dir)) throw new Error("that isn't HeartCode's")
    items = list(dir).map((f) => entry(path.join(dir, f)))
  } else if (kind === 'sessions' || kind === 'research') {
    items = r[kind].map((d) => entry(d, path.basename(path.dirname(d)) === '.heartcode' ? path.dirname(path.dirname(d)) : d)) // one per project
  } else if (r[kind]) {
    const at = r[kind][0]
    const skip = kind === 'outputs' ? new Set(['background', 'pastes']) : kind === 'other' ? new Set(['snapshots', 'outputs', 'sessions', ...(path.dirname(path.resolve(logs)) === path.resolve(home) ? [path.basename(logs)] : [])]) : new Set()
    items = list(at).filter((f) => !skip.has(f)).map((f) => entry(path.join(at, f), kind === 'snapshots' ? readInfo(path.join(at, f))?.root : undefined))
  } else throw new Error(`no such kind: ${kind}`)
  return { dir: dir ?? null, items: items.sort((a, b) => b.size - a.size) }
}

// One file to look at: an image as it is, text (a compressed part opened, JSON laid out) up to its first half MB
export function diskRead({ home, logs, file }) {
  if (!inHeart({ home, logs }, file)) throw new Error("that isn't HeartCode's")
  const st = fs.statSync(file)
  if (st.isDirectory()) throw new Error('a folder: Show lists it')
  const name = path.basename(file)
  const type = IMAGES[path.extname(file).toLowerCase()]
  if (type) return st.size <= 20e6 ? { name, size: st.size, image: `data:${type};base64,${fs.readFileSync(file).toString('base64')}` } : { name, size: st.size, cut: true, text: '' }
  const fd = fs.openSync(file, 'r')
  let buf = Buffer.alloc(Math.min(st.size, SHOWN))
  fs.readSync(fd, buf, 0, buf.length, 0)
  fs.closeSync(fd)
  let cut = st.size > SHOWN
  if (name.endsWith('.gz')) {
    try {
      const all = zlib.gunzipSync(fs.readFileSync(file)) // a session's part: a few MB at most (in a worker)
      cut = all.length > SHOWN
      buf = all.subarray(0, SHOWN)
    } catch {
      return { name, size: st.size, binary: true }
    }
  }
  if (buf.subarray(0, 8192).includes(0)) return { name, size: st.size, binary: true }
  let text = buf.toString('utf8')
  if (!cut && /\.json(\.gz)?$/.test(name)) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2)
    } catch {}
  }
  return { name, size: st.size, text, cut }
}
