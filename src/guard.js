// HeartCode is never stopped by a command it runs. A model freeing a port (`lsof -ti :3000 | xargs
// kill -9` lists every process with a connection to it, HeartCode's own too), `pkill -f node`,
// `killall node`, `kill -9 -1`: each would kill HeartCode with it. The commands it runs (macOS, Linux)
// find kill, pkill and killall in a folder of HeartCode's first on their PATH (and `kill`, a shell
// builtin, as a function before the command): these leave out HeartCode, the programs it runs in
// (its terminal, its launcher) and "every process"; the rest are stopped as asked.
// A second guard looks at a command before it runs (wouldStop): when it would stop HeartCode, a program
// it started and relies on (language and MCP servers), another HeartCode or the shell above them, it
// isn't run and the model is told how to do it safely. The targets are worked out from the command
// (pkill/killall by pgrep, `kill 123`, the read-only part of `lsof … | xargs kill` or `kill $(…)`,
// fuser -k, kill-port, Windows' taskkill and Stop-Process); what can't be worked out runs as it is
// (the scripts above and the command's own process group still protect HeartCode).
// ponytail: an absolute /bin/kill inside a script still gets through; on Windows only HeartCode itself,
// its parent and its helpers are known, not the whole tree.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { HOME } from './config.js'

const WIN = process.platform === 'win32'
const DIR = path.join(HOME, 'guard')
const VERSION = 5 // the scripts are written again when this changes

// HeartCode and the processes above it (its launcher, the shell, the terminal), not pid 1
function protectedPids() {
  const pids = [process.pid]
  try {
    let p = process.ppid
    for (let i = 0; i < 8 && p > 1; i++) {
      pids.push(p)
      p = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(p)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    }
  } catch {}
  return pids
}

// what both scripts share: the real kill, and the check of one target
const COMMON = `if [ -n "$HEART_KILL_BIN" ]; then KILL="$HEART_KILL_BIN"; else KILL=/bin/kill; [ -x "$KILL" ] || KILL=/usr/bin/kill; fi # HEART_KILL_BIN: tests only (a recorder; no signal is sent)
mine() { for _h in $HEART_PIDS; do [ "$1" = "$_h" ] || [ "$1" = "-$_h" ] && return 0; done; return 1; } # _h: sh has no locals; a loop variable named like the caller's overwrote it (the terminal got the signal)
`
const KILL = `#!/bin/sh
# HeartCode's kill: as kill, but never HeartCode itself (HEART_PIDS) nor every process (-1)
${COMMON}sig=""
case "$1" in -l|-L) exec "$KILL" "$@";; -s|-n) sig="$1 $2"; shift 2;; -*) sig="$1"; shift;; esac
[ "$1" = "--" ] && shift
out=""; for a in "$@"; do
  case "$a" in -1|0|-0) echo "kill $a: that's every process (HeartCode too): not sent" >&2; continue;; esac
  if mine "$a"; then echo "kill $a: that's HeartCode itself (the program running this command): not stopped" >&2; continue; fi
  out="$out $a"
done
[ -n "$out" ] || exit 1
exec "$KILL" $sig $out
`
// pkill and killall: the processes they'd match (pgrep), without HeartCode's, stopped with kill
const MATCH = (name, toPgrep) => `#!/bin/sh
# HeartCode's ${name}: as ${name}, but never HeartCode itself (HEART_PIDS)
${COMMON}sig="-TERM"
case "$1" in -[0-9]*|-[A-Z]*) sig="$1"; shift;; -s|--signal) sig="-$2"; shift 2;; esac
pids=$(${toPgrep} | tr '\\n' ' ')
out=""; for p in $pids; do mine "$p" && { echo "${name}: left out HeartCode itself (pid $p)" >&2; continue; }; out="$out $p"; done
[ -n "$out" ] || exit 1
exec "$KILL" $sig $out
`
const SCRIPTS = {
  kill: KILL,
  pkill: MATCH('pkill', 'pgrep "$@"'),
  killall: MATCH('killall', 'for n in "$@"; do case "$n" in -*) ;; *) pgrep -x "$n";; esac; done'),
}

