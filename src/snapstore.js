// HeartCode's own store of snapshots (HOME/snapshots/<project>, a shadow git repo each: snapshots.js), kept small.
// Plain code with no other part of HeartCode in it (but spawn.js), so the slow parts run in a worker (work.js):
// looking at a folder for the model's decision, and the cleanup: git's leftover temp files, deleted sessions'
// snapshots, loose objects packed, what's newly left out dropped from the stored snapshots, repos of folders
// that aren't kept. Only ever HeartCode's own folders: never a project's files or its .git.
// One thing at a time per repo, across threads and processes: a lock file in it (lock()).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { threadId } from 'node:worker_threads'
import { spawnCmd, killTree } from './spawn.js'

export const HOUR = 3600_000
const INFO = 'heart.json' // what's known of a repo: { root, worth, reason, exclude: [{ path, reason }], keep, always, at, files, types, asked, rewrite, prune }
const LOCK = 'heart.lock'
const WANT = 'heart.want'
const BEAT = 15_000 // a lock's holder touches it this often…
const STALE = 120_000 // …one not touched for this long has no holder any more (a thread that ended, a computer that slept)
const LOOSE = 200 // loose objects before they're packed
const PACKS = 8 // packs before they're made one
const DEFAULT_EXCLUDE = ['.git', 'node_modules', 'dist', 'build', '.heartcode', '.DS_Store']
const WIN = process.platform === 'win32'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const list = (dir) => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}
const real = (p) => {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}
export const shadowOf = (home, root) => path.join(home, 'snapshots', createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16))
export const readInfo = (dir) => readJson(path.join(dir, INFO))
export function writeInfo(dir, info) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, INFO)
  fs.writeFileSync(`${file}.${process.pid}-${threadId}.tmp`, JSON.stringify(info, null, 1))
  fs.renameSync(`${file}.${process.pid}-${threadId}.tmp`, file) // whole or not at all
}

// A temp folder (the system's, the user's, macOS's /private/var/folders): nothing in one is worth a snapshot.
// HEART_SNAP_TEMP=1 (the tests only: their sandbox is in the temp folder) switches the rule off.
export function isTemp(root) {
  if (process.env.HEART_SNAP_TEMP === '1') return false
  const e = process.env
  const dirs = [os.tmpdir(), e.TMPDIR, e.TEMP, e.TMP, e.XDG_RUNTIME_DIR, ...(WIN ? [e.LOCALAPPDATA && path.join(e.LOCALAPPDATA, 'Temp'), e.SystemRoot && path.join(e.SystemRoot, 'Temp')] : ['/tmp', '/var/tmp', '/private/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders', '/dev/shm'])]
  const fold = (p) => (WIN ? p.toLowerCase() : p)
  const temps = new Set(dirs.filter(Boolean).flatMap((d) => [fold(path.resolve(d)), fold(real(d))]))
  return [fold(path.resolve(root)), fold(real(root))].some((p) => [...temps].some((t) => p === t || p.startsWith(t.endsWith(path.sep) ? t : t + path.sep)))
}

