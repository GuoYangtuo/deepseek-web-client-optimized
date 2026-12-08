import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { ChatFolder } from '../chat/folderTypes.js'
import {
  toSessionSummary,
  type Session,
  type SessionSearchMatch,
  type SessionSummary,
} from '../chat/types.js'
import { getActiveAccount } from './auth.js'
/**
 * 在线模式的本地缓存：后端写入成功后同步一份到本机 IndexedDB，
 * 连不上服务器时用缓存展示历史对话。按账号分库，互不覆盖。
 */
type CachedSummary = SessionSummary & { fileIds: string[] }

type CachedFile = { id: string; blob: Blob }

interface CacheDB extends DBSchema {
  sessions: { key: string; value: Session }
  sessionSummaries: {
    key: string
    value: CachedSummary
    indexes: { fileIds: string }
  }
  folders: { key: string; value: ChatFolder }
  files: { key: string; value: CachedFile }
}

let opened: { userId: string; promise: Promise<IDBPDatabase<CacheDB>> } | null = null

const getDB = () => {
  const userId = getActiveAccount()?.userId
  if (!userId) {
    return null
  }
  if (opened?.userId === userId) {
    return opened.promise
  }
  const promise = openDB<CacheDB>(`chat-demo-online-cache-${userId}`, 1, {
    upgrade(db) {
      db.createObjectStore('sessions', { keyPath: 'id' })
      const summaries = db.createObjectStore('sessionSummaries', { keyPath: 'id' })
      summaries.createIndex('fileIds', 'fileIds', { multiEntry: true })
      db.createObjectStore('folders', { keyPath: 'id' })
      db.createObjectStore('files', { keyPath: 'id' })
    },
  }).catch((error: unknown) => {
    opened = null
    throw error
  })
  opened = { userId, promise }
  return promise
}

const fileIdsOf = (session: Session) => [
  ...new Set(
    session.messages.flatMap((message) =>
      message.role === 'user' ? message.files.map((file) => file.id) : []
    )
  ),
]

export const loadSummaries = async (): Promise<SessionSummary[]> => {
  const db = await getDB()
  if (!db) {
    return []
  }
  return (await db.getAll('sessionSummaries')).map(toSessionSummary)
}

/** 列表以服务器为准，同时清理服务器上已不存在的缓存会话。 */
export const replaceSummaries = async (sessions: SessionSummary[]): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      const summaries = tx.objectStore('sessionSummaries')
      const previous = new Map<string, CachedSummary>(
        (await summaries.getAll()).map((summary) => [summary.id, summary] as const)
      )
      await summaries.clear()
      for (const session of sessions) {
        await summaries.put({
          ...toSessionSummary(session),
          fileIds: previous.get(session.id)?.fileIds ?? [],
        })
      }
      const keep = new Set(sessions.map((session) => session.id))
      const sessionsStore = tx.objectStore('sessions')
      for (const id of await sessionsStore.getAllKeys()) {
        if (!keep.has(id)) {
          await sessionsStore.delete(id)
        }
      }
    })(),
    tx.done,
  ])
}

export const loadSession = async (id: string): Promise<Session | undefined> => {
  const db = await getDB()
  return db ? db.get('sessions', id) : undefined
}

export const saveSession = async (session: Session): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessions').put(session),
    tx.objectStore('sessionSummaries').put({
      ...toSessionSummary(session),
      fileIds: fileIdsOf(session),
    }),
    tx.done,
  ])
}

export const patchSession = async (
  id: string,
  patch: { title?: string; folderId?: string }
): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      const sessions = tx.objectStore('sessions')
      const session = await sessions.get(id)
      if (session) {
        await sessions.put({ ...session, ...patch })
      }
      const summaries = tx.objectStore('sessionSummaries')
      const summary = await summaries.get(id)
      if (summary) {
        await summaries.put({ ...summary, ...patch })
      }
    })(),
    tx.done,
  ])
}

export const deleteSession = async (id: string): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      const summaries = tx.objectStore('sessionSummaries')
      const summary = await summaries.get(id)
      await tx.objectStore('sessions').delete(id)
      await summaries.delete(id)
      for (const fileId of summary?.fileIds ?? []) {
        if ((await summaries.index('fileIds').count(fileId)) === 0) {
          await tx.objectStore('files').delete(fileId)
        }
      }
    })(),
    tx.done,
  ])
}

const SEARCH_SNIPPET_BEFORE = 60
const SEARCH_SNIPPET_AFTER = 160

const collapseText = (text: string) => text.replace(/\s+/g, ' ').trim()

const matchSnippet = (text: string, needle: string): string | null => {
  const normalized = collapseText(text)
  const index = normalized.toLowerCase().indexOf(needle)
  if (index < 0) {
    return null
  }
  const start = Math.max(0, index - SEARCH_SNIPPET_BEFORE)
  const end = Math.min(normalized.length, index + needle.length + SEARCH_SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${normalized.slice(start, end)}${end < normalized.length ? '…' : ''}`
}

const searchableText = (message: Session['messages'][number]) =>
  message.role === 'user'
    ? message.content
    : message.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n')

/** 服务器不可用时的本地搜索，规则与离线模式相同。 */
export const search = async (query: string): Promise<SessionSearchMatch[]> => {
  const db = await getDB()
  const needle = collapseText(query).toLowerCase()
  if (!db || !needle) {
    return []
  }
  const results: SessionSearchMatch[] = []
  for (const session of await db.getAll('sessions')) {
    if (session.title.toLowerCase().includes(needle)) {
      results.push({ id: session.id, snippet: null })
      continue
    }
    let snippet: string | null = null
    for (const message of session.messages) {
      snippet = matchSnippet(searchableText(message), needle)
      if (snippet) {
        break
      }
    }
    if (snippet) {
      results.push({ id: session.id, snippet })
    }
  }
  return results
}

export const loadFolders = async (): Promise<ChatFolder[]> => {
  const db = await getDB()
  return db ? db.getAll('folders') : []
}

export const replaceFolders = async (folders: ChatFolder[]): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction('folders', 'readwrite')
  await Promise.all([
    (async () => {
      await tx.store.clear()
      for (const folder of folders) {
        await tx.store.put(folder)
      }
    })(),
    tx.done,
  ])
}

export const saveFolders = async (folders: ChatFolder[]): Promise<void> => {
  const db = await getDB()
  if (!db || folders.length === 0) {
    return
  }
  const tx = db.transaction('folders', 'readwrite')
  await Promise.all([...folders.map((folder) => tx.store.put(folder)), tx.done])
}

export const deleteFolder = async (id: string): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  await db.delete('folders', id)
}

export const saveFiles = async (files: { id: string; blob: Blob }[]): Promise<void> => {
  const db = await getDB()
  if (!db || files.length === 0) {
    return
  }
  const tx = db.transaction('files', 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const saveFile = (file: CachedFile): Promise<void> => saveFiles([file])

export const loadFile = async (id: string): Promise<Blob | undefined> => {
  const db = await getDB()
  return db ? (await db.get('files', id))?.blob : undefined
}

export const clearAll = async (): Promise<void> => {
  const db = await getDB()
  if (!db) {
    return
  }
  const tx = db.transaction(['sessions', 'sessionSummaries', 'folders', 'files'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessions').clear(),
    tx.objectStore('sessionSummaries').clear(),
    tx.objectStore('folders').clear(),
    tx.objectStore('files').clear(),
    tx.done,
  ])
}
