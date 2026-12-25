// One job in a worker of its own (work.js): the slow file work of files.js, off the main thread. Nothing shared:
// it gets its arguments, sends back its result (or its error), and ends.
import { parentPort, workerData } from 'node:worker_threads'
import { listFiles, foldersOf, searchScan, copyTree, folderEntries, fileState } from './files.js'
import { repoMap, knownNames } from './repomap.js'
import { scan, clean, sizes, remove } from './snapstore.js'
import { diskUse, dropKind, diskList, diskRead } from './disk.js'
import { tidy } from './tidy.js'
import { gzipParts } from './parts.js'

const JOBS = {
  files: ({ root, limit }) => listFiles(root, limit),
  folders: ({ root }) => [...foldersOf(root)],
  search: (a) => searchScan(a),
  copy: ({ root, dir }) => copyTree(root, dir),
  folder: ({ root, abs, limit }) => folderEntries(root, abs, limit),
  repomap: ({ root, chars }) => ({ map: repoMap(root, chars), known: knownNames(root) }),
  state: ({ root, limit }) => [...fileState(root, limit)],
  snapscan: scan,
  snapclean: clean,
  snapsizes: sizes,
  snapdelete: remove,
  diskuse: diskUse,
  dropkind: dropKind,
  disklist: diskList,
  diskread: diskRead,
  tidy,
  gzparts: ({ dirs }) => dirs.map((d) => gzipParts(d)),
}
try {
  parentPort.postMessage({ value: await JOBS[workerData.job](workerData.args) })
} catch (e) {
  parentPort.postMessage({ error: e.message, stack: e.stack })
}