let made = null
// The environment and the command, guarded: { env, command }. Nothing changes on Windows.
export function guarded(command, env = process.env) {
  if (WIN) return { env, command }
  try {
    made ??= (() => {
      const stamp = path.join(DIR, `.v${VERSION}`)
      if (!fs.existsSync(stamp)) {
        fs.mkdirSync(DIR, { recursive: true })
        for (const [name, text] of Object.entries(SCRIPTS)) fs.writeFileSync(path.join(DIR, name), text, { mode: 0o755 })
        fs.writeFileSync(path.join(DIR, 'env.sh'), `kill() { "${DIR}/kill" "$@"; }\n`)
        // zsh reads $ZDOTDIR/.zshenv first, always: the function, then back to your own startup files
        fs.writeFileSync(path.join(DIR, '.zshenv'), `kill() { "${DIR}/kill" "$@"; }\nunset ZDOTDIR\n[ -f "$HOME/.zshenv" ] && . "$HOME/.zshenv"\n`)
        fs.writeFileSync(stamp, '')
      }
      return protectedPids().join(' ')
    })()
  } catch {
    return { env, command }
  }
  const fn = `() {  "${DIR}/kill" "$@"; }` // the shell's own kill in shells it starts too (bash: exported functions, both formats; BASH_ENV)
  return {
    env: { ...env, PATH: `${DIR}${path.delimiter}${env.PATH ?? ''}`, HEART_PIDS: `${made} ${[...relied].join(' ')}`, 'BASH_FUNC_kill%%': fn, 'BASH_FUNC_kill()': fn, BASH_ENV: path.join(DIR, 'env.sh'), ENV: path.join(DIR, 'env.sh'), ZDOTDIR: DIR },
    command: `kill() { "${DIR}/kill" "$@"; }\n${command}`, // the shell's own kill, too
  }
}

// Programs HeartCode started and relies on (language and MCP servers, other tools' CLIs): never stopped by a command
export const relied = new Set()
export function rely(child) {
  if (!child?.pid) return child
  relied.add(child.pid)
  child.once('exit', () => relied.delete(child.pid))
  return child
}

