// The project as it was before each message, kept in a shadow git repo of its own (HOME/snapshots/<project>)
// that works on the project's files without touching its .git (git --git-dir=<shadow> --work-tree=<project>):
// no commit, stash or index change in the project's repo. /rewind puts every file back as it was, shell
// commands' changes included: files made since are deleted, deleted ones come back. What the project's
// .gitignore and .git/info/exclude leave out is left out; node_modules, .git, dist, build and HeartCode's
// own folder always. No git on the machine: nothing is kept, and /rewind works as it did.
//
// What isn't kept: a run by a program (-p, ACP: agent.js), a temp folder, the home folder, a drive; and what a
// cheap model says isn't worth it when HeartCode first works in a folder (look(): a folder with nothing to work
// on at all, or downloads, images, build outputs, other tools' stores in one that is). It looks again only at
// what's new and big. The store is kept small by snapstore.js's cleanup (in a worker: cleanSoon()).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HOME, readJson, writeJson, pruneHelpers } from './config.js'
import { TIDY, tidyText } from './tidy.js'
import { LOG_CHUNK } from './sessions.js' // (it imports this file too: only used once HeartCode runs)
import { log, LOGS } from './log.js'
import { onPath } from './spawn.js'
import { prompt } from './prompts.js'
import { work } from './work.js'
import { HOUR, shadowOf, readInfo, writeInfo, writeExclude, isTemp, lock, git, sweep } from './snapstore.js'

export const shadowDir = (root) => shadowOf(HOME, root)
export const haveGit = () => Boolean(onPath('git'))
const WAIT = 60_000 // how long a message waits for its snapshot (git itself isn't stopped: a first, huge add ends by itself and the next is quick)
const TURN = 15_000 // …and for its turn in the store (a cleanup holding it stops at once when asked)
const BIG = 10 << 20 // something new this big, or NEW_FILES new files in one folder, is shown to the model: when to ask, not what to keep (the model says)
const NEW_FILES = 2000
const kept = (root) => !(root === os.homedir() || root === path.parse(root).root || isTemp(root)) // not the home folder, a drive or a temp folder

async function ready(root) {
  const dir = shadowDir(root)
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true })
    if ((await git(dir, ['init', '-q', '--template='], { root })).code !== 0) return false // (no sample hooks)
  }
  const info = readInfo(dir)
  if (info?.root !== root) writeInfo(dir, { ...info, root }) // which folder this is the store of (the settings page, the cleanup)
  writeExclude(dir, root, info)
  return true
}

