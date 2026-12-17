// A file's outline (where each named thing starts: functions, classes, methods, types) and one thing's
// lines, for read_file's outline and symbol: a big file read by what's in it, not 400 lines at a time.
// Line patterns per language, no parser. ponytail: patterns miss what's unusual (a function made by a
// call, a macro); the model then reads by line range as before.
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'do', 'try', 'with', 'await', 'typeof', 'sizeof', 'elif', 'match'])
const LANG = {
  js: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([\w$]+)/,
    /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/,
    /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum|namespace)\s+([\w$]+)/,
    /^\s+(?:(?:static|async|get|set|public|private|protected|readonly|override)\s+)*#?([\w$]+)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/,
  ],
  py: [/^\s*(?:async\s+)?def\s+(\w+)/, /^\s*class\s+(\w+)/],
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/],
  rs: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+|const\s+|unsafe\s+)*(?:fn|struct|enum|trait|mod|type)\s+(\w+)/, /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([\w]+)/],
  jvm: [
    /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|open|sealed|data|partial)\s+)*(?:class|interface|enum|struct|object|record|protocol|extension)\s+(\w+)/,
    /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|open|suspend|async|virtual|mutating)\s+)*(?:fun|func|def)\s+(\w+)/,
    /^\s*(?:(?:public|private|protected|static|final|synchronized|abstract|override|virtual|async)\s+)+[\w<>[\],.? ]+\s+(\w+)\s*\(/,
  ],
  rb: [/^\s*(?:def|class|module)\s+(?:self\.)?([\w?!]+)/],
  php: [/^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*(?:function|class|interface|trait|enum)\s+(\w+)/],
  c: [/^(?:class|struct|enum|union|namespace)\s+(\w+)/, /^[A-Za-z_][\w\s*&:<>,]*?\b(\w+)\s*\([^;]*\)?\s*\{?\s*$/],
}
const EXT = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', py: 'py', go: 'go', rs: 'rs', java: 'jvm', kt: 'jvm', kts: 'jvm', cs: 'jvm', swift: 'jvm', scala: 'jvm', dart: 'jvm', rb: 'rb', php: 'php', c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c' }
const BY_INDENT = new Set(['py', 'rb'])
export const langOf = (file) => EXT[String(file).split('.').pop().toLowerCase()] ?? null

// [{ line (1-based), name, text }] of the named things a file declares
export function outline(text, file) {
  const lang = langOf(file)
  if (!lang) return []
  const out = []
  const lines = String(text).split('\n')
  for (const [i, l] of lines.entries()) {
    if (l.length > 400 || /^\s*(\/\/|#(?!\[)|\*|\/\*)/.test(l)) continue // minified, or a comment
    for (const re of LANG[lang]) {
      const m = re.exec(l)
      if (m && !KEYWORDS.has(m[1])) {
        out.push({ line: i + 1, name: m[1], text: l.trim().slice(0, 160), indent: l.match(/^\s*/)[0].length })
        break
      }
    }
  }
  return out
}

// The lines of a named thing, [start, end] (1-based), or null: from its first line to its closing brace
// (or, in Python and Ruby, to where the indentation comes back)
export function symbolRange(text, file, name) {
  const lines = String(text).split('\n')
  const hit = outline(text, file).find((x) => x.name === name)
  if (!hit) return null
  const start = hit.line
  const indent = (l) => l.match(/^\s*/)[0].length
  if (BY_INDENT.has(langOf(file))) {
    const at = indent(lines[start - 1])
    let end = start
    for (let i = start; i < lines.length; i++) {
      if (!lines[i].trim()) continue
      if (indent(lines[i]) <= at) {
        if (langOf(file) === 'rb' && /^\s*end\b/.test(lines[i])) end = i + 1
        break
      }
      end = i + 1
    }
    return [start, end]
  }
  // braces, outside strings and comments (roughly: enough for code as people write it)
  let depth = 0
  let opened = false
  for (let i = start - 1; i < lines.length; i++) {
    const l = lines[i].replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '')
    for (const ch of l) {
      if (ch === '{') (depth++, (opened = true))
      else if (ch === '}') depth--
    }
    if (opened && depth <= 0) return [start, i + 1]
    if (!opened && i - start > 3) break // no body (a declaration, an arrow on one line)
  }
  // no braces to follow: to the line before the next thing at its level, at most 80 lines
  const next = outline(text, file).find((x) => x.line > start && indent(lines[x.line - 1]) <= indent(lines[start - 1]))
  return [start, Math.min(next ? next.line - 1 : lines.length, start + 79)]
}