// ---- before a command runs ----
const KILLY = /\b(kill|pkill|killall|fuser|taskkill|Stop-Process|kill-?port)\b/i
const READONLY = new Set(['lsof', 'pgrep', 'ps', 'netstat', 'ss', 'pidof', 'grep', 'egrep', 'awk', 'gawk', 'cut', 'tr', 'head', 'tail', 'sort', 'uniq', 'sed', 'wc', 'echo', 'printf', 'tasklist', 'findstr'])
const SIGNAL = /^-(\d+|(SIG)?(HUP|INT|QUIT|KILL|TERM|USR1|USR2|STOP|CONT))$/
const words = (s) => [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
const base = (w) => path.basename(w ?? '').replace(/\.exe$/i, '')
const ints = (t) => {
  const w = t.split(/\s+/).filter(Boolean)
  return w.every((x) => /^\d+$/.test(x)) ? w.map(Number) : []
}
// pgrep leaves its own parent out too, so it's started by a shell (as the model's command would)
const pgrep = (args, cwd) => run('sh', ['-c', 'pgrep "$@"', 'sh', ...args], cwd)
const run = (file, args, cwd) => {
  try {
    return execFileSync(file, args, { cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (e) {
    return String(e.stdout ?? '') // pgrep and fuser exit 1 when nothing matched
  }
}
// The pids a read-only pipeline prints ([] when it isn't read-only, or prints more than pids)
function produced(text, cwd) {
  const ok = text.split('|').every((st) => READONLY.has(base(words(st)[0])) && !/[<>`]|\$\(|system\(|\bsed\b.*(\s-\w*i|\/w)/.test(st.replace(/"[^"]*"|'[^']*'/g, (q) => (/system\(/.test(q) ? q : ''))))
  return ok ? ints(run(WIN ? 'cmd.exe' : 'sh', WIN ? ['/c', text] : ['-c', text], cwd)) : []
}

// pid → why it's off limits, and the process groups they're in
function protect() {
  const why = new Map([[process.pid, 'HeartCode itself']])
  const groups = new Set()
  for (const p of relied) why.set(p, 'a program HeartCode started and relies on')
  if (WIN) return { why: why.set(process.ppid, 'the program HeartCode runs in'), groups, rows: new Map() }
  const rows = new Map()
  for (const l of run('ps', ['-axo', 'pid=,ppid=,pgid=,command=']).split('\n')) {
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)
    if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), cmd: m[4] })
  }
  for (let p = rows.get(process.pid)?.ppid; p > 1 && rows.has(p) && !why.has(p); p = rows.get(p).ppid) why.set(p, 'the shell or program HeartCode runs in')
  for (const [pid, r] of rows) {
    if (/(^|[\s/\\])bin[/\\]heart(code)?\.js\b/.test(r.cmd)) why.set(pid, 'another HeartCode')
    for (let p = r.ppid, n = 0; p > 1 && n < 20 && rows.has(p); p = rows.get(p).ppid, n++) if (relied.has(p)) why.set(pid, 'a program HeartCode relies on')
  }
  for (const pid of why.keys()) if (rows.has(pid)) groups.add(rows.get(pid).pgid)
  return { why, groups, rows }
}

// What this command's kill-like parts would stop: [{ pid } | { group } | { all }]
function targets(cmd, cwd, { why, rows }) {
  const out = []
  for (const stmt of cmd.replace(/\$\{?PPID\}?/g, String(process.pid)).split(/\n|;|&&|\|\||&(?!&)/)) {
    const stages = stmt.split(/\|(?!\|)/)
    stages.forEach((st, i) => {
      const w = words(st)
      let xargs = false
      while (w.length && (/^(sudo|env|command|nohup|exec|time|xargs|npx|[A-Za-z_]+=.*)$/.test(w[0]) || (xargs && w[0].startsWith('-')))) {
        if (w[0] === 'xargs') xargs = true
        else if (xargs && /^-[IneLPdEs]$/.test(w[0])) w.shift()
        w.shift()
      }
      const name = base(w[0])
      const args = w.slice(1)
      if (name === 'kill') {
        let a = args
        if (/^-[lL]$/.test(a[0])) return
        if (/^-[sn]$/.test(a[0])) a = a.slice(2)
        else if (/^-/.test(a[0] ?? '') && a[0] !== '--') a = a.slice(1)
        if (a[0] === '--') a = a.slice(1)
        for (const t of a) {
          if (/^(0|-0|-1)$/.test(t)) out.push({ all: t })
          else if (/^-\d+$/.test(t)) out.push({ group: -Number(t) })
          else if (/^\d+$/.test(t)) out.push({ pid: Number(t) })
        }
        if (xargs && i) for (const pid of produced(stages.slice(0, i).join('|'), cwd)) out.push({ pid })
        for (const m of st.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) for (const pid of produced(m[1] ?? m[2], cwd)) out.push({ pid })
      } else if (name === 'pkill' || name === 'killall') {
        const a = args.filter((t) => !SIGNAL.test(t))
        // pgrep leaves HeartCode and its parents out of what it finds: they're matched here (by name, or -f by command line)
        const pat = a.find((t) => !t.startsWith('-'))
        if (pat != null) {
          const re = new RegExp(name === 'pkill' && a.includes('-x') ? `^(?:${pat})$` : name === 'killall' ? `^${pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` : pat, a.some((t) => /^-\w*i/.test(t)) ? 'i' : '')
          const full = name === 'pkill' && a.some((t) => /^-\w*f/.test(t))
          for (const pid of why.keys()) { const r = rows.get(pid); if (r && re.test(full ? r.cmd : base(r.cmd.split(/\s+/)[0]))) out.push({ pid }) }
        }
        const found = name === 'pkill' ? pgrep(a, cwd) : a.filter((t) => !t.startsWith('-')).map((t) => pgrep(['-x', t], cwd)).join('\n')
        for (const pid of found.split(/\s+/).filter((x) => /^\d+$/.test(x))) out.push({ pid: Number(pid) })
      } else if (name === 'fuser' && args.some((t) => /^-\w*k/.test(t))) {
        const a = args.filter((t) => !SIGNAL.test(t)).map((t) => t.replace(/^(-\w*?)k/, '$1')).filter((t) => t !== '-')
        for (const t of run('fuser', a, cwd).replace(/^\S*:/gm, '').split(/\s+/)) if (/^\d+[a-z]*$/.test(t)) out.push({ pid: parseInt(t) })
      } else if (/^kill-?port$/i.test(name) || /^kill-?port$/i.test(base(w[1]))) {
        for (const t of args) if (/^\d+$/.test(t)) for (const pid of run('lsof', ['-ti', `:${t}`], cwd).split(/\s+/).filter(Boolean)) out.push({ pid: Number(pid) })
      } else if (WIN && /^taskkill$/i.test(name)) {
        const at = (f) => args.findIndex((t) => t.toLowerCase() === f)
        if (at('/pid') >= 0) out.push({ pid: Number(args[at('/pid') + 1]) })
        if (at('/im') >= 0) for (const l of run('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${args[at('/im') + 1]}`], cwd).split('\n')) out.push({ pid: Number(l.split('","')[1]) })
      } else if (WIN && /^Stop-Process$/i.test(name)) {
        const i = args.findIndex((t) => /^-(name|id)$/i.test(t))
        if (i >= 0) for (const t of run('powershell', ['-NoProfile', '-Command', /id/i.test(args[i]) ? `echo ${args[i + 1]}` : `(Get-Process -Name ${args[i + 1]}).Id`], cwd).split(/\s+/)) out.push({ pid: Number(t) })
      }
    })
  }
  return out.filter((t) => t.all || t.group || t.pid)
}

