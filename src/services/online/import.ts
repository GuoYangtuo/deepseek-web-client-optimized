import type { ChatFolder } from '../chat/folderTypes.js'
import type { ImportSink } from '../chat/history/importArchive.js'
import type { Session, SessionSummary, StoredFile } from '../chat/types.js'
import { api, type ApiContext } from './api.js'

/**
 * 在线导入：先在服务器建立一个导入暂存（importId），分批写入会话与附件，
 * 全部成功后再一次性提交，整体替换该账号的数据。
 */
export type OnlineImporter = {
  sink: ImportSink
  commit: () => Promise<{ summaries: SessionSummary[]; folders: ChatFolder[] }>
  cancel: () => Promise<void>
}

export const createOnlineImporter = async (context: ApiContext): Promise<OnlineImporter> => {
  const importId = await api.beginImport(context)
  return {
    sink: {
      addSessions: async (sessions: Session[]) => {
        await api.putImportSessions(context, importId, sessions)
      },
      saveFiles: async (files: StoredFile[]) => {
        for (const file of files) {
          await api.putImportFile(context, importId, file.id, file.blob)
        }
      },
      saveFolders: async (folders: ChatFolder[]) => {
        await api.putImportFolders(context, importId, folders)
      },
      updateSessionFolders: async (mapping: ReadonlyMap<string, string>) => {
        await api.updateImportSessionFolders(context, importId, Object.fromEntries(mapping))
      },
      updateFileTypes: async (
        types: ReadonlyMap<string, string>,
        sessionIds: ReadonlySet<string>
      ) => {
        await api.updateImportFileTypes(context, importId, Object.fromEntries(types), [
          ...sessionIds,
        ])
      },
    },
    commit: () => api.commitImport(context, importId),
    cancel: async () => {
      await api.cancelImport(context, importId)
    },
  }
}
