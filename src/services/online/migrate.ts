import * as local from '../chat/db.js'
import type { Session, StoredFile } from '../chat/types.js'
import type { ApiContext } from './api.js'
import { createOnlineImporter } from './import.js'

export type MigrateProgress = (processed: number, total: number) => void

const MAX_BATCH_COUNT = 16
const MAX_BATCH_BYTES = 2 * 1024 * 1024

/**
 * 注册新账号时把本机离线模式的数据搬上去：
 * 逐会话读取本地 IndexedDB，附件原件随会话上传，最后一次性提交替换账号数据。
 */
export const migrateLocalHistory = async (
  context: ApiContext,
  onProgress?: MigrateProgress
): Promise<number> => {
  const summaries = await local.loadSessionSummaries()
  if (summaries.length === 0) {
    return 0
  }
  const importer = await createOnlineImporter(context)
  try {
    const total = summaries.length
    onProgress?.(0, total)
    const pending: Session[] = []
    const uploaded = new Set<string>()
    let pendingBytes = 0
    let processed = 0
    const flush = async () => {
      if (pending.length === 0) {
        return
      }
      await importer.sink.addSessions([...pending])
      pending.length = 0
      pendingBytes = 0
    }
    for (const summary of summaries) {
      const stored = await local.loadSession(summary.id)
      if (stored) {
        const session: Session = { ...stored, ...summary }
        const files: StoredFile[] = []
        for (const message of session.messages) {
          if (message.role !== 'user') {
            continue
          }
          for (const file of message.files) {
            if (uploaded.has(file.id)) {
              continue
            }
            uploaded.add(file.id)
            const blob = await local.loadFile(file.id)
            if (blob) {
              files.push({ id: file.id, blob })
            }
          }
        }
        if (files.length > 0) {
          await importer.sink.saveFiles(files)
        }
        pending.push(session)
        pendingBytes += JSON.stringify(session).length
        if (pending.length >= MAX_BATCH_COUNT || pendingBytes >= MAX_BATCH_BYTES) {
          await flush()
        }
      }
      processed++
      onProgress?.(processed, total)
    }
    await flush()
    const folders = await local.loadFolders()
    if (folders.length > 0) {
      await importer.sink.saveFolders(folders)
    }
    const result = await importer.commit()
    return result.summaries.length
  } catch (error) {
    await importer.cancel().catch(() => {})
    throw error
  }
}