// '' to run the command, or what to tell the model when it would stop what must go on
export function wouldStop(cmd, cwd) {
  if (!KILLY.test(cmd)) return ''
  try {
    const known = protect()
    const { why, groups } = known
    for (const t of targets(cmd, cwd, known)) {
      const reason = t.all ? `\`kill ${t.all}\` stops every process, HeartCode too` : t.group ? (groups.has(t.group) ? `process group ${t.group} is the one HeartCode runs in` : '') : why.has(t.pid) ? `pid ${t.pid} is ${why.get(t.pid)}` : ''
      if (reason) return `Not run: ${reason}. Stopping it would end this whole task. Stop only the exact process: a server by its port with \`lsof -ti:PORT -sTCP:LISTEN\` (only the program listening; plain \`lsof -ti:PORT\` lists the programs connected to it too, HeartCode among them), check it with \`ps -p PID -o command=\`, then \`kill PID\` (Windows: \`netstat -ano | findstr LISTENING\`, then \`taskkill /PID n /F\`). Never stop programs by name (pkill or killall node, heartcode) or everything on a port. A server you started yourself: the background tool stops it.`
    }
  } catch {}
  return ''
}

// ---- a signal that may not be meant ----
// While commands are being waited on, a SIGTERM, SIGHUP or SIGINT came, most likely, from one of them (a
// script that kills "node"), not from the user (Ctrl+C in the full screen is a key press, not a signal).
// Ignored once; the same signal again within 5 seconds is meant, and ends HeartCode.
// (the engine's worker: each change is told to the main thread, where the signals arrive: watchRunning)
let onRunning = null
export const running = new (class extends Set {
  add(v) {
    super.add(v)
    onRunning?.(this.size)
    return this
  }
  delete(v) {
    const r = super.delete(v)
    onRunning?.(this.size)
    return r
  }
})()
export const watchRunning = (fn) => (onRunning = fn)
const lastSignal = new Map()
export function ignoreSignal(sig, n = running.size) {
  const again = Date.now() - (lastSignal.get(sig) ?? 0) < 5000
  lastSignal.set(sig, Date.now())
  return n > 0 && !again
}
