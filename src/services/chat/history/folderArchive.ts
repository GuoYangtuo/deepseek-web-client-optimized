import { DEFAULT_FOLDER_ID, createDefaultFolder, type ChatFolder } from '../folderTypes.js'
import type { ArchiveFolder, ArchiveFolders, FolderSession } from './format.js'

export const toArchiveFolders = (folders: ChatFolder[]): ArchiveFolder[] =>
  folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parent_id: folder.parentId,
    order: folder.order,
    expanded: folder.expanded,
    show_all: folder.showAll,
  }))

export const toFolderSession = (session: {
  id: string
  folderId?: string
}): FolderSession => ({
  session_id: session.id,
  folder_id: session.folderId || DEFAULT_FOLDER_ID,
})

export type ImportedFolders = {
  folders: ChatFolder[]
  /** 会话 ID → 文件夹 ID；文件夹不存在的条目在整理时丢弃 */
  sessionFolders: Map<string, string>
}

/**
 * 整理归档中的文件夹树：补齐默认文件夹，把父节点缺失、指向自身或成环的文件夹放回顶层。
 * 归档可能由旧版本或手工修改产生，整理后保证树可以被界面安全渲染。
 */
export const fromArchiveFolders = (entry: ArchiveFolders): ImportedFolders => {
  const folders: ChatFolder[] = []
  const byId = new Map<string, ChatFolder>()
  for (const item of entry.folders) {
    if (byId.has(item.id)) {
      continue
    }
    const folder: ChatFolder = {
      id: item.id,
      name: item.name,
      parentId: item.parent_id,
      order: item.order,
      expanded: item.expanded,
      showAll: item.show_all,
    }
    byId.set(folder.id, folder)
    folders.push(folder)
  }
  const defaultFolder = byId.get(DEFAULT_FOLDER_ID)
  if (defaultFolder) {
    // 默认文件夹始终位于顶层，不能被移动到其他文件夹内。
    defaultFolder.parentId = null
    defaultFolder.order = 0
  } else {
    const folder = createDefaultFolder()
    byId.set(folder.id, folder)
    folders.push(folder)
  }
  for (const folder of folders) {
    if (folder.id === DEFAULT_FOLDER_ID || folder.parentId === null) {
      continue
    }
    if (folder.parentId === folder.id || !byId.has(folder.parentId)) {
      folder.parentId = null
      continue
    }
    const chain = new Set([folder.id])
    let parentId: string | null = folder.parentId
    while (parentId !== null) {
      if (chain.has(parentId) || chain.size > folders.length) {
        folder.parentId = null
        break
      }
      chain.add(parentId)
      parentId = byId.get(parentId)?.parentId ?? null
    }
  }
  const sessionFolders = new Map<string, string>()
  for (const item of entry.sessions) {
    if (byId.has(item.folder_id)) {
      sessionFolders.set(item.session_id, item.folder_id)
    }
  }
  return { folders, sessionFolders }
}