// ---- what the model decides: is the folder worth snapshots, and what in it is left out ----
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} kB` : `${n} bytes`)
const line = ([name, files, bytes]) => `  ${name}  (${name.endsWith('/') || files > 1 ? `${files} file${files === 1 ? '' : 's'}, ` : ''}${size(bytes)})`
function listing(scan) {
  const part = (title, rows) => (rows.length ? `${title}\n${rows.map(line).join('\n')}` : '')
  return [
    `${scan.files}${scan.more ? '+' : ''} file${scan.files === 1 ? '' : 's'}, ${size(scan.bytes)} in all`,
    part('At the top of the folder (biggest first):', scan.top),
    part('File types:', scan.types),
    part('Biggest folders inside:', scan.groups.slice(0, 15)),
    part('Biggest files:', scan.big.slice(0, 15)),
  ].filter(Boolean).join('\n')
}
// The model's reply read: { worth, reason, exclude: [{ path, reason }] }, or null (not an answer). Only what can't
// be a path in the folder is refused; what's worth keeping is the model's call.
export function parseDecision(text, { again = false, root = '' } = {}) {
  let worth = null
  let reason = ''
  const exclude = []
  for (const l of String(text ?? '').split('\n')) {
    const w = /^\W*snapshots?\s*:\s*\W*(yes|no)\b\W*(.*)$/i.exec(l)
    if (w) {
      worth = w[1].toLowerCase() === 'yes'
      reason = w[2].replace(/[*`]+/g, '').trim().slice(0, 160)
      continue
    }
    const x = /^\W*leave out\s*:\s*(.+)$/i.exec(l)
    if (!x) continue
    const [, p, why = ''] = /^(.+?)\s+[-–—:]+\s+(.*)$/.exec(x[1]) ?? [null, x[1]]
    let at = p.trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/\\/g, '/')
    if (root && at.startsWith(`${root.replace(/\\/g, '/')}/`)) at = at.slice(root.length + 1)
    at = at.replace(/^(\.?\/)+/, '')
    if (!at || /^[.*/\s]*$/.test(at) || /^(\.\.|!|#|~)/.test(at) || /(^|\/)\.\.(\/|$)/.test(at) || /^[a-z]:\//i.test(at) || /^none\b/i.test(at) || at.length > 300) continue // everything, outside the folder, or no path
    if (!exclude.some((e) => e.path === at)) exclude.push({ path: at, reason: why.replace(/[*`]+/g, '').trim().slice(0, 160) || 'not worth keeping' })
  }
  if (worth === null && !exclude.length && !(again && /^\W*none\b/im.test(String(text ?? '')))) return null
  return { worth: worth ?? true, reason, exclude: worth === false ? [] : exclude }
}
// What the user said to keep is kept: nothing that is it, holds it or is in it is left out
const notKept = (keep) => (e) => !keep.some((k) => ((a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`))(e.path.replace(/\/+$/, ''), k.replace(/\/+$/, '')))

const looking = new Map() // a folder's store → the look going on (one at a time)
const failed = new Map() // → when no model answered (not asked again for a while)
const seenNo = new Set() // folders not worth it, looked at again once by this HeartCode
const slow = new Set() // stores whose git add outlasted a message's wait and goes on
const adding = new Map() // → stops the git add going on in it (a decision came in: it isn't to take in what's now left out)
// ask(messages, need) → the cheap model's text or null (agent.js: chore); say(line): a note for the user
function look(root, ask, say) {
  const dir = shadowDir(root)
  if (!looking.has(dir)) looking.set(dir, lookOnce(root, dir, ask, say).catch((e) => log('rewind', `the look at the folder failed: ${e.message}`)).finally(() => looking.delete(dir)))
  return looking.get(dir)
}
async function lookOnce(root, dir, ask, say) {
  const info = readInfo(dir)
  const no = info?.worth === false
  if (no && (info.always || seenNo.has(dir) || Date.now() - (info.at ?? 0) < 6 * HOUR)) return
  if (Date.now() - (failed.get(dir) ?? 0) < 10 * 60_000) return
  if (no) seenNo.add(dir)
  if (!(await ready(root))) return
  const first = !info?.at // never looked at
  const scan = await work('snapscan', { shadow: dir, root, all: first || no })
  if (!scan?.files) return // nothing (new) in it: nothing to decide yet
  let news = null
  if (no) {
    if (!scan.allTypes.some((t) => !(info.types ?? []).includes(t)) && scan.files < 2 * (info.files ?? 0) + 20) return // much as it was
  } else if (!first) {
    // new and big: a file or a folder inside, not one the model was shown before at about this size (a database that changes at every message)
    news = [...scan.big.filter(([, , bytes]) => bytes >= BIG), ...scan.groups.filter(([, files, bytes]) => bytes >= BIG || files >= NEW_FILES)].filter(([name, , bytes]) => !((info.asked?.[name] ?? -1) >= bytes / 2))
    if (!news.length) return // nothing new and big
  }
  let gitignore = ''
  try {
    gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').trim().slice(0, 1500)
  } catch {}
  const keep = info?.keep ?? []
  const text = prompt('agent/snapshots', { root, listing: listing(scan), gitignore, keep: keep.join(', '), again: Boolean(news), excluded: (info?.exclude ?? []).map((e) => e.path).join(', ') })
  const said = parseDecision(await ask([{ role: 'user', content: text }], Math.ceil(text.length / 3) + 600), { again: Boolean(news), root })
  if (!said) {
    failed.set(dir, Date.now())
    if (news) writeInfo(dir, { ...readInfo(dir), at: undefined }) // what's new goes in as it is; the whole folder is looked at again once a model answers
    return log('rewind', `no decision about ${root}: defaults until a model answers`)
  }
  const taken = fs.existsSync(path.join(dir, 'index')) || adding.has(dir) // something is in the store already (or on its way in)
  const now = readInfo(dir) ?? {} // as it is now (the user may have said to keep something meanwhile)
  const fresh = said.exclude.filter(notKept(now.keep ?? [])).filter((e) => !(now.exclude ?? []).some((x) => x.path === e.path))
  const worth = now.always || news ? true : said.worth // asked only about what's new: the folder stays kept
  const asked = Object.fromEntries([...Object.entries(now.asked ?? {}), ...[...scan.big, ...scan.groups].map(([name, , bytes]) => [name, bytes])].slice(-400))
  writeInfo(dir, { ...now, root, worth, reason: news ? now.reason : said.reason, exclude: [...(now.exclude ?? []), ...fresh], at: Date.now(), ...(!news && { files: scan.files, types: scan.allTypes }), asked, ...(worth && fresh.length && taken && { rewrite: true }) })
  log('rewind', `${root}: ${worth ? 'kept' : `not kept (${said.reason})`}${fresh.length ? `, left out: ${fresh.map((e) => `${e.path} (${e.reason})`).join(', ')}` : ''}`)
  if (!worth) say?.(`this folder isn't saved for /rewind: ${said.reason || 'nothing to work on in it'} · files HeartCode edits can still be put back · say "keep this folder in snapshots" to save it anyway`)
  else if (fresh.length) say?.(`left out of the /rewind snapshots: ${fresh.slice(0, 3).map((e) => `${e.path} (${e.reason})`).join(', ')}${fresh.length > 3 ? ` and ${fresh.length - 3} more (all on the settings page)` : ''}`)
  if (!worth || fresh.length) adding.get(dir)?.() // a snapshot being taken without it: started again with it
  if (!worth || (fresh.length && taken)) cleanSoon(path.basename(dir)) // out of the stored snapshots too (or the whole store goes)
}

// What the user said to always keep in this folder's snapshots (manage: the setting snapshot_keep): paths, "all"
// (the whole folder, also one found not worth it) or none. Returns what's kept now, in words.
export function keepInSnapshots(root, value) {
  root = path.resolve(root)
  const dir = shadowDir(root)
  const info = readInfo(dir) ?? { root }
  if (value === undefined) return [info.always && 'all', ...(info.keep ?? [])].filter(Boolean).join(', ') || '(none)'
  const said = String(value).split(/[,\n]/).map((p) => p.trim().replace(/\\/g, '/').replace(/^(\.?\/)+/, '')).filter(Boolean)
  const always = said.some((p) => /^(all|\.|\*|everything)$/i.test(p))
  const keep = said.filter((p) => !/^(all|\.|\*|everything|none)$/i.test(p) && !p.startsWith('..'))
  writeInfo(dir, { ...info, root, always: always || undefined, keep, exclude: (info.exclude ?? []).filter(notKept(keep)), ...((always || keep.length) && info.worth === false && { worth: true }) }) // a folder found not worth it: kept from now on, the user wants something of it
  return `snapshot_keep: ${[always && 'the whole folder', ...keep].filter(Boolean).join(', ') || 'none'} (from the next message)`
}

// The project as it is now, as a commit kept under a name of this session's (so it stays while the session
// does). Returns the commit's id, or '' (no git, not a folder that's kept, or it failed: the message goes on without).
// ask, say: for the model's decision (look()); hurry: a promise that ends the wait for it (a tool is about to
// change files: the snapshot is taken now, with what's known).
export async function snapshot(root, chatId, turnId, { ask = null, say = null, hurry = null } = {}) {
  let release = null
  try {
    root = path.resolve(root)
    if (!haveGit() || !kept(root)) return ''
    const dir = shadowDir(root)
    // the first time in a folder the snapshot waits for the decision, so nothing the model leaves out is ever taken in;
    // a tool that wants to run ends the wait (hurry): never held up, and what's taken in too much goes out again (cleanup)
    if (ask) await Promise.race([look(root, ask, say), ...(hurry ? [hurry] : [])])
    const no = (i = readInfo(dir)) => i?.worth === false && !i.always
    if (no()) return ''
    if (slow.has(dir)) return '' // its first, huge snapshot is still being made: no message waits for that again
    fs.mkdirSync(dir, { recursive: true })
    release = await lock(dir, 'snapshot', { wait: TURN, urgent: true })
    if (!release) return (log('rewind', 'no snapshot: the store is busy'), '')
    for (let tries = 0; ; tries++) {
      if (no() || !(await ready(root))) return ''
      const add = git(dir, ['add', '-A', '--ignore-errors'], { root, held: release })
      adding.set(dir, () => add.kill('decided'))
      let timer
      const r = await Promise.race([add, new Promise((done) => (timer = setTimeout(done, WAIT, null)))]).finally(() => clearTimeout(timer))
      if (!r) {
        // a huge add: the message goes on without this snapshot, git goes on to its end (killed, it would start from
        // nothing at every message and leave a temp pack each time); the store stays locked until then
        const held = release
        release = null
        slow.add(dir)
        add.then((r) => (r.code > 1 || r.killed) && sweep(dir, 0)).finally(() => (adding.delete(dir), slow.delete(dir), held()))
        return (log('rewind', 'no snapshot for this message: the first one of this folder is still being made'), '')
      }
      adding.delete(dir)
      if (r.killed) sweep(dir, 0) // what the stopped git left (temp packs): gone now
      if (r.killed === 'decided' && tries < 2) continue
      if (r.code > 1 || r.killed) return ''
      break
    }
    const tree = (await git(dir, ['write-tree'], { root })).out.trim()
    if (!tree) return ''
    const commit = (await git(dir, ['commit-tree', tree, '-m', String(turnId)], { root })).out.trim()
    if (!commit) return ''
    await git(dir, ['update-ref', `refs/heart/${chatId}/${turnId}`, commit], { root })
    return commit
  } catch (e) {
    log('rewind', `no snapshot: ${e.message}`)
    return ''
  } finally {
    release?.()
  }
}

// A turn's snapshot as it is in the store now: by its name (a snapshot made again without what's since left out has a
// new id), else by the id the session kept (a fork's). '' when it isn't there any more (deleted on the settings page).
export async function snapshotOf(root, chatId, turn) {
  if (!turn?.snap || !haveGit()) return ''
  const dir = shadowDir(root)
  if (!fs.existsSync(path.join(dir, 'HEAD'))) return ''
  for (const name of [`refs/heart/${chatId}/${turn.id}`, turn.snap]) {
    const r = await git(dir, ['rev-parse', '-q', '--verify', `${name}^{commit}`])
    if (r.code === 0 && r.out.trim()) return r.out.trim()
  }
  return ''
}

// Every file back as it was in the snapshot. Returns { restored, removed } (paths).
export async function restore(root, commit) {
  root = path.resolve(root)
  const dir = shadowDir(root)
  if (!commit || !haveGit() || !fs.existsSync(path.join(dir, 'HEAD'))) return null
  const release = await lock(dir, 'restore', { wait: TURN, urgent: true })
  if (!release) return null
  try {
    if (!(await ready(root))) return null
    const g = (args) => git(dir, args, { root })
    await g(['add', '-A', '--ignore-errors'])
    const now = (await g(['write-tree'])).out.trim()
    const diff = (await g(['diff-tree', '-r', '-z', '--name-status', '--no-renames', commit, now])).out.split('\0').filter(Boolean)
    const restored = []
    const removed = []
    for (let i = 0; i + 1 < diff.length; i += 2) (diff[i] === 'A' ? removed : restored).push(diff[i + 1]) // A: made since
    for (const f of removed) {
      fs.rmSync(path.join(root, f), { force: true })
      for (let d = path.dirname(path.join(root, f)); d !== root && d.startsWith(root); d = path.dirname(d)) {
        try {
          fs.rmdirSync(d) // an emptied folder goes too (not one with something in it)
        } catch {
          break
        }
      }
    }
    for (let i = 0; i < restored.length; i += 100) await g(['checkout', commit, '--', ...restored.slice(i, i + 100)])
    // the index as the files are now: checkout put the restored ones in it; the removed ones go out (no scan of the folder again)
    for (let i = 0; i < removed.length; i += 100) await g(['rm', '--cached', '-q', '--ignore-unmatch', '--', ...removed.slice(i, i + 100)])
    return { restored, removed }
  } finally {
    release()
  }
}

// A session gone: its snapshots' names go, and what only they named (the cleanup, right away)
export async function forget(root, chatId) {
  try {
    const dir = shadowDir(root)
    if (!haveGit() || !fs.existsSync(path.join(dir, 'HEAD'))) return
    const refs = (await git(dir, ['for-each-ref', '--format=%(refname)', `refs/heart/${chatId}/`])).out.split('\n').filter(Boolean)
    if (!refs.length) return
    const release = await lock(dir, 'snapshot', { wait: TURN, urgent: true })
    if (!release) return // the cleanup finds them: the session's file is gone
    try {
      await git(dir, ['update-ref', '--stdin'], { input: refs.map((r) => `delete ${r}\n`).join('') })
    } finally {
      release()
    }
    writeInfo(dir, { ...readInfo(dir), prune: true }) // what only they named goes, now
    cleanSoon(path.basename(dir))
  } catch {}
}

// A copy of a session (/fork): its snapshots under its own name too, so they stay when the first session goes
export async function adopt(root, fromId, toId) {
  try {
    const dir = shadowDir(root)
    if (!haveGit() || !fs.existsSync(path.join(dir, 'HEAD'))) return
    const refs = (await git(dir, ['for-each-ref', '--format=%(objectname) %(refname)', `refs/heart/${fromId}/`])).out.split('\n').filter(Boolean)
    if (!refs.length) return
    const release = await lock(dir, 'snapshot', { wait: TURN, urgent: true })
    if (!release) return
    try {
      await git(dir, ['update-ref', '--stdin'], { input: refs.map((l) => `update refs/heart/${toId}/${l.split('/').slice(3).join('/')} ${l.split(' ')[0]}\n`).join('') })
    } finally {
      release()
    }
  } catch {}
}

// HeartCode's data (snapshots, outputs, logs, sessions…: snapstore.js diskUse) past 2 GB and twice what it was when last
// said (disk.json; it follows the total down, so a cleanup counts): said, with where to see and delete it
export const DISK_SAY = 2e9
export function grewText(total, said) {
  return total >= DISK_SAY && total >= 2 * said ? `HeartCode's data takes ${(total / 1e9).toFixed(1)} GB · /settings → Disk use shows what and deletes it` : null
}
async function diskGrew(tell) {
  try {
    const file = path.join(HOME, 'disk.json')
    const { total } = await work('diskuse', { home: HOME, logs: LOGS }, { unref: true })
    const said = readJson(file, {})?.said ?? 0
    const text = grewText(total, said)
    if (text) tell(text)
    if (text || total < said) writeJson(file, { said: total })
  } catch {}
}

// ---- the cleanup after an update, once (tidy.js), in a worker: never in the way of the start or of an answer ----
// tell(text): a person's session says once what went, when it's worth a line (a program's run never does: its next
// session with a person says it). HEART_NO_TIDY=1 (the tests only) and --temp runs: none.
let tidying = false
export function tidyOnce(tell = null, { after = 200 } = {}) {
  const file = path.join(HOME, 'tidy.json')
  const say = () => {
    const m = readJson(file, null)
    const text = tell && m?.v >= TIDY && !m.said ? tidyText(m.freed ?? 0) : null
    if (!text) return
    writeJson(file, { ...m, said: true })
    tell(text)
  }
  if (process.env.HEART_NO_TIDY === '1' || process.env.HEART_TEMP === '1') return
  if (((m) => (m?.v ?? 0) >= TIDY && !m.pending)(readJson(file, null))) return say() // (pending: sessions in use at the time, done at this start)
  if (tidying) return
  tidying = true
  setTimeout(async () => {
    try {
      const did = await work('tidy', { home: HOME, chunk: LOG_CHUNK, pointer: prompt('agent/image-cut', { file: '\0' }) }, { unref: true })
      if (did.ran) {
        const lean = pruneHelpers() // config.json's marks of models no longer in the list (here: this thread writes the settings)
        if (lean) writeJson(file, ((m) => ({ ...m, freed: (m.freed ?? 0) + lean }))(readJson(file, {})))
        log('rewind', 'the cleanup after the update:', did)
      }
      say()
    } catch (e) {
      log('rewind', `the cleanup after the update failed: ${e.message}`)
    } finally {
      tidying = false
    }
  }, after).unref()
}

// ---- the cleanup, in a worker of its own (snapstore.js clean), one at a time ----
let cleaning = null
const queued = new Map() // only → force
// only: one repo (its folder's name); force: packed whatever its size. Resolves when it (and what was asked meanwhile) is done.
export function cleanSoon(only = null, force = false) {
  queued.set(only, force || queued.get(only) || false)
  cleaning ??= (async () => {
    while (queued.size) {
      const [[one, f]] = queued
      queued.delete(one)
      try {
        const did = await work('snapclean', { home: HOME, only: one, force: f, ...(one && { wait: 30_000 }) }, { unref: true }) // one store, asked for: its turn is waited for
        if (did.freed || did.repos.some((r) => r.error || r.stopped)) log('rewind', 'cleanup:', did)
      } catch (e) {
        log('rewind', `cleanup failed: ${e.message}`)
      }
    }
    cleaning = null
  })()
  return cleaning
}
// A pass a few seconds after the start and every few hours while HeartCode runs (a person's session: app.js).
// tell(text): after the first pass, said once when HeartCode's data has grown a lot (diskGrew)
let started = false
export function startCleaning(tell) {
  if (started) return
  started = true
  setTimeout(() => cleanSoon().then(() => tell && diskGrew(tell)), Number(process.env.HEART_CLEAN_AFTER) || 5000).unref() // HEART_CLEAN_AFTER (ms): the tests only
  setInterval(() => cleanSoon(), 4 * HOUR).unref()
}
