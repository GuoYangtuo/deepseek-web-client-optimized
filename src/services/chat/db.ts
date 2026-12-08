import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { DEFAULT_FOLDER_ID, createDefaultFolder, type ChatFolder } from './folderTypes.js'
import {
  toSessionSummary,
  type Session,
  type SessionSearchMatch,
  type SessionSummary,
  type StoredFile,
} from './types.js'

export type { StoredFile }

/** IndexedDB 存储结构版本；新增或调整存储、索引时递增。 */
const DB_VERSION = 13

/** 文件引用留在摘要中，删除会话时通过索引判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

/** 草稿附件的元信息；原件单独存放，改文字时不必重写整个大文件。 */
export type StoredDraftAttachment = {
  id: string
  name: string
  /** 保存时解析出的 MIME，恢复时用它重建 File */
  type: string
  size: number
  isImage: boolean
  /** 已上传到 API 时的 file_id；刷新后可直接复用，不必重新上传 */
  serverId: string | null
}

/** 输入框草稿；按数据源（本地数据或账号 ID）与会话区分，null 是新对话。 */
export type StoredDraft = {
  /** `${source}:${sessionId ?? ''}` */
  key: string
  source: string
  sessionId: string | null
  text: string
  attachments: StoredDraftAttachment[]
  updatedAt: number
}

interface ChatDB extends DBSchema {
  /** 当前使用的会话，界面读写都在这里 */
  sessions: { key: string; value: Session }
  sessionSummaries: {
    key: string
    value: StoredSessionSummary
    indexes: { fileIds: string }
  }
  /** 当前使用的文件原件 */
  files: { key: string; value: StoredFile }
  /** 对话历史文件夹树；默认文件夹也作为普通记录保存在这里 */
  folders: { key: string; value: ChatFolder }
  /**
   * 历史导入的暂存：导入过程中会话与原件只写入这两个存储，`sessions` / `files` 保持不变；
   * 全部校验通过后在一个事务中替换正式数据并清空暂存，失败时只清空暂存。
   */
  sessionsStaging: { key: string; value: Session }
  filesStaging: { key: string; value: StoredFile }
  foldersStaging: { key: string; value: ChatFolder }
  /** 输入框草稿的文本与附件元信息，按 source 索引以便整个数据源一起清理 */
  drafts: { key: string; value: StoredDraft; indexes: { source: string } }
  /** 草稿附件原件；不参与会话的附件引用统计 */
  draftFiles: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null

const storedSummary = (session: Session): StoredSessionSummary => ({
  ...toSessionSummary(session),
  fileIds: [
    ...new Set(
      session.messages.flatMap((message) =>
        message.role === 'user' ? message.files.map((file) => file.id) : []
      )
    ),
  ],
})

const abortTransaction = (tx: { abort(): void }) => {
  try {
    tx.abort()
  } catch {
    // 事务已因请求失败中止。
  }
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
const getDB = () =>
  (dbPromise ??= openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db, _oldVersion, _newVersion, tx) {
      // 初始化当前格式需要的存储与索引，不迁移旧消息。
      for (const name of [
        'sessions',
        'files',
        'folders',
        'sessionsStaging',
        'filesStaging',
        'foldersStaging',
      ] as const) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' })
        }
      }
      const summaries = db.objectStoreNames.contains('sessionSummaries')
        ? tx.objectStore('sessionSummaries')
        : db.createObjectStore('sessionSummaries', { keyPath: 'id' })
      if (!summaries.indexNames.contains('fileIds')) {
        summaries.createIndex('fileIds', 'fileIds', { multiEntry: true })
      }
      if (!db.objectStoreNames.contains('drafts')) {
        const drafts = db.createObjectStore('drafts', { keyPath: 'key' })
        drafts.createIndex('source', 'source')
      }
      if (!db.objectStoreNames.contains('draftFiles')) {
        db.createObjectStore('draftFiles', { keyPath: 'id' })
      }
    },
  }).catch((error: unknown) => {
    // 打开失败后允许界面重试，避免一直复用已拒绝的 Promise。
    dbPromise = null
    throw error
  }))

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await (await getDB()).getAll('sessionSummaries')).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> =>
  (await getDB()).get('sessions', id)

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

/** 在标题和全部消息（含未选中的分支）中查找关键词，返回会话 ID 与命中位置的摘要。 */
export const searchSessions = async (query: string): Promise<SessionSearchMatch[]> => {
  const needle = collapseText(query).toLowerCase()
  if (!needle) {
    return []
  }
  const results: SessionSearchMatch[] = []
  const tx = (await getDB()).transaction('sessions', 'readonly')
  await Promise.all([
    (async () => {
      for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
        const session = cursor.value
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
    })(),
    tx.done,
  ])
  return results
}

export const loadFolders = async (): Promise<ChatFolder[]> => (await getDB()).getAll('folders')

/** 批量写入文件夹：新建、重命名、调整顺序与展开状态都用它。 */
export const saveFolders = async (folders: ChatFolder[]): Promise<void> => {
  if (!folders.length) {
    return
  }
  const tx = (await getDB()).transaction('folders', 'readwrite')
  await Promise.all([...folders.map((folder) => tx.store.put(folder)), tx.done])
}

