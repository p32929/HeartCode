#!/usr/bin/env node
// HeartCode's entry. The main thread keeps only the terminal: the screen, the keys, the signals (src/host.js).
// Everything else, the engine, runs in a worker thread (src/engine.js → src/app.js), so the screen never
// waits on it. Here: what kind of run this is, from the flags, with as little loaded as possible, and the
// engine started at once (it loads while the screen's own code does).
import { Worker } from 'node:worker_threads'
import { parseCli, runKind } from '../src/cli.js'

const argv = process.argv.slice(2)
if (argv.includes('--version') || argv.includes('-v')) {
  console.log((await import('../src/config.js')).VERSION)
} else if (argv.includes('--help') || argv.includes('-h')) {
  console.log((await import('../src/commands.js')).HELP)
} else {
  const color = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR // as src/ui.js sees it; the engine is told
  let kind = 'own'
  try {
    // "--resume <id>": only a saved session's id is one (the sessions index is read only when the flag is there)
    const isId = argv.some((a) => a === '--resume' || a === '-r') ? (await import('../src/sessions.js')).chatInfo : () => false
    const { f, positionals } = parseCli(argv, (id) => Boolean(isId(id)))
    kind = runKind(f, positionals, argv, Boolean(process.stdin.isTTY && process.stdout.isTTY))
  } catch {
    kind = 'own' // a flag the engine will complain about, with the terminal its own
  }
  const early = [] // what the engine says before the screen's code has loaded
  const worker = new Worker(new URL('../src/engine.js', import.meta.url), { argv, execArgv: [], stdin: kind === 'own', workerData: { color, kind, generation: 1 } })
  const keep = (m) => early.push(m)
  worker.on('message', keep)
  const died = {} // the engine ending before the screen's code has loaded: taken in then
  worker.on('error', (e) => (died.error = e))
  worker.on('exit', (code) => (died.code = code))
  const { runHost } = await import('../src/host.js')
  await runHost({ argv, kind, color, worker: { worker, early, keep, died } })
}
