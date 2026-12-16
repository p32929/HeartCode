// Does a file still parse after an edit? A quick check with what's on the machine (Node for JS and JSON,
// python3, bash, ruby, php, gofmt), its error said with the edit's result: a broken edit is fixed at once,
// not found three steps later. A kind of file no tool here checks: nothing said.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { onPath } from './spawn.js'

const run = (cmd, args, input) =>
  new Promise((done) => {
    const p = execFile(cmd, args, { timeout: 5000, maxBuffer: 1 << 20 }, (e, out, err) => done(e ? String(err || out || e.message) : ''))
    if (input !== undefined) p.stdin.end(input)
  })
// a copy of the text, for the tools that read a file (named so the error names the file)
async function withCopy(rel, text, fn) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'heart-syntax-'))) // as the tools print it (macOS: /private/var/…)
  const file = path.join(dir, path.basename(rel))
  try {
    fs.writeFileSync(file, text)
    return (await fn(file)).replaceAll(file, rel).replaceAll(dir + path.sep, '')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
const CHECKS = {
  '.json': async (rel, text) => {
    try {
      if (text.trim()) JSON.parse(text)
      return ''
    } catch (e) {
      return e.message
    }
  },
  '.js': (rel, text) => withCopy(rel, text, (f) => run(process.execPath, ['--check', f])),
  '.mjs': (rel, text) => withCopy(rel, text, (f) => run(process.execPath, ['--check', f])),
  '.cjs': (rel, text) => withCopy(rel, text, (f) => run(process.execPath, ['--check', f])),
  '.py': (rel, text) => onPath('python3') && withCopy(rel, text, (f) => run('python3', ['-m', 'py_compile', f]).then((o) => o.split('\n').filter((l) => !/^Traceback|^\s+File "<|py_compile|^\s+(raise|compile|code =|source_bytes)/.test(l)).join('\n'))),
  '.sh': (rel, text) => onPath('bash') && withCopy(rel, text, (f) => run('bash', ['-n', f])),
  '.rb': (rel, text) => onPath('ruby') && withCopy(rel, text, (f) => run('ruby', ['-c', f]).then((o) => (/Syntax OK/.test(o) ? '' : o))),
  '.php': (rel, text) => onPath('php') && withCopy(rel, text, (f) => run('php', ['-l', f]).then((o) => (/No syntax errors/.test(o) ? '' : o))),
  '.go': (rel, text) => onPath('gofmt') && withCopy(rel, text, (f) => run('gofmt', ['-e', '-l', f]).then((o) => (/:\d+:\d+:/.test(o) ? o : ''))),
}

// The file's parse error after an edit, a few lines of it, or '' (it parses, or nothing here checks it)
export async function syntaxError(rel, text) {
  const check = CHECKS[path.extname(rel).toLowerCase()]
  if (!check) return ''
  // JS with JSX or TypeScript syntax isn't for node --check: left to the language server
  if (/\.(c|m)?js$/.test(rel) && /<\/?[A-Z][\w.]*[\s/>]|\binterface\s+\w+\s*\{|:\s*(string|number|boolean)\b/.test(text)) return ''
  try {
    const out = String((await check(rel, text)) || '').trim()
    return out ? out.split('\n').filter((l) => l.trim() && !/^\s+at /.test(l) && !/^Node\.js v/.test(l)).slice(0, 6).join('\n') : ''
  } catch {
    return '' // a checker that failed itself: no verdict
  }
}
