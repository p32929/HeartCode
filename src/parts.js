// A session's parts on disk (sessions.js: the conversation's older messages, the screen's older lines, the
// conversations from before each compaction, the branches, the files' earlier versions), each named by the hash of its
// JSON text. Two places, read as one:
//   <id>.parts/<hash>.json         as it is written first (plain JSON: a save never waits for a compression)
//   <id>.parts.gz/<hash>.json.gz   the same text gzipped (node:zlib), made from the plain one beside the work, in a
//                                  worker; the plain file is then replaced by a marker (MARK: not JSON)
// Why a folder of its own and a marker: a HeartCode from before this (another window still on an older version) knows
// only <id>.parts/*.json, and on every save deletes what's in that folder and the session doesn't name. It never looks
// in <id>.parts.gz, so it can't delete a compressed part; the marker keeps the part's name there (so that version
// neither writes an empty part in its place nor forgets it), and reading it fails loudly instead of giving nothing.
// A session saved by this version also names one part that is only ever a marker (NEWER), which an older version reads
// when it opens the session: it then says it can't open it, rather than open it without its parts and save that.
// Plain code, no other part of HeartCode in it: the engine, the screen's thread, the workers and the cleanup use it.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'

export const MARK = 'HEARTCODE-GZ: this part of the session is kept compressed, in the .parts.gz folder beside this one (the same name, .json.gz). Written by HeartCode 0.1.282 or newer; an older version cannot read it.\n'
export const NEWER = 'newer' // the part a session saved by this version names in its log: never data, always a marker
const SMALL = 512 // a part this small stays plain (a pointer to a part's new name, a marker): nothing to gain
const HOUR = 3600_000
const IS_PART = /^([0-9a-f]{24})\.json$/
export const gzDir = (dir) => `${dir}.gz`
const plainOf = (dir, hash) => path.join(dir, `${hash}.json`)
const gzOf = (dir, hash) => path.join(gzDir(dir), `${hash}.json.gz`)
// A part the cleanup rewrote (tidy.js: its images now pointers, its log in parts) has a new name; the old name stays, as
// a line saying where it went (not JSON either, for the same reason as MARK). The first cleanup (0.1.280) wrote
// { "$moved": "<name>" } there: still followed (readPart).
const MOVED = 'HEARTCODE-MOVED:'
const movedTo = (buf) => {
  if (buf.length > SMALL) return null
  const text = buf.toString('utf8')
  if (text.startsWith(MOVED)) return text.slice(MOVED.length).trim() || null
  if (!text.startsWith('{"$moved"')) return null
  try {
    return JSON.parse(text).$moved ?? null
  } catch {
    return null
  }
}
export function movePart(dir, old, now) {
  writeWhole(plainOf(dir, old), `${MOVED}${now}\n`, { sync: true })
  fs.rmSync(gzOf(dir, old), { force: true })
}
const isMark = (buf) => buf.length === MARK.length && buf.toString('latin1', 0, 13) === MARK.slice(0, 13)
const gone = (hash) => Object.assign(new Error(`no part ${hash}`), { code: 'ENOENT' })
const stat = (f) => fs.statSync(f, { throwIfNoEntry: false })
let seq = 0

