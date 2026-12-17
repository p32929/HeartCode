// What a message did to the project's files, for the user (not sent to the model): changed, created and
// deleted files with their line counts, under the message's answer. The tool edits are known from what
// each turn kept (turn.files: the text before the first change); what a shell command did is found by
// comparing the project's files (size and time) from before the message with now.
import fs from 'node:fs'
import path from 'node:path'
import { listFilesAsync } from './tools.js'
import { diffLines, c } from './ui.js'

const BIG = 2_000_000 // a file this big isn't read for its line counts
export async function fileState(root) {
  const m = new Map()
  for (const f of await listFilesAsync(root, 20_000)) {
    try {
      const st = fs.statSync(path.join(root, f))
      m.set(f, `${st.size}:${Math.floor(st.mtimeMs)}`)
    } catch {}
  }
  return m
}

const lines = (t) => (t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0))
// before: fileState from before the message; turn.files: the tool edits' first versions.
// Returns [{ path, status: 'changed'|'created'|'deleted', added, removed, shell }], sorted by path.
export async function filesChanged(root, before, turn) {
  const now = await fileState(root)
  const kept = turn?.files ?? {}
  const out = []
  for (const rel of new Set([...before.keys(), ...now.keys(), ...Object.keys(kept)])) {
    const was = before.get(rel)
    const is = now.get(rel)
    const tool = rel in kept
    if (!tool && was === is) continue
    const text = (f) => { try { return fs.statSync(path.join(root, f)).size < BIG ? fs.readFileSync(path.join(root, f), 'utf8') : null } catch { return null } }
    const old = tool ? kept[rel] : undefined // text before the first tool edit; null: it didn't exist
    const existed = tool ? old !== null : was !== undefined
    const status = is !== undefined ? (existed ? 'changed' : 'created') : existed ? 'deleted' : null // made and removed again: nothing
    if (!status) continue
    let added = 0
    let removed = 0
    const next = is === undefined ? '' : text(rel)
    if (tool && typeof old === 'string' && next !== null) {
      if (next === old) continue // changed and put back
      for (const [t] of diffLines(old, next)) t === '+' ? added++ : t === '-' && removed++
    } else if (status === 'created') added = lines(next ?? '')
    out.push({ path: rel, status, added, removed, shell: !tool })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

// The lines under the answer: a thin rule, then one line per kind.
export function renderFiles(list, width = 60) {
  if (!list.length) return []
  const num = (f) => (f.status === 'deleted' ? '' : ` ${c.ok(`+${f.added}`)}${f.removed ? ` ${c.err(`−${f.removed}`)}` : ''}`)
  const one = (f) => `${f.path}${f.status === 'deleted' ? c.faint(f.shell ? ' (by shell)' : '') : num(f)}${f.shell && f.status !== 'deleted' ? c.faint(' (shell)') : ''}`
  const rows = ['changed', 'created', 'deleted'].map((k) => {
    const these = list.filter((f) => f.status === k)
    if (!these.length) return ''
    const shown = these.slice(0, 8).map(one).join(c.faint(' · '))
    return ` ${c.info(k.padEnd(7))}  ${shown}${these.length > 8 ? c.faint(` · ${these.length - 8} more`) : ''}`
  })
  return [c.faint('─'.repeat(width)), ...rows.filter(Boolean)]
}
