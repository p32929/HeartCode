// The engine's thread (started by src/host.js): HeartCode itself, src/app.js, with the terminal on the
// main thread reached through src/remote-ui.js. process.argv here is the command line the main thread got.
// HEART_TEST_CRASH_AFTER=<ms> (the tests only): the engine dies, as a bug that gets past its own catch would; the main thread starts it again (HEART_TEST_CRASH_EVERY: each one it starts dies too)
import { workerData } from 'node:worker_threads'
if (process.env.HEART_TEST_CRASH_AFTER && (workerData?.generation === 1 || process.env.HEART_TEST_CRASH_EVERY)) setTimeout(() => (process.removeAllListeners('uncaughtException'), setImmediate(() => { throw new Error('a test crash of the engine') })), Number(process.env.HEART_TEST_CRASH_AFTER)).unref()
const { main, failed } = await import('./app.js')
main().catch(failed)
