import { listSessionRows } from './db.js'

const SNIPPET_BEFORE = 60
const SNIPPET_AFTER = 160

const collapse = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

const snippetOf = (text, needle) => {
  const normalized = collapse(text)
  const index = normalized.toLowerCase().indexOf(needle)
  if (index < 0) {
    return null
  }
  const start = Math.max(0, index - SNIPPET_BEFORE)
  const end = Math.min(normalized.length, index + needle.length + SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${normalized.slice(start, end)}${end < normalized.length ? '…' : ''}`
}

const messageText = (message) => {
  if (message?.role === 'user') {
    return typeof message.content === 'string' ? message.content : ''
  }
  if (message?.role === 'assistant' && Array.isArray(message.blocks)) {
    return message.blocks
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
  }
  return ''
}

/** 与前端本地搜索一致：先匹配标题，再在全部消息（含未选中的分支）中查找。 */
export const searchSessions = (userId, query) => {
  const needle = collapse(query).toLowerCase()
  if (!needle) {
    return []
  }
  const matches = []
  for (const row of listSessionRows(userId)) {
    if (String(row.title ?? '').toLowerCase().includes(needle)) {
      matches.push({ id: row.id, snippet: null })
      continue
    }
    let session
    try {
      session = JSON.parse(row.data)
    } catch {
      continue
    }
    const messages = Array.isArray(session?.messages) ? session.messages : []
    let snippet = null
    for (const message of messages) {
      snippet = snippetOf(messageText(message), needle)
      if (snippet) {
        break
      }
    }
    if (snippet) {
      matches.push({ id: row.id, snippet })
    }
  }
  return matches
}
