// A skill saved from what it took to get a task done: after a task that took real figuring out (it got stuck and got
// out, or fixed what failed more than once) a cheap model, beside the work and after the answer, writes a how-to skill
// (the steps that worked and the traps) into the project's skills (.heartcode/skills) or the global ones (~/.heart/skills),
// and the user is told. A skill that exists is never overwritten. The model decides whether there is anything to keep.
import fs from 'node:fs'
import path from 'node:path'
import { HOME } from './config.js'
import { frontMatter, loadSkills } from './skills.js'
import { prompt } from './prompts.js'
import { log } from './log.js'

const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n) + '…' : String(s))

// Did it take real figuring out? Got out of a stuck step (or was handed over), or fixed a failing command twice or more.
export const tookFiguring = ({ troubles = [], fixes = 0, unstuckLearned = false, cantTold = false }) => troubles.length > 0 || unstuckLearned || fixes >= 2 || cantTold // cantTold: it said it can't, was sent to look up how, and found a way (the model decides if it's worth a skill)

// The model's reply as a skill: { name, scope, description, body } or null (NONE, or not a skill)
export function parseSkill(reply) {
  const text = String(reply ?? '').trim()
  if (!text || /^\W*none\b/i.test(text)) return null
  const scope = /^\s*scope\s*:\s*(global|project)/im.exec(text)?.[1].toLowerCase() ?? 'project'
  const { meta, body } = frontMatter(text.replace(/^\s*scope\s*:.*\n/im, '').replace(/^```\w*\n|\n```\s*$/g, ''))
  const name = String(meta.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  const description = String(meta.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)
  if (name.length < 3 || description.length < 10 || body.length < 60) return null
  return { name, scope, description, body }
}

// ask(purpose, messages) → the cheap model's text, or null (agent.js: chore)
export async function saveHowTo(s, { task, answer, ran = [], troubles = [] }, ask) {
  if (!s.root) return null
  const steps = [...new Set(troubles.filter((t) => t.step !== 'the task' && t.step !== 'handed over').map((t) => `${t.step}: ${t.why}`))].slice(-4)
  const commands = ran.map((r) => `- ${clip(r.command.replace(/\s+/g, ' '), 200)} → ${r.result}`).join('\n')
  const known = [...loadSkills(s.root).values()].map((k) => `- ${k.name}: ${k.description}`).join('\n')
  const reply = await ask('skill', [{ role: 'user', content: prompt('agent/skill-save', { task: clip(task, 1500), answer: clip(String(answer ?? ''), 2000), steps: steps.join('\n') || '(none)', commands: commands.length > 4000 ? `…${commands.slice(-4000)}` : commands || '(none)', known: known || '(none)' }) }], undefined, 1500)
  const skill = parseSkill(reply)
  if (!skill) return null
  const dir = skill.scope === 'global' ? path.join(HOME, 'skills') : path.join(s.root, '.heartcode', 'skills')
  const file = path.join(dir, `${skill.name}.md`)
  if (loadSkills(s.root).has(skill.name) || fs.existsSync(file) || fs.existsSync(path.join(dir, skill.name, 'SKILL.md'))) return log('skillsave', `${skill.name} exists already: not written`) // yours or an earlier one: never overwritten
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, `---\ndescription: ${skill.description}\nuse: both\n---\n${skill.body}\n\n<!-- saved by HeartCode on ${new Date().toISOString().slice(0, 10)} after a task that took figuring out; edit or delete freely -->\n`)
  const k = loadSkills(s.root).get(skill.name)
  if (k) s.skills?.set(skill.name, k) // the model can load it from now on
  s.ui.step('skill', `saved /${skill.name}${skill.scope === 'global' ? ' (global)' : ' (this project)'}: ${clip(skill.description, 90)}`, '', { note: true })
  log('skillsave', `saved ${file}: ${skill.description}`)
  return file
}