// ---- one at a time per repo ----
const alive = (pid) => {
  try {
    return process.kill(pid, 0), true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
let seq = 0
function tryLock(file, text) {
  try {
    return fs.writeFileSync(file, text, { flag: 'wx' }), true // made only if it isn't there: one winner
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  }
  let held, at
  try {
    held = fs.readFileSync(file, 'utf8')
    at = fs.statSync(file).mtimeMs
  } catch {
    return false // let go meanwhile: the next try
  }
  const [pid, , , child] = held.split(' ')
  if (alive(Number(pid)) && Date.now() - at < STALE) return false
  if (Number(child) && alive(Number(child)) && Date.now() - at < 6 * HOUR) return false // its holder is gone, the git it started isn't: the repo is still being worked in
  // a lock left behind (its process ended, or it stopped touching it): taken away, unless someone else just did and made their own
  const aside = `${file}.${process.pid}-${threadId}-${++seq}`
  try {
    fs.renameSync(file, aside)
    if (fs.readFileSync(aside, 'utf8') !== held) fs.linkSync(aside, file) // theirs, taken by mistake: given back
  } catch {}
  fs.rmSync(aside, { force: true })
  return false
}
// The repo's lock: release() when got, null when someone else kept it for `wait` ms. kind: snapshot, restore or
// clean. urgent (a message is waiting): a cleanup holding it is asked to stop (it sees release.wanted()).
export async function lock(dir, kind, { wait = 0, urgent = false } = {}) {
  const file = path.join(dir, LOCK)
  const want = path.join(dir, WANT)
  let text = `${process.pid} ${kind} ${threadId}-${++seq}-${Date.now()}`
  const end = Date.now() + wait
  let asked = 0
  for (;;) {
    try {
      if (tryLock(file, text)) break
    } catch {
      return null // no such folder, or it can't be written
    }
    if (Date.now() >= end) return null
    if (urgent && Date.now() - asked > 2000) {
      asked = Date.now()
      try {
        fs.writeFileSync(want, String(asked))
      } catch {}
    }
    await sleep(40)
  }
  if (asked) fs.rmSync(want, { force: true })
  const beat = setInterval(() => {
    try {
      fs.utimesSync(file, new Date(), new Date())
    } catch {}
  }, BEAT)
  beat.unref()
  let held = true
  const release = () => {
    if (!held) return
    held = false
    clearInterval(beat)
    try {
      if (fs.readFileSync(file, 'utf8') === text) fs.rmSync(file, { force: true })
    } catch {}
  }
  // the git now at work for the holder (0: none): while it lives the lock isn't taken over, also when the holder is gone
  release.child = (pid) => {
    if (!held) return
    const next = `${text.split(' ').slice(0, 3).join(' ')} ${pid || 0}`
    try {
      if (fs.readFileSync(file, 'utf8') !== text) return
      fs.writeFileSync(file, next)
      text = next
    } catch {}
  }
  // a message's snapshot or a /rewind is waiting for this repo (asked in the last seconds: one that gave up doesn't count)
  release.wanted = () => {
    try {
      return Date.now() - fs.statSync(want).mtimeMs < 10_000
    } catch {
      return false
    }
  }
  return release
}

// ---- git in a shadow repo ----
// { out, code, killed }; the promise has kill(why). root: the work tree (none: only the repo). low: at the lowest
// priority. stop(): asked now and then, true ends it. max: never longer than this (a git that hangs).
// index: another index file than the repo's.
// held: the repo's lock (told which git is at work).
export function git(dir, args, { root = null, input = '', low = false, stop = null, max = 30 * 60_000, index, held = null } = {}) {
  let kill = () => {}
  const p = new Promise((resolve) => {
    const base = ['--git-dir', dir, ...(root ? ['--work-tree', path.resolve(root)] : []), '-c', 'core.quotepath=off', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'gc.auto=0', '-c', 'user.name=HeartCode', '-c', 'user.email=heartcode@localhost']
    let child
    try {
      child = spawnCmd('git', [...base, ...args], { cwd: root && fs.existsSync(root) ? root : dir, detached: !WIN, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_INDEX_FILE: index, GIT_DIR: undefined, GIT_WORK_TREE: undefined } })
    } catch {
      return resolve({ out: '', code: -1 })
    }
    if (low) {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW) // every OS (Windows has no nice); what git starts inherits it
      } catch {}
    }
    let out = ''
    let killed = ''
    kill = (why = 'killed') => ((killed ||= why), killTree(child.pid, 'SIGTERM')) // with what it started (pack-objects)
    held?.child(child.pid)
    const timer = setTimeout(() => kill('time'), max)
    const poll = stop && setInterval(() => stop() && kill('stop'), 200)
    const end = (code) => (clearTimeout(timer), clearInterval(poll), held?.child(0), resolve({ out, code, killed }))
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
    child.stderr.on('data', () => {})
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', () => end(-1))
    child.on('close', (code) => end(code ?? -1))
  })
  p.kill = (why) => kill(why)
  return p
}

