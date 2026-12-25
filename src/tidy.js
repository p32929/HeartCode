// The cleanup after an update, once (TIDY: its version; a later one runs it again): what older HeartCodes left behind
// and this one no longer makes. In a worker (work.js "tidy"), a person's session or a program's run alike (one that
// only ever runs `heartcode -p` gets no other cleanup). One HeartCode at a time (tidy.lock); done: tidy.json. Killed
// half way, the next start does it again: every step leaves things whole and is safe to repeat.
//   1. a program's one-off runs in a temp folder (`heartcode -p` asked a side question there): their session files go,
//      with their parts and saved outputs; meta.json and numbers.json beside them follow; sessions.json loses the
//      entries whose file is gone. Sessions in a project's own folder are never deleted here.
//   2. (a session file that can't be opened at all, bigger than a string can be or not JSON, is counted and left: an
//      earlier version of this cleanup deleted one untouched for a week. Nothing that might one day be read is deleted.)
//   3. in every session: an image in the conversation becomes the line saying where it's saved (images.js), but only
//      when that very file is still on disk (the same bytes); the newest few stay, as in a running session. The old
//      conversations kept for /rewind and the branches kept for /tree too; a branch saved before the screen's log went
//      in parts gets it in parts (the same ones the other branches use). The session's file is written whole (a temp
//      file, renamed), then each part that changed becomes a pointer to its new one ({ $moved }): a HeartCode that
//      still has the session open goes on finding it.
//   4. a model's profile that holds nothing (only what models.dev says, made again when asked: holdsNothing).
//   5. every session's parts compressed (parts.js): the gzip written, put on the disk, read back and compared with the
//      plain part before that one is given up. A session written to in the last hour is left for the next start.
// What changes how things are kept converts what is there, and loses none of it: each step writes the new thing whole,
// checks it, and only then lets go of the old; stopped anywhere, what's on disk is readable and the step is done again.
// Plain code: no other part of HeartCode but the temp-folder test and the image rule.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { constants } from 'node:buffer'
import { isTemp, readInfo } from './snapstore.js'
import { pointImages, imageBytes } from './images.js'
import { writeWhole as writeFile, partBytes, hasPart, writePart, movePart, gzipPart, gzipParts, plainLeft, gzDir, dropParts, markNewer, NEWER } from './parts.js'

export const TIDY = 2 // 1: what older versions left (steps 1 to 4), in the folders the index knew; 2: in every folder known, and the parts compressed (step 5)
const HOUR = 3600_000
const IS_ID = /^\d{14}-[a-z0-9]{4}$/ // an id HeartCode made itself (sessions.js newChat): one a program named (--session-id) is its own
const OWN = new Set(['meta.json', 'numbers.json'])

// A profile that holds nothing of its own: only what models.dev says of the model (or the plain assumptions for one it
// doesn't know), which profileFrom (probe.js) makes again whenever it's asked. Such a profile isn't written (a file each
// for thousands of models); one with anything learned here (a measured window, a token ratio, a provider's refusals,
// an image test) or set by hand is, and is never removed.
const DERIVED = new Set(['version', 'model', 'baseUrl', 'source', 'at', 'usage', 'context', 'contextGuessed', 'known'])
export const holdsNothing = (p) => Boolean(p) && typeof p === 'object' && (p.source === 'models.dev' || p.source === 'assumed') && Object.keys(p).every((k) => DERIVED.has(k))

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}
const list = (dir) => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
const sizeOf = (p) => {
  const st = fs.lstatSync(p, { throwIfNoEntry: false })
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  return list(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0)
}
// whole or not at all
const writeWhole = (file, text, mode) => writeFile(file, text, { mode, sync: true }) // on the disk before it takes the old one's place
const sha = (data) => crypto.createHash('sha1').update(data).digest('hex')
const alive = (pid) => {
  try {
    return process.kill(pid, 0), true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
// One cleanup at a time over all of HeartCode's processes: release() when got, null when another has it. A lock whose
// process is gone (a run killed half way), or left for hours, is taken over.
export function tidyLock(home) {
  const file = path.join(home, 'tidy.lock')
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, `${process.pid} ${Date.now()}`, { flag: 'wx' })
      return () => fs.rmSync(file, { force: true })
    } catch (e) {
      if (e.code !== 'EEXIST') return null
    }
    try {
      const pid = Number(fs.readFileSync(file, 'utf8').split(' ')[0])
      if (alive(pid) && Date.now() - fs.statSync(file).mtimeMs < 6 * HOUR) return null
    } catch {}
    fs.rmSync(file, { force: true })
  }
  return null
}

