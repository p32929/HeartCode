// The project as it was before each message, kept in a shadow git repo of its own (HOME/snapshots/<project>)
// that works on the project's files without touching its .git (git --git-dir=<shadow> --work-tree=<project>):
// no commit, stash or index change in the project's repo. /rewind puts every file back as it was, shell
// commands' changes included: files made since are deleted, deleted ones come back. What the project's
// .gitignore and .git/info/exclude leave out is left out; node_modules, .git, dist, build and HeartCode's
// own folder always. No git on the machine: nothing is kept, and /rewind works as it did.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { HOME } from './config.js'
import { log } from './log.js'
import { spawnCmd, onPath } from './spawn.js'

const DEFAULT_EXCLUDE = ['.git', 'node_modules', 'dist', 'build', '.heartcode', '.DS_Store']
export const shadowDir = (root) => path.join(HOME, 'snapshots', createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16))
export const haveGit = () => Boolean(onPath('git'))

// git run in the shadow repo; { out, code }
function git(root, args, { input } = {}) {
  return new Promise((resolve) => {
    const base = ['--git-dir', shadowDir(root), '--work-tree', path.resolve(root), '-c', 'core.quotepath=off', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'gc.auto=0', '-c', 'user.name=HeartCode', '-c', 'user.email=heartcode@localhost']
    const child = spawnCmd('git', [...base, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_INDEX_FILE: undefined } })
    let out = ''
    const timer = setTimeout(() => child.kill(), 60_000) // a huge folder: not waited on for ever
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', () => {})
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
    child.on('error', () => (clearTimeout(timer), resolve({ out: '', code: -1 })))
    child.on('close', (code) => (clearTimeout(timer), resolve({ out, code: code ?? -1 })))
  })
}

async function ready(root) {
  const dir = shadowDir(root)
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true })
    if ((await git(root, ['init', '-q'])).code !== 0) return false
  }
  let own = ''
  try {
    own = fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8') // the project's own
  } catch {}
  fs.mkdirSync(path.join(dir, 'info'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'info', 'exclude'), `${DEFAULT_EXCLUDE.join('\n')}\n${own}`)
  return true
}

// The project as it is now, as a commit kept under a name of this session's (so it stays while the session
// does). Returns the commit's id, or '' (no git, or it failed: the message goes on without).
export async function snapshot(root, chatId, turnId) {
  try {
    if (!haveGit() || path.resolve(root) === os.homedir() || path.resolve(root) === path.parse(root).root || !(await ready(root))) return '' // not the home folder or a drive
    if ((await git(root, ['add', '-A', '--ignore-errors'])).code > 1) return ''
    const tree = (await git(root, ['write-tree'])).out.trim()
    if (!tree) return ''
    const commit = (await git(root, ['commit-tree', tree, '-m', String(turnId)])).out.trim()
    if (!commit) return ''
    await git(root, ['update-ref', `refs/heart/${chatId}/${turnId}`, commit])
    return commit
  } catch (e) {
    log('rewind', `no snapshot: ${e.message}`)
    return ''
  }
}

// Every file back as it was in the snapshot. Returns { restored, removed } (paths).
export async function restore(root, commit) {
  if (!commit || !haveGit() || !(await ready(root))) return null
  await git(root, ['add', '-A', '--ignore-errors'])
  const now = (await git(root, ['write-tree'])).out.trim()
  const diff = (await git(root, ['diff-tree', '-r', '-z', '--name-status', '--no-renames', commit, now])).out.split('\0').filter(Boolean)
  const restored = []
  const removed = []
  for (let i = 0; i + 1 < diff.length; i += 2) (diff[i] === 'A' ? removed : restored).push(diff[i + 1]) // A: made since
  for (const f of removed) {
    fs.rmSync(path.join(root, f), { force: true })
    for (let d = path.dirname(path.join(root, f)); d !== path.resolve(root) && d.startsWith(path.resolve(root)); d = path.dirname(d)) {
      try {
        fs.rmdirSync(d) // an emptied folder goes too (not one with something in it)
      } catch {
        break
      }
    }
  }
  for (let i = 0; i < restored.length; i += 100) await git(root, ['checkout', commit, '--', ...restored.slice(i, i + 100)])
  // the index as the files are now: checkout put the restored ones in it; the removed ones go out (no scan of the folder again)
  for (let i = 0; i < removed.length; i += 100) await git(root, ['rm', '--cached', '-q', '--ignore-unmatch', '--', ...removed.slice(i, i + 100)])
  return { restored, removed }
}

// A session gone: its snapshots' names go (git forgets what nothing names, when it next tidies)
export async function forget(root, chatId) {
  try {
    if (!haveGit() || !fs.existsSync(shadowDir(root))) return
    const refs = (await git(root, ['for-each-ref', '--format=%(refname)', `refs/heart/${chatId}/`])).out.split('\n').filter(Boolean)
    for (const r of refs) await git(root, ['update-ref', '-d', r])
  } catch {}
}
