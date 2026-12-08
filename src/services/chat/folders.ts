import { create } from 'zustand'
import { createId } from '../../utils/id.js'
import * as db from './storage.js'
import { DEFAULT_FOLDER_ID, createDefaultFolder, type ChatFolder } from './folderTypes.js'
import { setSessionsFolder, useChatStore } from './store.js'
import { sessionFolderId, type SessionSummary } from './types.js'

type FolderState = {
  /** 全部文件夹，含默认文件夹；树的层次与顺序由 parentId 与 order 决定。 */
  folders: ChatFolder[]
  ready: boolean
}

export const useFolderStore = create<FolderState>(() => ({
  folders: [],
  ready: false,
}))

const get = useFolderStore.getState
const set = useFolderStore.setState

const sortFolders = (folders: ChatFolder[]) => [...folders].sort((a, b) => a.order - b.order)

const findFolder = (folders: ChatFolder[], id: string) => folders.find((folder) => folder.id === id)

/** 同一父文件夹中末尾的位置，新建与移动都追加到最后。 */
const nextOrder = (folders: ChatFolder[], parentId: string | null) =>
  Math.max(
    -1,
    ...folders
      .filter((folder) => (folder.parentId ?? null) === parentId)
      .map((folder) => folder.order)
  ) + 1

/** folderId 是否为 ancestorId 本身或其后代；用于阻止把文件夹移进自己内部。 */
export const isFolderInside = (
  folders: ChatFolder[],
  folderId: string,
  ancestorId: string
): boolean => {
  let current = findFolder(folders, folderId)
  for (let depth = 0; current && depth <= folders.length; depth++) {
    if (current.id === ancestorId) {
      return true
    }
    current = current.parentId === null ? undefined : findFolder(folders, current.parentId)
  }
  return false
}

export type FolderNode = {
  folder: ChatFolder
  children: FolderNode[]
}

const compareFolders = (a: ChatFolder, b: ChatFolder) =>
  a.id === DEFAULT_FOLDER_ID ? -1 : b.id === DEFAULT_FOLDER_ID ? 1 : a.order - b.order

/** 按父子关系和顺序还原文件夹树；缺失父节点或成环的文件夹作为顶层节点显示。 */
export const buildFolderTree = (folders: ChatFolder[]): FolderNode[] => {
  const ids = new Set(folders.map((folder) => folder.id))
  const children = new Map<string | null, ChatFolder[]>()
  for (const folder of folders) {
    const parentId =
      folder.parentId !== null && folder.parentId !== folder.id && ids.has(folder.parentId)
        ? folder.parentId
        : null
    const siblings = children.get(parentId)
    if (siblings) {
      siblings.push(folder)
    } else {
      children.set(parentId, [folder])
    }
  }
  for (const siblings of children.values()) {
    siblings.sort(compareFolders)
  }
  const seen = new Set<string>()
  const depthLimit = folders.length
  const buildNode = (folder: ChatFolder, depth: number): FolderNode => {
    seen.add(folder.id)
    const nested =
      depth >= depthLimit
        ? []
        : (children.get(folder.id) ?? []).filter((child) => !seen.has(child.id))
    return {
      folder,
      children: nested.map((child) => buildNode(child, depth + 1)),
    }
  }
  const roots = (children.get(null) ?? [])
    .filter((folder) => !seen.has(folder.id))
    .map((folder) => buildNode(folder, 0))
  // 剩余的都是父节点缺失或成环的文件夹，兜底挂到顶层，避免数据异常时从界面消失。
  for (const folder of [...folders].sort(compareFolders)) {
    if (!seen.has(folder.id)) {
      roots.push(buildNode(folder, 0))
    }
  }
  return roots
}

export type FlatFolder = { folder: ChatFolder; depth: number }

export const flattenFolderTree = (nodes: FolderNode[], depth = 0): FlatFolder[] =>
  nodes.flatMap((node) => [
    { folder: node.folder, depth },
    ...flattenFolderTree(node.children, depth + 1),
  ])

/** 会话实际显示的文件夹；归属的文件夹不存在时退回默认文件夹。 */
export const resolveSessionFolderId = (session: SessionSummary, folders: ChatFolder[]) =>
  findFolder(folders, sessionFolderId(session)) ? sessionFolderId(session) : DEFAULT_FOLDER_ID

/** 切换数据源时递增，丢弃仍在进行的旧读取结果。 */
let epoch = 0