// The folders sessions are in: the ones the index knows, the old place, and the temp folders' own (a run there)
export function sessionDirs(home, tempOf = isTemp) {
  const index = readJson(path.join(home, 'sessions.json'), {}) ?? {}
  const dirs = new Set(Object.values(index).filter((d) => typeof d === 'string').map((d) => path.resolve(d)))
  for (const t of new Set([os.tmpdir(), fs.realpathSync.native(os.tmpdir())])) if (tempOf(t)) dirs.add(path.join(t, '.heartcode', 'sessions'))
  // the index is younger than sessions are: also every folder HeartCode was opened in (tabs.json) or kept snapshots of
  const roots = [...Object.keys(readJson(path.join(home, 'tabs.json'), {}) ?? {}), ...list(path.join(home, 'snapshots')).map((d) => readInfo(path.join(home, 'snapshots', d))?.root)]
  for (const r of roots) if (typeof r === 'string' && path.isAbsolute(r)) dirs.add(path.join(r.replace(/[\\/]\.heartcode[\\/]worktrees[\\/][^\\/]+$/, ''), '.heartcode', 'sessions'))
  const real = new Map() // one folder by two names (macOS: /var is /private/var): once
  for (const d of dirs) {
    try {
      const r = fs.realpathSync.native(d)
      if (!real.has(r)) real.set(r, d)
    } catch {} // not there
  }
  return [...real.values()]
}
// the project a sessions folder belongs to (<project>/.heartcode/sessions), or null (the old place: ~/.heart/sessions)
const projectOf = (dir) => (path.basename(dir) === 'sessions' && path.basename(path.dirname(dir)) === '.heartcode' ? path.dirname(path.dirname(dir)) : null)
const sessionFiles = (dir) => list(dir).filter((f) => f.endsWith('.json') && !OWN.has(f))
const partsOf = (file) => file.replace(/\.json$/, '.parts')

// a session with everything kept for it (its parts, its saved outputs) deleted: the bytes freed
function dropSession(home, dir, id) {
  const file = path.join(dir, `${id}.json`)
  const all = [partsOf(file), gzDir(partsOf(file)), path.join(home, 'outputs', id), file] // the file last: stopped half way, it is still there to be done again
  const freed = all.reduce((n, p) => n + sizeOf(p), 0)
  for (const p of all) fs.rmSync(p, { recursive: true, force: true })
  return freed
}
// meta.json and numbers.json beside the sessions, without the ones that went
function forget(dir, ids) {
  let freed = 0
  for (const name of OWN) {
    const file = path.join(dir, name)
    const all = readJson(file, null)
    if (!all || typeof all !== 'object' || !ids.some((id) => id in all)) continue
    const was = sizeOf(file)
    for (const id of ids) delete all[id]
    writeWhole(file, JSON.stringify(all, null, 2) + '\n', 0o600)
    freed += was - sizeOf(file)
  }
  return freed
}
// A program's one-off run: an id HeartCode made, one message at most, never rewound or compacted or named, and no
// screen (a person's session has its screen's lines in it)
const oneOff = (id, c) => IS_ID.test(id) && (c.turns?.length ?? 0) <= 1 && !c.branches?.length && !c.snapshots?.length && !c.name && !(c.log ?? []).some((l) => l)

