// Slow work in a worker of its own, so the main thread stays free: the screen draws, keys are read, Esc stops
// things, other requests stream. Each job gets its own worker (nothing shared between jobs: no races) that ends
// with it; Esc (the signal) ends it at once. ponytail: a worker per job (~30 ms to start); a pool if that shows.
import { Worker } from 'node:worker_threads'

const WORKER = new URL('./worker.js', import.meta.url)
const stopped = () => Object.assign(new Error('stopped'), { name: 'AbortError' })

// unref: the program doesn't stay open for it (the background cleanup)
export function work(job, args, { signal, unref = false } = {}) {
  if (signal?.aborted) return Promise.reject(stopped())
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { workerData: { job, args }, execArgv: [] }) // none of the main's flags (--input-type, --eval: a worker can't start with them)
    if (unref) w.unref()
    let done = false
    const finish = (fn, v) => {
      if (done) return
      done = true
      signal?.removeEventListener('abort', stop)
      fn(v)
      w.terminate().catch(() => {})
    }
    const stop = () => finish(reject, stopped())
    signal?.addEventListener('abort', stop, { once: true })
    w.once('message', (m) => (m.error ? finish(reject, Object.assign(new Error(m.error), { stack: m.stack })) : finish(resolve, m.value)))
    w.once('error', (e) => finish(reject, e))
    w.once('exit', (code) => finish(reject, new Error(`the worker ended (${code}) before its job did`)))
  })
}