const load = async (): Promise<void> => {
  const current = epoch
  try {
    let folders = await db.loadFolders()
    if (current !== epoch) {
      return
    }
    if (!folders.some((folder) => folder.id === DEFAULT_FOLDER_ID)) {
      const folder = createDefaultFolder()
      await db.saveFolder(folder)
      if (current !== epoch) {
        return
      }
      folders = [...folders, folder]
    }
    set({ folders: sortFolders(folders), ready: true })
  } catch (error) {
    if (current !== epoch) {
      return
    }
    db.reportStorageError('read folders')(error)
    // 读取失败时保证默认文件夹可用，历史对话仍能按默认分组显示。
    set({ folders: [createDefaultFolder()], ready: true })
  }
}

let initTask: Promise<void> | undefined

export const initFolders = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  initTask ??= load().finally(() => {
    initTask = undefined
  })
  return initTask
}

/** 历史导入替换数据后重新读取文件夹树。 */
export const reloadFolders = (): Promise<void> => load()

/** 切换离线/在线模式时清空文件夹树，等待下一次 initFolders 重新读取。 */
export const resetFolders = () => {
  epoch += 1
  initTask = undefined
  set({ folders: [], ready: false })
}

/** 新建文件夹；返回新 ID 供界面立即进入重命名。 */
export const createFolder = async (parentId: string | null = null): Promise<string | null> => {
  const folders = get().folders
  const parent = parentId === null ? undefined : findFolder(folders, parentId)
  const folder: ChatFolder = {
    id: createId(),
    name: '',
    parentId: parent?.id ?? null,
    order: nextOrder(folders, parent?.id ?? null),
    expanded: true,
    showAll: false,
  }
  set({ folders: sortFolders([...folders, folder]) })
  try {
    await db.saveFolder(folder)
    if (parent && !parent.expanded) {
      await setFolderExpanded(parent.id, true)
    }
    return folder.id
  } catch (error) {
    db.reportStorageError('create folder')(error)
    set({ folders: get().folders.filter((item) => item.id !== folder.id) })
    return null
  }
}

export const renameFolder = async (id: string, name: string): Promise<boolean> => {
  const folder = findFolder(get().folders, id)
  if (!folder || folder.name === name) {
    return true
  }
  const next = { ...folder, name }
  set({
    folders: get().folders.map((item) => (item.id === id ? next : item)),
  })
  try {
    await db.saveFolder(next)
    return true
  } catch (error) {
    db.reportStorageError('rename folder')(error)
    set({
      folders: get().folders.map((item) => (item.id === id ? folder : item)),
    })
    return false
  }
}

export const setFolderExpanded = async (id: string, expanded: boolean): Promise<void> => {
  const folder = findFolder(get().folders, id)
  if (!folder || folder.expanded === expanded) {
    return
  }
  const next = { ...folder, expanded }
  set({
    folders: get().folders.map((item) => (item.id === id ? next : item)),
  })
  try {
    await db.saveFolder(next)
  } catch (error) {
    db.reportStorageError('save folder expanded state')(error)
  }
}

export const setFolderShowAll = async (id: string, showAll: boolean): Promise<void> => {
  const folder = findFolder(get().folders, id)
  if (!folder || folder.showAll === showAll) {
    return
  }
  const next = { ...folder, showAll }
  set({
    folders: get().folders.map((item) => (item.id === id ? next : item)),
  })
  try {
    await db.saveFolder(next)
  } catch (error) {
    db.reportStorageError('save folder session limit')(error)
  }
}

/** 移动会话到文件夹：先更新界面，落盘失败时退回原位置。 */
export const moveSessionToFolder = async (
  sessionId: string,
  folderId: string
): Promise<boolean> => {
  const folder = findFolder(get().folders, folderId)
  const session = useChatStore.getState().sessions.find((item) => item.id === sessionId)
  if (!folder || !session) {
    return false
  }
  const previous = resolveSessionFolderId(session, get().folders)
  if (previous === folderId) {
    return true
  }
  setSessionsFolder(new Set([sessionId]), folderId)
  try {
    await db.moveSessions([sessionId], folderId)
    if (!folder.expanded) {
      await setFolderExpanded(folderId, true)
    }
    return true
  } catch (error) {
    db.reportStorageError('move session')(error)
    setSessionsFolder(new Set([sessionId]), previous)
    return false
  }
}

