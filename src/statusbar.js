// The status bar's layout, laid out on the main thread from what the engine sends (src/app.js
// statusData: each item rendered, and the rows config.json asks for). cfg.statusBar: a list of
// lines, each either a list of item names (all left-aligned) or { left: [...], right: [...] } to push
// some to the right edge. Item names: provider, model, mode, thinking, images, ctx, tps, cache, cost,
// autocompact, worktree, background, update, jobs, permissions. Unknown names and items that don't
// apply right now are skipped. `cols` is used to right-align; never more than two rows.
import { c, width } from './ui.js'

// The default: one row, the model and context on the left, abilities and controls pushed to the right.
export const DEFAULT_STATUS = [{ left: ['provider', 'model', 'ctx', 'cache', 'tps'], right: ['mode', 'thinking', 'autocompact', 'background', 'worktree', 'permissions', 'cost'] }]
export const DROP_FIRST = ['cache', 'tps', 'images', 'thinking', 'autocompact', 'provider', 'cost', 'mode', 'ctx', 'worktree'] // too narrow: these go, in this order (never cut mid-word)

// data: null or '' (no bar), { msg } (one dim line), or { parts: { name: rendered | null }, layout }
export function statusLine(cols, data) {
  if (!data) return ''
  if (data.msg) return c.dim(data.msg)
  const { parts } = data
  const sep = c.ghost(' │ ')
  const vis = (str) => width(str.replace(/\x1b\[[0-9;]*m/g, ''))
  let layout = Array.isArray(data.layout) && data.layout.length ? data.layout : DEFAULT_STATUS
  // background commands and a newer HeartCode are shown also on a bar laid out before there were these items
  for (const id of ['update', 'background', 'jobs']) if (parts[id] && !JSON.stringify(layout).includes(`"${id}"`)) layout = [...layout.slice(0, -1), ...layout.slice(-1).map((row) => (Array.isArray(row) ? { left: row, right: [id] } : { ...row, right: [id, ...(row.right ?? [])] }))]
  const line = (row) => {
    const gone = new Set()
    const names = (g) => (g ?? []).filter((t) => !gone.has(t)).map((t) => parts[t]).filter(Boolean).join(sep)
    const all = () => [names(Array.isArray(row) ? row : row?.left), names(Array.isArray(row) ? null : row?.right)].filter(Boolean).join(sep)
    for (const t of DROP_FIRST) if (vis(all()) > cols - 2 && parts[t]) gone.add(t)
    const left = names(Array.isArray(row) ? row : row?.left)
    const right = names(Array.isArray(row) ? null : row?.right)
    if (!right) return left
    if (!left) return right
    const pad = cols - 1 - vis(left) - vis(right) - 1 // the renderer adds a leading space; keep 1 to spare on the right
    return pad > 0 ? left + ' '.repeat(pad) + right : `${left}${sep}${right}` // too narrow to split: just join
  }
  // one row that doesn't fit: two (its left part, then its right part), before anything is dropped;
  // never more than two rows below the input
  const fits = (row) => {
    const names = (g) => (g ?? []).map((t) => parts[t]).filter(Boolean).join(sep)
    return vis([names(Array.isArray(row) ? row : row?.left), names(Array.isArray(row) ? null : row?.right)].filter(Boolean).join(sep)) <= cols - 2
  }
  if (layout.length === 1 && !Array.isArray(layout[0]) && layout[0]?.right?.length && !fits(layout[0])) layout = [{ left: layout[0].left }, { left: layout[0].right }]
  return layout.map(line).filter((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim()).slice(0, 2).join('\n')
}
