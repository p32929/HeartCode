// A council: the same hard question to the best 2-3 of your models at once, each answering on its own, then the answers
// compared (where they agree, where they differ, the likeliest right one). From /council, or the council tool the model
// calls when it marks itself unsure. The requests go out in parallel; one that fails is left out.
import { prompt } from './prompts.js'
import { clip } from './tools.js'
import { log } from './log.js'
import { failedTest, unreliable } from './record.js'

const SIZE = 3 // the best-ranked of your other models, up to this many with the one in use

// the council: the best-ranked other models first (the team's order), then the one in use; up to SIZE
const weak = (t) => Number(failedTest(t) || unreliable(t))
export function councilModels(s) {
  const me = { provider: s.client.provider, model: s.client.model, self: true }
  const others = (s.team?.() ?? []).filter((t) => !s.gaveUp?.has(`${t.provider}/${t.model}`)).sort((a, b) => weak(a) - weak(b)) // one that failed its test or most of its work comes last, not out
  return [...others.slice(0, SIZE - 1), me]
}

// → text: the comparison, then each model's answer; throws when no model answered
export async function askCouncil(s, question, signal, { history = false } = {}) {
  question = String(question ?? '').trim()
  if (!question) return 'error: say the question in "question"'
  if (!s.engineFor) return 'error: there are no other models to ask here'
  const past = history ? (s.chat?.history ?? []).slice(-3).map((h) => `User: ${clip(h.task, 600)}\nAssistant: ${clip(String(h.answer ?? ''), 1200)}`).join('\n\n') : ''
  const request = prompt('agent/council-ask', { question, past })
  const models = councilModels(s)
  s.ui.spinner(`asking ${models.map((t) => t.model).join(', ')}`)
  const got = (await Promise.all(models.map(async (t) => {
    try {
      const { client } = await s.engineFor({ provider: t.provider, model: t.model })
      client.purpose = 'council'
      client.retryIf = (e, attempt) => attempt < 2 && !e.notStarted // a model that is down is left out, not waited for
      const reply = await client.chat({ messages: [{ role: 'user', content: request }] }, { signal })
      return reply.content?.trim() ? { by: t.model, text: reply.content.trim(), client } : null
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) throw e
      s.ui.warn(`${t.model} couldn't answer the council: ${clip(e.message, 120)}`)
      return null
    }
  }))).filter(Boolean)
  s.ui.stopSpin()
  if (!got.length) throw new Error('none of the models answered')
  s.ui.step('council', `${got.map((g) => g.by).join(', ')} answered`, '', { note: true })
  log('council', `${got.length} of ${models.length} answered: ${question}`)
  const answers = got.map((g, i) => `### ${i + 1}. ${g.by}\n${g.text}`).join('\n\n')
  if (got.length === 1) return `Only ${got[0].by} answered.\n\n${answers}`
  let compared = ''
  try {
    const first = got[0].client // the best-ranked of those that answered
    first.purpose = 'council'
    compared = (await first.chat({ messages: [{ role: 'user', content: prompt('agent/council-compare', { question, answers }) }] }, { signal })).content?.trim() ?? ''
  } catch (e) {
    if (e.name === 'AbortError' || signal?.aborted) throw e
    log('council', `compare failed: ${e.message}`)
  }
  return `${compared ? `${compared}\n\n` : ''}The answers:\n\n${answers}`
}