/** 移动文件夹到新的父文件夹；parentId 为 null 表示移到顶层。 */
export const moveFolder = async (
  id: string,
  parentId: string | null
): Promise<boolean> => {
  const folders = get().folders
  const folder = findFolder(folders, id)
  if (!folder || id === DEFAULT_FOLDER_ID) {
    return false
  }
  if (parentId !== null && (!findFolder(folders, parentId) || isFolderInside(folders, parentId, id))) {
    return false
  }
  if ((folder.parentId ?? null) === parentId) {
    return true
  }
  const next = { ...folder, parentId, order: nextOrder(folders, parentId) }
  set({
    folders: sortFolders(get().folders.map((item) => (item.id === id ? next : item))),
  })
  try {
    await db.saveFolder(next)
    if (parentId !== null) {
      await setFolderExpanded(parentId, true)
    }
    return true
  } catch (error) {
    db.reportStorageError('move folder')(error)
    set({
      folders: sortFolders(get().folders.map((item) => (item.id === id ? folder : item))),
    })
    return false
  }
}

/** 同一父文件夹内按拖动位置重新排列；跨父级拖动时同时改变父级。 */
export const moveFolderAround = async (
  id: string,
  targetId: string,
  position: 'before' | 'after'
): Promise<boolean> => {
  if (id === DEFAULT_FOLDER_ID || id === targetId || targetId === DEFAULT_FOLDER_ID) {
    return false
  }
  const folders = get().folders
  const folder = findFolder(folders, id)
  const target = findFolder(folders, targetId)
  if (!folder || !target) {
    return false
  }
  const parentId = target.parentId ?? null
  // 目标父级不能位于被拖动文件夹内部，否则会形成环。
  if (parentId !== null && isFolderInside(folders, parentId, id)) {
    return false
  }
  const siblings = folders
    .filter(
      (item) =>
        item.id !== id && item.id !== DEFAULT_FOLDER_ID && (item.parentId ?? null) === parentId
    )
    .sort((a, b) => a.order - b.order)
  const index = siblings.findIndex((item) => item.id === targetId)
  if (index < 0) {
    return false
  }
  const insertAt = position === 'before' ? index : index + 1
  const ordered = [...siblings.slice(0, insertAt), folder, ...siblings.slice(insertAt)]
  const updates = ordered.map((item, order) =>
    item.id === id ? { ...item, parentId, order } : { ...item, order }
  )
  const changed = updates.filter((item) => {
    const previous = findFolder(folders, item.id)
    return !previous || previous.order !== item.order || (previous.parentId ?? null) !== (item.parentId ?? null)
  })
  const updatedById = new Map(updates.map((item) => [item.id, item]))
  set({
    folders: sortFolders(get().folders.map((item) => updatedById.get(item.id) ?? item)),
  })
  try {
    await db.saveFolders(changed)
    if (parentId !== null) {
      await setFolderExpanded(parentId, true)
    }
    return true
  } catch (error) {
    db.reportStorageError('reorder folders')(error)
    set({ folders: sortFolders(get().folders.map((item) => findFolder(folders, item.id) ?? item)) })
    return false
  }
}

/**
 * 删除文件夹：其中的子文件夹与会话移到默认文件夹，不删除任何对话；
 * 默认文件夹本身不能删除。
 */
export const deleteFolder = async (id: string): Promise<boolean> => {
  if (id === DEFAULT_FOLDER_ID) {
    return false
  }
  const folders = get().folders
  const folder = findFolder(folders, id)
  if (!folder || !findFolder(folders, DEFAULT_FOLDER_ID)) {
    return false
  }
  const children = folders.filter((item) => item.parentId === id)
  const baseOrder = nextOrder(folders, DEFAULT_FOLDER_ID) - 1
  const movedFolders = children.map((item, index) => ({
    ...item,
    parentId: DEFAULT_FOLDER_ID,
    order: baseOrder + index + 1,
  }))
  const movedFoldersById = new Map(movedFolders.map((item) => [item.id, item]))
  const movedSessions = useChatStore
    .getState()
    .sessions.filter((session) => resolveSessionFolderId(session, folders) === id)
  try {
    await db.saveFolders(movedFolders)
    await db.deleteFolder(id)
    await db.moveSessions(
      movedSessions.map((session) => session.id),
      DEFAULT_FOLDER_ID
    )
  } catch (error) {
    db.reportStorageError('delete folder')(error)
    return false
  }
  set({
    folders: sortFolders(
      folders
        .filter((item) => item.id !== id)
        .map((item) => movedFoldersById.get(item.id) ?? item)
    ),
  })
  setSessionsFolder(
    new Set(movedSessions.map((session) => session.id)),
    DEFAULT_FOLDER_ID
  )
  return true
}