// A session's images that are still on disk become pointers; its old branches get their log in parts. Returns the
// bytes freed (0: nothing to do, or it was written to meanwhile and is left for the next time).
function leaner(home, file, c, stamp, { chunk, pointer }) {
  const id = path.basename(file, '.json')
  const parts = partsOf(file)
  const partFile = (h) => path.join(parts, `${h}.json`)
  // the saved images of this session, by size: an image in the conversation is one of them when its bytes are the same
  let bySize = null
  const saved = (n) => {
    if (!bySize) {
      bySize = new Map()
      const dir = path.join(home, 'outputs', id)
      for (const f of list(dir)) {
        const st = fs.statSync(path.join(dir, f), { throwIfNoEntry: false })
        if (st?.isFile() && /\.(png|jpe?g|gif|webp)$/i.test(f)) bySize.set(st.size, [...(bySize.get(st.size) ?? []), path.join(dir, f)])
      }
    }
    return bySize.get(n) ?? []
  }
  const named = (m) => m.content.filter((p) => p?.type === 'text' && typeof p.text === 'string').flatMap((p) => [...p.text.matchAll(/((?:[A-Za-z]:[\\/]|\/)[^\s"'`),]+\.(?:png|jpe?g|gif|webp))/gi)].map((x) => x[1]))
  const fileOf = (p, m) => {
    const got = imageBytes(p)
    if (!got) return ''
    const h = sha(got.data)
    for (const f of [p.file, ...saved(got.data.length), ...named(m)]) {
      try {
        if (f && fs.statSync(f).size === got.data.length && sha(fs.readFileSync(f)) === h) return f
      } catch {}
    }
    return '' // not on disk any more: the image stays in the conversation
  }
  const point = (messages) => pointImages(messages, { keep: 4, most: 4, fileOf, text: (f) => pointer.replace('\0', f) }) > 0
  const made = [] // parts written now
  const moved = new Map() // a part's name → its new one (itself: unchanged)
  const retired = [] // [old, new]
  const put = (value) => {
    const text = JSON.stringify(value)
    const h = sha(text).slice(0, 24)
    if (!hasPart(parts, h)) (writePart(parts, h, text), made.push(h))
    if (sha(partBytes(parts, h)).slice(0, 24) !== h) throw new Error('a part read back differently') // checked before anything is given up for it
    gzipPart(parts, h) // compressed at once: out of reach of an older HeartCode's sweep before the session names it
    return h
  }
  // a part changed by `change` (true when it did): written under its new name; the old one is pointed at it later
  const move = (h, change) => {
    if (moved.has(h)) return moved.get(h)
    moved.set(h, h)
    let v
    try {
      v = JSON.parse(partBytes(parts, h).toString('utf8')) // plain or compressed
    } catch {
      return h // gone, or too big to read: left as it is
    }
    if (!change(v)) return h
    const now = put(v)
    if (now !== h) (moved.set(h, now), retired.push([h, now]))
    return now
  }
  const state = (st) => {
    if (!st || typeof st !== 'object') return false
    let changed = point(st.messages)
    if (Array.isArray(st.snapshots)) {
      st.snapshots = st.snapshots.map((x) => {
        if (!x?.$part) return x && point(x.messages) && (changed = true), x
        const now = move(x.$part, (o) => point(o?.messages))
        return now === x.$part ? x : ((changed = true), { $part: now })
      })
    }
    return changed
  }
  const branch = (b) => {
    if (!b || typeof b !== 'object') return false
    let changed = state(b.state)
    const lines = b.state?.log
    if (chunk > 0 && Array.isArray(lines) && lines.length >= chunk && lines.every((l) => typeof l === 'string')) {
      const out = []
      let i = 0
      for (; i + chunk <= lines.length; i += chunk) out.push({ $log: put(lines.slice(i, i + chunk)) })
      b.state.log = [...out, ...lines.slice(i)]
      changed = true
    }
    return changed
  }
  let changed = state(c)
  if (Array.isArray(c.branches)) {
    c.branches = c.branches.map((b) => {
      if (!b?.$branch) return branch(b) && (changed = true), b
      const now = move(b.$branch, branch)
      return now === b.$branch ? b : ((changed = true), { $branch: now })
    })
  }
  if (!changed) return 0
  const before = sizeOf(file) + sizeOf(parts) + sizeOf(gzDir(parts))
  const st = fs.statSync(file, { throwIfNoEntry: false })
  if (!st || `${st.size}:${st.mtimeMs}` !== stamp) {
    for (const h of made) for (const f of [partFile(h), path.join(gzDir(parts), `${h}.json.gz`)]) fs.rmSync(f, { force: true }) // a HeartCode wrote to it meanwhile: left as it was
    return 0
  }
  writeWhole(file, JSON.stringify(c), 0o600)
  for (const [old, now] of retired) {
    movePart(parts, old, now) // its old name leads to the new part (over the plain part, or the marker of a compressed one)
  }
  return Math.max(0, before - sizeOf(file) - sizeOf(parts) - sizeOf(gzDir(parts)))
}

// Step 5, one sessions folder: every session's plain parts compressed (parts.js gzipPart: written, read back and
// compared before the plain one is given up), then the session's file given the marker that keeps older HeartCodes
// from opening it without its parts (NEWER; written whole, only if nothing wrote to it meanwhile). A session written
// to in the last hour is in use: left for the next start (pending). A session's file is never needed to compress its
// parts, so one too big to read has them compressed too.
function compress(dir, now, did, mine) {
  let freed = 0
  for (const d of list(dir)) {
    if (!d.endsWith('.parts')) continue
    const parts = path.join(dir, d)
    const file = path.join(dir, `${d.slice(0, -6)}.json`)
    const st = fs.statSync(file, { throwIfNoEntry: false })
    if (!st?.isFile()) continue // no session for them: not touched
    if (now - st.mtimeMs < HOUR && mine.get(file) !== st.mtimeMs) { // (written just now by this cleanup's own earlier step: not in use)
      if (plainLeft(parts)) did.pending++
      continue
    }
    const got = gzipParts(parts)
    freed += got.saved
    did.parts += got.packed
    did.failed += got.failed
    if (!fs.existsSync(gzDir(parts)) || st.size > constants.MAX_STRING_LENGTH) continue
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!c || typeof c !== 'object' || Array.isArray(c) || (Array.isArray(c.log) && c.log.some((l) => l?.$log === NEWER))) continue
      const lines = Array.isArray(c.log) ? c.log : []
      const n = lines.findIndex((l) => !l?.$log)
      c.log = [...lines.slice(0, n < 0 ? lines.length : n), { $log: NEWER }, ...(n < 0 ? [] : lines.slice(n))]
      markNewer(parts)
      const at = fs.statSync(file, { throwIfNoEntry: false })
      if (at && at.size === st.size && at.mtimeMs === st.mtimeMs) writeWhole(file, JSON.stringify(c), 0o600)
    } catch {} // that file is left as it is (its parts are compressed, and read as such)
  }
  return freed
}

// tempOf, now: the tests'. chunk: the lines in a part of the screen's log (sessions.js LOG_CHUNK); pointer: the line an
// image becomes, with \0 where its file goes (prompts: agent/image-cut). Returns { ran, freed, did } or { skipped }.
// Each step runs for whoever hasn't had it (tidy.json's v): an update from any older version gets them all, in order.
export async function tidy({ home, chunk = 0, pointer = '', tempOf = isTemp, now = Date.now(), force = false }) {
  const marker = path.join(home, 'tidy.json')
  const was = readJson(marker, null) ?? {}
  const had = force ? 0 : (was.v ?? 0)
  if (had >= TIDY && !was.pending) return { skipped: 'done' }
  const all = had < TIDY // every step (each is safe to do again: who had the first cleanup gets it once more, over the folders it didn't know of); else only what the last pass had to leave
  if (!fs.existsSync(home)) return { skipped: 'no folder' }
  const release = tidyLock(home)
  if (!release) return { skipped: 'another HeartCode is cleaning up' }
  const did = { runs: 0, unreadable: 0, sessions: 0, profiles: 0, index: 0, parts: 0, failed: 0, pending: 0 }
  let freed = 0
  const mine = new Map() // the session files this run wrote itself → their time then
  const mark = (v) => writeWhole(marker, JSON.stringify({ v, at: new Date(now).toISOString(), freed: (was.said === false ? (was.freed ?? 0) : 0) + freed, did, said: false, ...(did.pending && { pending: did.pending }) }, null, 2) + '\n')
  try {
    const dirs = sessionDirs(home, tempOf)
    if (all) {
      // 1. one-off runs in temp folders
      for (const dir of dirs) {
        const root = projectOf(dir)
        if (!root || !tempOf(root)) continue
        const gone = []
        for (const f of sessionFiles(dir)) {
          const file = path.join(dir, f)
          const st = fs.statSync(file, { throwIfNoEntry: false })
          if (!st?.isFile() || now - st.mtimeMs < HOUR || st.size > constants.MAX_STRING_LENGTH) continue // (a run going on, or just over)
          const c = readJson(file, null)
          if (!c || typeof c !== 'object' || !oneOff(f.slice(0, -5), c)) continue
          freed += dropSession(home, dir, f.slice(0, -5))
          gone.push(f.slice(0, -5))
        }
        did.runs += gone.length
        // (their lines in meta.json and numbers.json too; and those of sessions that went some other way)
        const left = new Set(sessionFiles(dir).map((f) => f.slice(0, -5)))
        freed += forget(dir, [...new Set([...gone, ...[...OWN].flatMap((n) => Object.keys(readJson(path.join(dir, n), {}) ?? {}))])].filter((id) => !left.has(id)))
        // the parts of a run whose file went before they did (a cleanup stopped half way): nothing names them
        for (const d of list(dir)) if (d.endsWith('.parts') && IS_ID.test(d.slice(0, -6)) && !left.has(d.slice(0, -6)) && now - (fs.statSync(path.join(dir, d), { throwIfNoEntry: false })?.mtimeMs ?? now) > HOUR) (freed += sizeOf(path.join(dir, d)) + sizeOf(gzDir(path.join(dir, d)))), dropParts(path.join(dir, d))
      }
      // 2. and 3. every session: its images and old branches. One that can't be opened (bigger than a string can be, not
      // JSON) is counted and left where it is: nothing is deleted that might one day be read
      for (const dir of [...new Set([...dirs, path.join(home, 'sessions')])]) {
        for (const f of sessionFiles(dir)) {
          const file = path.join(dir, f)
          const st = fs.statSync(file, { throwIfNoEntry: false })
          if (!st?.isFile() || now - st.mtimeMs < HOUR) continue // in use, or just was
          let c = null
          try {
            if (st.size <= constants.MAX_STRING_LENGTH) c = JSON.parse(fs.readFileSync(file, 'utf8'))
          } catch {}
          if (!c || typeof c !== 'object' || Array.isArray(c)) {
            did.unreadable++
            continue
          }
          try {
            const got = leaner(home, file, c, `${st.size}:${st.mtimeMs}`, { chunk, pointer })
            if (got) (did.sessions++, (freed += got), mine.set(file, fs.statSync(file).mtimeMs))
          } catch {} // that session is left as it is
        }
      }
      // the index: the entries whose file is gone (a folder that can't be looked at, a disk not plugged in: kept). Read
      // again just before it's written, and only these lines taken out: another HeartCode's new line meanwhile stays
      const indexFile = path.join(home, 'sessions.json')
      const drop = Object.entries(readJson(indexFile, {}) ?? {}).filter(([id, dir]) => typeof dir === 'string' && (fs.existsSync(dir) ? !fs.existsSync(path.join(dir, `${id}.json`)) : projectOf(dir) && tempOf(projectOf(dir)))).map(([id]) => id)
      if (drop.length) {
        const size = sizeOf(indexFile)
        const index = readJson(indexFile, null)
        if (index && typeof index === 'object') {
          for (const id of drop) if (!fs.existsSync(path.join(String(index[id]), `${id}.json`))) (delete index[id], did.index++)
          writeWhole(indexFile, JSON.stringify(index, null, 2) + '\n', 0o600)
          freed += Math.max(0, size - sizeOf(indexFile))
        }
      }
      // 4. profiles that hold nothing (models.dev's word needs its list on disk to be made again)
      const prices = fs.existsSync(path.join(home, 'prices.json'))
      for (const f of list(path.join(home, 'models'))) {
        if (!f.endsWith('.json')) continue
        const file = path.join(home, 'models', f)
        const p = readJson(file, null)
        if (!holdsNothing(p) || (p.source === 'models.dev' && !prices)) continue
        freed += sizeOf(file)
        fs.rmSync(file, { force: true })
        did.profiles++
      }
    }
    // 5. the parts compressed, in every sessions folder known (and what an earlier pass had to leave)
    for (const dir of [...new Set([...sessionDirs(home, tempOf), path.join(home, 'sessions')])]) freed += compress(dir, now, did, mine)
    mark(TIDY)
  } finally {
    release()
  }
  return { ran: true, freed, did }
}

// "1.3 GB", "70 MB"
export const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)
// What's said once, to a person, after the cleanup: only when what went is worth a line (WORTH), never "0 bytes"
export const WORTH = 10e6
export const tidyText = (freed) => (freed >= WORTH ? `HeartCode cleaned up ${sizeText(freed)} of old data it no longer needs · /settings → Disk use` : null)