// The repo's exclude list, written from what's known of it: HeartCode's own, the project's own (.git/info/exclude),
// then what the model said to leave out (its reason above each, for the user to read) and what the user said to
// keep. heart.exclude: the last two alone (to take them out of stored snapshots). Returns true when it changed.
export function writeExclude(dir, root, info) {
  let own = ''
  try {
    own = fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8').trim() // the project's own
  } catch {}
  const pattern = (p) => (/[*?[]/.test(p) ? p : `/${p}`) // a plain path is that path, not every file of that name
  const mine = [...(info?.exclude ?? []).flatMap((e) => [`# ${String(e.reason ?? '').replace(/\s+/g, ' ')}`, pattern(e.path)]), ...(info?.keep ?? []).map((k) => `!${pattern(k)}`)]
  const text = [...DEFAULT_EXCLUDE, ...(own ? [own] : []), ...(mine.length ? ['# Left out of the snapshots by HeartCode (a model looked at the folder; its reason is above each), and "!": kept because you said so'] : []), ...mine].join('\n') + '\n'
  fs.mkdirSync(path.join(dir, 'info'), { recursive: true })
  const file = path.join(dir, 'info', 'exclude')
  let was = null
  try {
    was = fs.readFileSync(file, 'utf8')
  } catch {}
  if (was === text) return false
  fs.writeFileSync(file, text)
  fs.writeFileSync(path.join(dir, 'heart.exclude'), mine.join('\n') + '\n')
  return true
}

// ---- a look at the folder, for the model's decision ----
// What a snapshot would take in (git's own list: what .gitignore and the exclude list leave out isn't in it),
// counted: all of it (all), or only what's new or changed since the last snapshot. Sizes in bytes.
// { files, bytes, more, top, groups, types, big, allTypes } (lists: [name, files, bytes], biggest first), or null
export async function scan({ shadow, root, all }) {
  if (!fs.existsSync(path.join(shadow, 'HEAD'))) return null
  const r = await git(shadow, ['ls-files', '-z', all ? '-c' : '-m', '-o', '--exclude-standard'], { root, max: 120_000 })
  if (r.code !== 0) return null
  const names = [...new Set(r.out.split('\0'))].filter((f) => f && !f.endsWith('/'))
  const MAX = 200_000 // ponytail: a folder with more files than this is counted to here (sizes are then "at least"); count them all if that misleads a decision
  const top = new Map()
  const groups = new Map()
  const types = new Map()
  const big = []
  let files = 0
  let bytes = 0
  const add = (m, k, size) => {
    const e = m.get(k) ?? [k, 0, 0]
    e[1]++
    e[2] += size
    m.set(k, e)
  }
  for (const f of names.slice(0, MAX)) {
    const st = fs.lstatSync(path.join(root, f), { throwIfNoEntry: false })
    if (!st?.isFile()) continue
    files++
    bytes += st.size
    const seg = f.split('/')
    add(top, seg.length > 1 ? `${seg[0]}/` : f, st.size)
    if (seg.length > 2) add(groups, `${seg[0]}/${seg[1]}/`, st.size)
    add(types, path.extname(f).toLowerCase() || '(no extension)', st.size)
    if (st.size >= 256_000) big.push([f, 1, st.size])
  }
  const by = (m, n) => [...m].sort((a, b) => b[2] - a[2]).slice(0, n)
  return { files, bytes, more: Math.max(0, names.length - MAX), top: by(top.values(), 60), groups: by(groups.values(), 25), types: by(types.values(), 25), big: by(big, 30), allTypes: [...types.keys()].slice(0, 300) }
}

// ---- cleanup ----
const sizeOf = (p) => {
  const st = fs.lstatSync(p, { throwIfNoEntry: false })
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  let n = 0
  for (const f of list(p)) n += sizeOf(path.join(p, f))
  return n
}
// What a git that was killed leaves in a repo (tmp_pack_*, tmp_obj_*, its lock files), not written for `age` ms:
// a git still running keeps writing its own. Also counts the loose objects and the packs. dry: only looks.
export function sweep(dir, age = HOUR, dry = false) {
  const found = { tmp: 0, bytes: 0, loose: 0, packs: 0 }
  const drop = (f) => {
    const st = fs.lstatSync(f, { throwIfNoEntry: false })
    if (!st || Date.now() - st.mtimeMs < age) return
    found.tmp++
    found.bytes += sizeOf(f)
    if (!dry) fs.rmSync(f, { recursive: true, force: true })
  }
  const obj = path.join(dir, 'objects')
  for (const e of list(obj)) {
    if (/^(tmp_|incoming-)/.test(e)) drop(path.join(obj, e))
    else if (e === 'pack') for (const f of list(path.join(obj, e))) /^(tmp_|\.tmp-)/.test(f) ? drop(path.join(obj, e, f)) : f.endsWith('.pack') && found.packs++
    else if (/^[0-9a-f]{2}$/.test(e)) for (const f of list(path.join(obj, e))) f.startsWith('tmp_obj_') ? drop(path.join(obj, e, f)) : found.loose++
  }
  for (const f of ['index.lock', 'packed-refs.lock', 'HEAD.lock', 'heart.index', 'heart.index.lock']) drop(path.join(dir, f))
  return found
}

// A folder that isn't there because its drive isn't (unplugged, not mounted): what's on it isn't "deleted"
function away(p) {
  let miss = null
  for (let q = path.resolve(p); !fs.existsSync(q); q = path.dirname(q)) {
    miss = q
    if (q === path.dirname(q)) return true // the drive itself (Windows)
  }
  if (!miss) return false
  const parent = path.dirname(miss)
  return parent === path.parse(miss).root || /^\/(Volumes|mnt|media|media\/[^/]+|run\/media\/[^/]+)$/.test(parent)
}
const projectOf = (root) => path.resolve(root).replace(/[\\/]\.heartcode[\\/]worktrees[\\/][^\\/]+$/, '') // a worktree's sessions are its project's (sessions.js)
// Where sessions are, to tell a deleted one from one that's merely elsewhere
function sessionsOf(home) {
  const index = readJson(path.join(home, 'sessions.json'), {}) ?? {}
  const dirs = [...new Set(Object.values(index).filter((d) => typeof d === 'string'))]
  const legacy = path.join(home, 'sessions')
  const seen = new Map()
  // alive: its file is there. gone: where it was can be looked at, and it isn't there. unknown: can't tell (kept)
  const state = (chat, root) => {
    const key = `${chat}\n${root ?? ''}`
    if (seen.has(key)) return seen.get(key)
    const own = root && path.join(projectOf(root), '.heartcode', 'sessions')
    const where = typeof index[chat] === 'string' ? index[chat] : own
    const is = [where, own, legacy, ...dirs].some((d) => d && fs.existsSync(path.join(d, `${chat}.json`))) ? 'alive' : !where || away(where) ? 'unknown' : 'gone'
    seen.set(key, is)
    return is
  }
  // the folder a store is of, from where its sessions are kept (is: tells whether a folder is the one)
  const rootOf = (chats, is) => [...new Set(chats.map((c) => index[c]).filter((d) => typeof d === 'string').map((d) => d.replace(/[\\/]\.heartcode[\\/]sessions$/, '')))].find(is) ?? null
  return { state, rootOf }
}
const refsOf = async (dir) =>
  (await git(dir, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heart/'])).out.split('\n').filter(Boolean).map((l) => {
    const [commit, ref] = [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]
    return { commit, ref, chat: ref.split('/')[2], turn: ref.split('/').slice(3).join('/') }
  })
// Everything in the repo's folder goes, but what's known of it (keepInfo) and its lock
function empty(dir, keepInfo) {
  for (const f of list(dir)) if (f !== LOCK && !(keepInfo && f === INFO)) fs.rmSync(path.join(dir, f), { recursive: true, force: true })
  if (!keepInfo) fs.rmSync(dir, { recursive: true, force: true })
}

const STOPPED = Symbol('stopped')
// One repo cleaned. Returns what it did ({ id, freed, … }), or null (nothing to do: only a look).
async function cleanRepo(home, id, sessions, force, wait) {
  const dir = path.join(home, 'snapshots', id)
  let info = readInfo(dir)
  const root = info?.root ?? null
  const has = fs.existsSync(path.join(dir, 'HEAD'))
  const before = () => sizeOf(dir)
  const drop = (root && isTemp(root)) || (info?.worth === false && !info.always)
  const lost = Boolean(root) && !fs.existsSync(root) && !away(root) // the folder itself was deleted
  if (!has && lost) return (fs.rmSync(dir, { recursive: true, force: true }), { id, root, removed: true, freed: 0 }) // only what was decided about it was left
  if (!has && !drop) return null
  // the light look: nothing below is done unless this finds something
  const refs = has ? await refsOf(dir) : []
  if (!root && has) {
    // a store from before HeartCode wrote down whose it is: the folder of one of its sessions that it is the store of
    const found = sessions.rootOf(refs.map((r) => r.chat), (r) => shadowOf(home, r) === dir)
    if (found) return (writeInfo(dir, { ...info, root: found }), cleanRepo(home, id, sessions, force, wait))
  }
  const dead = refs.filter((r) => sessions.state(r.chat, root) === 'gone')
  const state = sweep(dir, HOUR, true)
  const young = Date.now() - (fs.statSync(path.join(dir, 'HEAD'), { throwIfNoEntry: false })?.mtimeMs ?? 0) < HOUR // just made: its first snapshot may be on its way
  const none = has && dead.length === refs.length && (refs.length > 0 || !young) // no snapshot left in it
  if (!(drop ? has : none || state.tmp || dead.length || info?.rewrite || info?.prune || state.loose >= LOOSE || state.packs > PACKS || (force && (state.loose || state.packs > 1)))) return null
  const release = await lock(dir, 'clean', { wait })
  if (!release) return { id, busy: true } // a snapshot or /rewind is on it: the next pass
  const size = before()
  const did = { id, root }
  const g = async (args, o = {}) => {
    const r = await git(dir, args, { low: true, stop: release.wanted, held: release, ...o })
    if (r.killed) throw STOPPED
    return r
  }
  try {
    if (drop) return (empty(dir, info?.worth === false), { ...did, removed: true, freed: size })
    did.tmp = sweep(dir, HOUR).tmp
    if (sweep(dir, 0, true).tmp) return { ...did, busy: true, freed: Math.max(0, size - before()) } // a temp file being written now: some git is at work in it (one a HeartCode that's gone left running); nothing is packed or pruned under it
    if (dead.length) await g(['update-ref', '--stdin'], { input: dead.map((r) => `delete ${r.ref}\n`).join('') })
    did.forgot = dead.length
    if (none) return (empty(dir, Boolean(info) && !lost), { ...did, removed: true, freed: size }) // what was decided about the folder stays while the folder does
    const live = refs.filter((r) => !dead.includes(r))
    if (info?.rewrite) {
      if (root) writeExclude(dir, root, info)
      did.rewrote = await rewrite(dir, root, live, g)
    }
    const all = dead.length || did.rewrote || info?.prune || force || state.packs > PACKS
    if (all) await g(['repack', '-a', '-d', '-q', '--window-memory=256m']) // one pack of what the snapshots still name: the rest isn't in it
    else if (state.loose >= LOOSE) await g(['repack', '-d', '-q', '--window-memory=256m'])
    if (all || info?.rewrite || state.loose >= LOOSE) {
      await g(['prune', '--expire=now']) // loose objects nothing names (a deleted session's, an add that was stopped)
      await g(['pack-refs', '--all'])
      did.packed = true
    }
    const cur = readInfo(dir)
    if (cur?.rewrite || cur?.prune) writeInfo(dir, { ...cur, rewrite: cur.at === info?.at ? undefined : cur.rewrite, prune: undefined }) // done (stopped half way, or more left out meanwhile: again at the next pass)
    return { ...did, freed: Math.max(0, size - before()) }
  } catch (e) {
    if (e !== STOPPED) throw e
    sweep(dir, 0) // the git stopped here was this job's: what it left goes now
    return { ...did, stopped: true, freed: Math.max(0, size - before()) }
  } finally {
    release()
  }
}

// What the exclude list now leaves out, taken out of every stored snapshot: each one's commit made again without
// those files, under the same name (so /rewind, which goes by the name, still puts back everything that's kept),
// and out of the index (git only ignores what it doesn't track). Returns how many snapshots changed.
async function rewrite(dir, root, refs, g) {
  const patterns = path.join(dir, 'heart.exclude')
  if (!fs.existsSync(patterns)) return 0
  const index = path.join(dir, 'heart.index')
  const tree = root && fs.existsSync(root) ? root : dir
  const without = async (o) => {
    const gone = (await g(['ls-files', '-z', '-c', '-i', `--exclude-from=${patterns}`], { root: tree, ...o })).out
    if (gone) await g(['update-index', '--force-remove', '-z', '--stdin'], { root: tree, input: gone, ...o })
    return Boolean(gone)
  }
  const made = new Map() // a tree → the one without them (many snapshots have the same)
  let changed = 0
  try {
    for (const r of refs) {
      const was = (await g(['rev-parse', `${r.commit}^{tree}`])).out.trim()
      if (!was) continue
      if (!made.has(was)) {
        fs.rmSync(index, { force: true })
        await g(['read-tree', was], { index })
        made.set(was, (await without({ index })) ? (await g(['write-tree'], { index })).out.trim() : was)
      }
      const now = made.get(was)
      if (!now || now === was) continue
      const commit = (await g(['commit-tree', now, '-m', r.turn])).out.trim()
      if (commit) (await g(['update-ref', r.ref, commit]), changed++)
    }
  } finally {
    fs.rmSync(index, { force: true })
  }
  if (fs.existsSync(path.join(dir, 'index'))) await without({})
  return changed
}

// Saved tool outputs and screenshots (HOME/outputs/<chat>) whose session is gone. One no session is known for at all
// (an older HeartCode's helpers kept theirs apart; a folder since deleted): gone once nothing wrote to it for a week.
// Background commands' logs (outputs/background/<pid>-<n>.log): gone three days after anything last wrote to them.
function cleanOutputs(home, sessions) {
  const dir = path.join(home, 'outputs')
  let freed = 0
  const drop = (at, size) => ((freed += size), fs.rmSync(at, { recursive: true, force: true }))
  for (const id of list(dir)) {
    const at = path.join(dir, id)
    const st = fs.statSync(at, { throwIfNoEntry: false })
    if (!st?.isDirectory() || id === 'pastes') continue
    if (id === 'background') {
      for (const f of list(at)) {
        const s = fs.statSync(path.join(at, f), { throwIfNoEntry: false })
        if (s?.isFile() && Date.now() - s.mtimeMs > 72 * HOUR) drop(path.join(at, f), s.size) // (a command still running: its HeartCode keeps its log's time fresh, background.js)
      }
      continue
    }
    const is = sessions.state(id, null)
    if (is === 'alive' || (is === 'unknown' && Date.now() - st.mtimeMs < 7 * 24 * HOUR)) continue
    drop(at, sizeOf(at))
  }
  return freed
}

// The cleanup pass (the worker job "snapclean"): every repo (or `only` one, by its folder's name), then the saved
// outputs. Light when there's nothing to do: a look at each repo's folders and names. force (Clean now): everything
// packed whatever its size. One pass at a time over all of HeartCode's processes; a pass every few minutes at most.
// wait: how long a repo in use (a snapshot, a /rewind) is waited for, ms; else it's left for the next pass.
export async function clean({ home, only = null, force = false, wait = force ? 3000 : 0 }) {
  const top = path.join(home, 'snapshots')
  const out = { repos: [], freed: 0 }
  if (!fs.existsSync(top) && !fs.existsSync(path.join(home, 'outputs'))) return out
  const whole = !only
  const stamp = path.join(top, 'cleaned')
  if (whole && !force && Date.now() - (fs.statSync(stamp, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10 * 60_000) return { ...out, skipped: 'cleaned a few minutes ago' }
  const pass = whole && fs.existsSync(top) ? await lock(top, 'clean', { wait: force ? 3000 : 0 }) : null
  if (whole && fs.existsSync(top) && !pass) return { ...out, skipped: 'another HeartCode is cleaning' }
  try {
    const sessions = sessionsOf(home)
    for (const id of only ? [only] : list(top)) {
      if (!/^[0-9a-f]{16}$/.test(id)) continue
      try {
        const did = await cleanRepo(home, id, sessions, force, wait)
        if (did) (out.repos.push(did), (out.freed += did.freed ?? 0))
      } catch (e) {
        out.repos.push({ id, error: e.message })
      }
    }
    if (whole) {
      out.outputs = cleanOutputs(home, sessions)
      out.freed += out.outputs
      if (fs.existsSync(top)) fs.writeFileSync(stamp, '')
    }
  } finally {
    pass?.()
  }
  return out
}

// What the settings page shows: each repo's folder, size, snapshots and what's left out of it, and the saved outputs' size
export async function sizes({ home }) {
  const top = path.join(home, 'snapshots')
  const repos = []
  for (const id of list(top)) {
    if (!/^[0-9a-f]{16}$/.test(id)) continue
    const dir = path.join(top, id)
    const info = readInfo(dir) ?? {}
    const refs = fs.existsSync(path.join(dir, 'HEAD')) ? await refsOf(dir) : []
    repos.push({ id, root: info.root ?? null, size: sizeOf(dir), snapshots: refs.length, sessions: new Set(refs.map((r) => r.chat)).size, worth: info.worth ?? null, always: Boolean(info.always), reason: info.reason ?? '', exclude: info.exclude ?? [], keep: info.keep ?? [], missing: Boolean(info.root) && !fs.existsSync(info.root) })
  }
  repos.sort((a, b) => b.size - a.size)
  return { repos, total: repos.reduce((n, r) => n + r.size, 0), outputs: sizeOf(path.join(home, 'outputs')) }
}

// Everything HeartCode keeps on disk, by kind, for the settings page's Disk use and the notice when it grew: snapshots,
// the tool outputs and screenshots saved for sessions, finished background commands' logs, pasted text, the logs, and
// in the projects: sessions and research pages. Each { key, size } (and what deleting it does, on the page)
export function diskUse({ home, logs }) {
  const out = path.join(home, 'outputs')
  const kinds = { snapshots: sizeOf(path.join(home, 'snapshots')), outputs: 0, background: sizeOf(path.join(out, 'background')), pastes: sizeOf(path.join(out, 'pastes')), logs: sizeOf(logs), sessions: 0, research: 0 }
  for (const id of list(out)) if (id !== 'background' && id !== 'pastes') kinds.outputs += sizeOf(path.join(out, id))
  // the projects HeartCode has sessions in (sessions.json): their sessions and saved web pages
  const index = readJson(path.join(home, 'sessions.json'), {}) ?? {}
  for (const d of new Set(Object.values(index).filter((x) => typeof x === 'string'))) {
    kinds.sessions += sizeOf(d)
    kinds.research += sizeOf(path.join(path.dirname(d), 'research'))
  }
  kinds.sessions += sizeOf(path.join(home, 'sessions')) // older HeartCode kept them here
  // the rest of HeartCode's folder: settings, model lists, rankings, profiles… (what's counted above and in it, taken off)
  const inside = kinds.snapshots + kinds.outputs + kinds.background + kinds.pastes + sizeOf(path.join(home, 'sessions')) + (path.resolve(logs).startsWith(path.resolve(home) + path.sep) ? kinds.logs : 0)
  kinds.other = Math.max(0, sizeOf(home) - inside)
  return { kinds, total: Object.values(kinds).reduce((a, b) => a + b, 0) }
}
// One kind deleted from the settings page's Disk use (snapshots and logs have their own): saved outputs (all, or only
// those of sessions that are gone: the cleanup), finished background commands' logs, pasted text
export function dropKind({ home, kind }) {
  const out = path.join(home, 'outputs')
  const before = sizeOf(out)
  if (kind === 'outputs') for (const id of list(out)) id !== 'background' && id !== 'pastes' && fs.rmSync(path.join(out, id), { recursive: true, force: true })
  else if (kind === 'background') for (const f of list(path.join(out, 'background'))) !alive(Number(f.split('-')[0])) && fs.rmSync(path.join(out, 'background', f), { recursive: true, force: true }) // a command still running keeps its log
  else if (kind === 'pastes') fs.rmSync(path.join(out, 'pastes'), { recursive: true, force: true })
  else throw new Error(`nothing to delete called ${kind}`)
  return { freed: before - sizeOf(out) }
}

// One project's snapshots deleted, with what was decided about it (the settings page's Delete)
export async function remove({ home, id }) {
  if (!/^[0-9a-f]{16}$/.test(String(id))) throw new Error('no such snapshots')
  const dir = path.join(home, 'snapshots', id)
  if (!fs.existsSync(dir)) return { freed: 0 }
  const release = await lock(dir, 'clean', { wait: 5000 })
  if (!release) throw new Error('a running HeartCode is using these snapshots right now: try again in a moment')
  const freed = sizeOf(dir)
  empty(dir, false)
  release()
  return { freed }
}
