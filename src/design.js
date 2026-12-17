// The design theme: the user's own (a CSS file, like a tweakcn theme) goes along with a message about a UI, so what's built
// uses its colors, fonts, radius and shadows. One for every project (~/.heart/design-theme.css), or for one
// (.heartcode/design-theme.css, which wins). Nothing is sent for any other kind of task, and nothing when there is no file.
import fs from 'node:fs'
import path from 'node:path'
import { HOME } from './config.js'

export const THEME_FILE = 'design-theme.css'
// words of a message about something people look at and use (a generic test of the request, not a list of tools)
export const UI_TASK = /\b(ui|ux|front-?end|web ?(page|site|app)|landing( page)?|dashboard|pages?|screens?|components?|layout|navbar|sidebar|modals?|buttons?|forms?|cards?|css|tailwind|shadcn|react|vue|svelte|flutter|swiftui|design|styl(e|es|ing)|dark mode|responsive|homepage)\b/i

// → { file, text, key } or null: the project's theme, else the global one
export function designTheme(root) {
  for (const file of [root && path.join(root, '.heartcode', THEME_FILE), path.join(HOME, THEME_FILE)].filter(Boolean)) {
    try {
      const text = fs.readFileSync(file, 'utf8').trim()
      if (text) return { file, text, key: `design:${file}:${text.length}:${fs.statSync(file).mtimeMs}` }
    } catch {}
  }
  return null
}
