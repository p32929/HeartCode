// Read ahead while the model thinks: the files a message most likely needs (their names or what they declare match
// the request's words, and the files changed so far) are read into the session's file cache beside the request, so a
// read_file, and the snapshot after a command, find them ready. Nothing waits for it; a failed read is skipped.
import fs from 'node:fs'
import path from 'node:path'
import { listFilesAsync } from './tools.js'
import { knownNames } from './repomap.js'

const MAX_FILES = 10
const MAX_BYTES = 256_000 // as the snapshot cache (tools.js SNAP_MAX)

// the files most likely wanted for this request, best first: [rel, …]
export function likelyFiles(task, files, names, changed = []) {
  const words = [...new Set(String(task).toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) ?? [])]
  if (!words.length) return [...changed].slice(0, MAX_FILES)
  const declared = new Map()
  for (const { file, name } of names) (declared.get(file) ?? declared.set(file, []).get(file)).push(name.toLowerCase())
  const score = (f) => {
    const parts = f.toLowerCase().split(/[^a-z0-9]+/)
    let n = 0
    for (const w of words) {
      if (parts.includes(w)) n += 3 // a word of the path
      for (const d of declared.get(f) ?? []) if (d === w || (d.length >= 5 && w.length >= 5 && (d.includes(w) || w.includes(d)))) n += 2 // a name it declares
    }
    return n
  }
  const found = files.map((f) => [f, score(f)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([f]) => f)
  return [...new Set([...changed, ...found])].slice(0, MAX_FILES)
}

// Reads them into s.fileCache (the same entries the snapshot makes: { sig, text }). Resolves to how many were read.
export async function readAhead(s, task) {
  const cache = (s.fileCache ??= new Map())
  const list = likelyFiles(task, await listFilesAsync(s.root, 2000), knownNames(s.root), [...(s.changed ?? [])])
  const got = await Promise.all(list.map(async (rel) => {
    try {
      const abs = path.join(s.root, rel)
      const st = await fs.promises.stat(abs)
      const sig = `${st.mtimeMs}:${st.size}`
      if (!st.isFile() || st.size > MAX_BYTES || cache.get(rel)?.sig === sig) return 0
      const text = await fs.promises.readFile(abs, 'utf8')
      cache.set(rel, { sig, text: text.includes('\0') ? null : text })
      return 1
    } catch {
      return 0
    }
  }))
  return got.reduce((a, b) => a + b, 0)
}
