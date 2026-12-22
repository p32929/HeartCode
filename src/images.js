// Images in a conversation (screenshots a tool returned, pictures the user attached) are megabytes each, as base64 in
// their message. The older ones become a line saying where the image is saved (the model looks at one again with
// read_file); the newest few stay. Plain code with no other part of HeartCode in it: the agent uses it while it works
// (agent.js trimOldImages), the cleanup after an update on the sessions saved before (tidy.js, in a worker).
export const isImage = (p) => p?.type === 'image_url' && typeof p.image_url?.url === 'string' && p.image_url.url.startsWith('data:')

// An image part's bytes and kind: { data (a Buffer), ext } or null
export function imageBytes(part) {
  const got = /^data:image\/([\w.+-]+);base64,(.*)$/s.exec(part?.image_url?.url ?? '')
  return got ? { data: Buffer.from(got[2], 'base64'), ext: got[1].replace('jpeg', 'jpg').replace(/[^\w]/g, '') || 'png' } : null
}

// More than `most` images in these messages: all but the newest `keep` become text(file), each where fileOf(part,
// message) says it is saved ('' : it isn't, and that image stays as it is: nothing is ever lost). The messages are
// changed in place (a message's content is replaced, never edited). Returns how many became a pointer.
export function pointImages(messages, { keep = 4, most = 8, fileOf, text }) {
  const withImages = (messages ?? []).filter((m) => Array.isArray(m?.content) && m.content.some(isImage))
  const count = withImages.reduce((n, m) => n + m.content.filter(isImage).length, 0)
  if (count <= most) return 0
  let left = count - keep // the oldest ones
  let cut = 0
  for (const m of withImages) {
    if (left <= 0) break
    const next = m.content.map((p) => {
      if (!isImage(p) || left <= 0) return p
      left--
      const file = fileOf(p, m)
      if (!file) return p
      cut++
      return { type: 'text', text: text(file) }
    })
    if (next.some((p, i) => p !== m.content[i])) m.content = next
  }
  return cut
}