export const saveFolder = (folder: ChatFolder): Promise<void> => saveFolders([folder])

/** 删除文件夹记录；需要先把它里面的会话和子文件夹移到别处。 */
export const deleteFolder = async (id: string): Promise<void> => {
  if (id === DEFAULT_FOLDER_ID) {
    return
  }
  const tx = (await getDB()).transaction('folders', 'readwrite')
  await Promise.all([tx.store.delete(id), tx.done])
}

/** 把会话移动到文件夹，同时更新详情与列表元数据；未打开的会话不读取消息。 */
export const moveSessions = async (ids: readonly string[], folderId: string): Promise<void> => {
  if (!ids.length) {
    return
  }
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const id of ids) {
          const session = await tx.objectStore('sessions').get(id)
          if (session) {
            session.folderId = folderId
            await tx.objectStore('sessions').put(session)
            await tx.objectStore('sessionSummaries').put(storedSummary(session))
            continue
          }
          const summaries = tx.objectStore('sessionSummaries')
          const summary = await summaries.get(id)
          if (summary) {
            summary.folderId = folderId
            await summaries.put(summary)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

export const saveSession = async (session: Session, files: StoredFile[] = []): Promise<void> => {
  const summary = storedSummary(session)
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const file of files) {
          await tx.objectStore('files').put(file)
        }
        await tx.objectStore('sessions').put(session)
        await tx.objectStore('sessionSummaries').put(summary)
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 未打开的会话也可重命名，只读取该会话，原子更新详情和列表。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const sessions = tx.objectStore('sessions')
        const session = await sessions.get(id)
        if (session) {
          session.title = title
          await sessions.put(session)
          await tx.objectStore('sessionSummaries').put(storedSummary(session))
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 删除会话，仅清理已无会话引用的本地原件；远端文件不删。 */
export const deleteSession = async (sessionId: string): Promise<void> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const summaries = tx.objectStore('sessionSummaries')
        const summary = await summaries.get(sessionId)
        await tx.objectStore('sessions').delete(sessionId)
        await summaries.delete(sessionId)
        for (const id of summary?.fileIds ?? []) {
          if ((await summaries.index('fileIds').count(id)) === 0) {
            await tx.objectStore('files').delete(id)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

const putFiles = async (store: 'files' | 'filesStaging', files: StoredFile[]) => {
  if (!files.length) {
    return
  }
  const tx = (await getDB()).transaction(store, 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const saveFiles = (files: StoredFile[]): Promise<void> => putFiles('files', files)

export const loadFile = async (id: string): Promise<Blob | undefined> =>
  (await (await getDB()).get('files', id))?.blob

/** 清空导入暂存：开始导入前清除上次中断（如关闭页面）遗留的数据，导入失败后清除本次写入。 */
export const clearStaging = async (): Promise<void> => {
  const tx = (await getDB()).transaction(
    ['sessionsStaging', 'filesStaging', 'foldersStaging'],
    'readwrite'
  )
  await Promise.all([
    tx.objectStore('sessionsStaging').clear(),
    tx.objectStore('filesStaging').clear(),
    tx.objectStore('foldersStaging').clear(),
    tx.done,
  ])
}

export const addStagingSessions = async (sessions: Session[]): Promise<void> => {
  if (!sessions.length) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([...sessions.map((session) => tx.store.add(session)), tx.done])
}

export const saveStagingFiles = (files: StoredFile[]): Promise<void> =>
  putFiles('filesStaging', files)

/** 导入归档中的文件夹树；没有文件夹数据时暂存为空，提交时只保留默认文件夹。 */
export const saveStagingFolders = async (folders: ChatFolder[]): Promise<void> => {
  if (!folders.length) {
    return
  }
  const tx = (await getDB()).transaction('foldersStaging', 'readwrite')
  await Promise.all([...folders.map((folder) => tx.store.put(folder)), tx.done])
}

/** 归档里的会话归属可能在文件夹数据之后才读到，读取完成后统一回填。 */
export const updateStagingSessionFolders = async (
  mapping: ReadonlyMap<string, string>
): Promise<void> => {
  if (mapping.size === 0) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const [id, folderId] of mapping) {
          const session = await tx.store.get(id)
          if (session && session.folderId !== folderId) {
            session.folderId = folderId
            await tx.store.put(session)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 回填 MIME，保留归档中的 isImage 标识。 */
export const updateStagingFileTypes = async (
  types: ReadonlyMap<string, string>,
  sessionIds: ReadonlySet<string>
): Promise<void> => {
  if (sessionIds.size === 0) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const id of sessionIds) {
          const session = await tx.store.get(id)
          if (!session) {
            continue
          }
          let changed = false
          for (const message of session.messages) {
            if (message.role !== 'user') {
              continue
            }
            for (const file of message.files) {
              const type = types.get(file.id) ?? ''
              if (file.mimeType !== type) {
                file.mimeType = type
                changed = true
              }
            }
          }
          if (changed) {
            await tx.store.put(session)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/**
 * 导入完成后用暂存替换正式数据：同一事务中替换会话、摘要、原件和文件夹，并清空暂存。
 * 逐条游标复制，同一时间只读取一条记录；事务失败时整体回滚，正式数据不变。
 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  const summaries: SessionSummary[] = []
  const tx = (await getDB()).transaction(
    [
      'sessions',
      'sessionSummaries',
      'files',
      'folders',
      'sessionsStaging',
      'filesStaging',
      'foldersStaging',
    ],
    'readwrite'
  )
  const move = async (from: 'sessionsStaging' | 'filesStaging', to: 'sessions' | 'files') => {
    try {
      const target = tx.objectStore(to)
      await target.clear()
      if (to === 'sessions') {
        await tx.objectStore('sessionSummaries').clear()
      }
      for (
        let cursor = await tx.objectStore(from).openCursor();
        cursor;
        cursor = await cursor.continue()
      ) {
        await target.put(cursor.value)
        if (to === 'sessions') {
          const summary = storedSummary(cursor.value as Session)
          await tx.objectStore('sessionSummaries').put(summary)
          summaries.push(toSessionSummary(summary))
        }
      }
      await tx.objectStore(from).clear()
    } catch (error) {
      // 同步抛出的错误不会让事务自动回滚，需显式中止，避免只提交清空和部分移入。
      abortTransaction(tx)
      throw error
    }
  }
  const moveFolders = async () => {
    try {
      const target = tx.objectStore('folders')
      await target.clear()
      let hasDefault = false
      for (
        let cursor = await tx.objectStore('foldersStaging').openCursor();
        cursor;
        cursor = await cursor.continue()
      ) {
        await target.put(cursor.value)
        if (cursor.value.id === DEFAULT_FOLDER_ID) {
          hasDefault = true
        }
      }
      // 没有文件夹数据的归档（例如官方导出的 ZIP）只保留默认文件夹。
      if (!hasDefault) {
        await target.put(createDefaultFolder())
      }
      await tx.objectStore('foldersStaging').clear()
    } catch (error) {
      abortTransaction(tx)
      throw error
    }
  }
  await Promise.all([
    move('sessionsStaging', 'sessions'),
    move('filesStaging', 'files'),
    moveFolders(),
    tx.done,
  ])
  // 直接返回本次提交的列表，调用方无需在替换成功后再发起可能失败的读取。
  return summaries
}

const draftKey = (source: string, sessionId: string | null) => `${source}:${sessionId ?? ''}`

/** 读取某个数据源的全部草稿（各会话与「新对话」）。 */
export const loadDrafts = async (source: string): Promise<StoredDraft[]> =>
  (await getDB()).getAllFromIndex('drafts', 'source', source)

/** 写入草稿；文本和附件元信息很小，每次输入都可以直接覆盖。 */
export const saveDraft = async (
  source: string,
  sessionId: string | null,
  text: string,
  attachments: StoredDraftAttachment[]
): Promise<void> => {
  await (await getDB()).put('drafts', {
    key: draftKey(source, sessionId),
    source,
    sessionId,
    text,
    attachments,
    updatedAt: Date.now(),
  })
}

export const deleteDraft = async (source: string, sessionId: string | null): Promise<void> => {
  await (await getDB()).delete('drafts', draftKey(source, sessionId))
}

/** 上传完成后把 file_id 写进草稿记录；只改附件元信息，不覆盖同时发生的文字修改。 */
export const setDraftAttachmentServerId = async (
  source: string,
  sessionId: string | null,
  attachmentId: string,
  serverId: string
): Promise<void> => {
  const tx = (await getDB()).transaction('drafts', 'readwrite')
  const store = tx.objectStore('drafts')
  const draft = await store.get(draftKey(source, sessionId))
  const attachment = draft?.attachments.find((item) => item.id === attachmentId)
  if (draft && attachment && !attachment.serverId) {
    attachment.serverId = serverId
    await store.put(draft)
  }
  await tx.done
}

/** 保存草稿附件原件；原件只写一次，后续改文字不会重写。 */
export const saveDraftFiles = async (files: StoredFile[]): Promise<void> => {
  if (files.length === 0) {
    return
  }
  const tx = (await getDB()).transaction('draftFiles', 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const loadDraftFile = async (id: string): Promise<Blob | undefined> =>
  (await (await getDB()).get('draftFiles', id))?.blob

export const deleteDraftFiles = async (ids: string[]): Promise<void> => {
  if (ids.length === 0) {
    return
  }
  const tx = (await getDB()).transaction('draftFiles', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

/** 清空某个数据源的全部草稿与原件，用于清空或替换该数据源的历史。 */
export const deleteSourceDrafts = async (source: string): Promise<void> => {
  const tx = (await getDB()).transaction(['drafts', 'draftFiles'], 'readwrite')
  const stored = await tx.objectStore('drafts').index('source').getAll(source)
  for (const draft of stored) {
    await tx.objectStore('drafts').delete(draft.key)
    for (const attachment of draft.attachments) {
      await tx.objectStore('draftFiles').delete(attachment.id)
    }
  }
  await tx.done
}

/** 本地存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}