// Whole or not at all: a temp file beside it, renamed. sync: on the disk before it's renamed (what replaces something)
export function writeWhole(file, data, { mode, sync = false } = {}) {
  const tmp = `${file}.${process.pid}-${++seq}.tmp`
  const fd = fs.openSync(tmp, 'w', mode)
  try {
    fs.writeFileSync(fd, data)
    if (sync) fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  try {
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

// A part's JSON text as bytes, wherever it is: the plain file when it is one, else the compressed one. Throws ENOENT when neither.
export function partBytes(dir, hash, depth = 0) {
  let plain = null
  try {
    plain = fs.readFileSync(plainOf(dir, hash))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const to = plain && movedTo(plain)
  if (to) {
    if (depth > 20) throw gone(hash)
    return partBytes(dir, to, depth + 1)
  }
  if (plain && !isMark(plain)) return plain
  let gz
  try {
    gz = fs.readFileSync(gzOf(dir, hash))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    throw gone(hash)
  }
  return zlib.gunzipSync(gz)
}
// A part, read: the one way every reader goes (the session opened, the screen's older lines, /rewind, /tree, /fork,
// /export, the cleanup). A part the cleanup rewrote ({ $moved }: its new name) is followed. missing: given back for a
// part that's nowhere (else that throws, code ENOENT)
export function readPart(dir, hash, ...missing) {
  try {
    return JSON.parse(partBytes(dir, hash).toString('utf8'))
  } catch (e) {
    if (e.code === 'ENOENT' && missing.length) return missing[0]
    throw e
  }
}
// Is the part there (in either place)?
export function hasPart(dir, hash) {
  if (!hash) return false
  if (fs.existsSync(gzOf(dir, hash))) return true
  const st = stat(plainOf(dir, hash))
  if (!st) return false
  if (st.size > SMALL) return true
  try {
    const buf = fs.readFileSync(plainOf(dir, hash))
    const to = movedTo(buf)
    return to ? to !== hash && hasPart(dir, to) : !isMark(buf) // (a marker with no compressed part: not there)
  } catch {
    return false
  }
}
// A part written, plain (the caller checked it isn't there): true
export function writePart(dir, hash, text) {
  fs.mkdirSync(dir, { recursive: true })
  writeWhole(plainOf(dir, hash), text)
  return true
}
// The marker a session saved by this version names (NEWER), there
export function markNewer(dir) {
  if (fs.existsSync(plainOf(dir, NEWER))) return
  fs.mkdirSync(dir, { recursive: true })
  writeWhole(plainOf(dir, NEWER), MARK)
}
// The parts no session names any more (used: the names it does), out of both places; and what a write that was
// stopped left (a temp file nothing wrote to for an hour)
export function sweepParts(dir, used) {
  // a part named by its old name: the one it moved to is in use too
  for (const h of [...used]) {
    for (let at = h, i = 0; i < 20; i++) {
      const st = stat(plainOf(dir, at))
      if (!st || st.size > SMALL) break
      let to = null
      try {
        to = movedTo(fs.readFileSync(plainOf(dir, at)))
      } catch {}
      if (!to || used.has(to)) break
      used.add((at = to))
    }
  }
  for (const d of [dir, gzDir(dir)]) {
    let names = []
    try {
      names = fs.readdirSync(d)
    } catch {}
    for (const f of names) {
      const at = path.join(d, f)
      if (f.endsWith('.tmp')) {
        if (Date.now() - (stat(at)?.mtimeMs ?? Date.now()) > HOUR) fs.rmSync(at, { force: true })
      } else if (!used.has(f.split('.')[0])) fs.rmSync(at, { force: true })
    }
  }
}
// A session's parts, all gone (the session is deleted)
export function dropParts(dir) {
  for (const d of [dir, gzDir(dir)]) fs.rmSync(d, { recursive: true, force: true })
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

// One plain part made a compressed one. The order that loses nothing, whenever it is stopped:
//   1. the gzip is written to a temp file, put on the disk (fsync), renamed into the .parts.gz folder
//   2. it is read back from there, decompressed, and compared with the plain file (sha256 of all of it)
//   3. only then is the plain file replaced by the marker (written whole, renamed over it)
// Stopped after 1: both are there, the plain one is read; done again next time (a compressed file already there is
// checked the same way, and written again when it isn't the same text: a damaged one is never what the plain file is
// given up for). Returns the bytes saved, 0 when there was nothing to do, -1 when it couldn't be done (the plain stays).
export function gzipPart(dir, hash) {
  const file = plainOf(dir, hash)
  let plain
  try {
    plain = fs.readFileSync(file)
  } catch {
    return 0
  }
  if (plain.length < SMALL || isMark(plain)) return 0
  const want = sha(plain)
  const to = gzOf(dir, hash)
  const same = () => {
    try {
      return sha(zlib.gunzipSync(fs.readFileSync(to))) === want
    } catch {
      return false
    }
  }
  try {
    if (!(fs.existsSync(to) && same())) {
      fs.mkdirSync(gzDir(dir), { recursive: true })
      writeWhole(to, zlib.gzipSync(plain, { level: 6 }), { sync: true })
      if (!same()) return fs.rmSync(to, { force: true }), -1
    }
    const now = stat(file)
    if (!now || now.size !== plain.length) return 0 // gone or rewritten meanwhile (the session let it go): left as it is
    writeWhole(file, MARK, { sync: true })
    return Math.max(0, plain.length - (stat(to)?.size ?? 0) - MARK.length)
  } catch {
    return -1
  }
}
// Every plain part in a session's folder (the worker job "gzparts", and the cleanup after an update):
// { packed, saved (bytes), failed }
export function gzipParts(dir) {
  const out = { packed: 0, saved: 0, failed: 0 }
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return out
  }
  for (const f of names) {
    const hash = IS_PART.exec(f)?.[1]
    if (!hash) continue
    const got = gzipPart(dir, hash)
    if (got < 0) out.failed++
    else if (got > 0) (out.packed++, (out.saved += got))
  }
  return out
}
// How many plain parts are still to compress in a folder
export const plainLeft = (dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => IS_PART.test(f) && (stat(path.join(dir, f))?.size ?? 0) >= SMALL).length
  } catch {
    return 0
  }
}
