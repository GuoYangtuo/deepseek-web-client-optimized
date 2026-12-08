import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  isImage,
  markUploadInterrupted,
  resolveMimeType,
  restoreUploadTask,
  uploadAttachment,
  validateFiles,
  useUploads,
  type UploadTask,
} from '../attachments.js'
import { getActiveAccount } from '../online/auth.js'
import { useSettings } from '../settings.js'
import * as db from './db.js'
import type { FileAttachment } from './types.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
}

type Draft = { text: string; attachments: DraftAttachment[] }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/**
 * 输入框草稿按数据源保存在本机 IndexedDB：文本与附件元信息写在 drafts，
 * 附件原件写在 draftFiles（只写一次）。切换数据源时切回该数据源自己的草稿。
 */
export const useDrafts = create<{ drafts: Map<string | null, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (sessionId: string | null): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

/** 草稿归属的数据源：本地数据用 local，在线模式用账号 ID。 */
export const draftSource = (): string => getActiveAccount()?.userId ?? 'local'

/** 草稿记录里只放元信息；原件在 draftFiles 中按 id 单独保存。 */
const metadataOf = (draft: Draft): db.StoredDraftAttachment[] => {
  const tasks = useUploads.getState().tasks
  return draft.attachments.map((attachment) => {
    const task = tasks[attachment.id]
    return {
      id: attachment.id,
      name: attachment.file.name,
      type: resolveMimeType(attachment.file),
      size: attachment.file.size,
      isImage: attachment.isImage,
      serverId: task?.status === 'done' ? task.serverId : null,
    }
  })
}

/** 草稿写入失败只影响刷新后的恢复，不打断输入。 */
const persist = (source: string, sessionId: string | null, draft: Draft) =>
  (draft.text || draft.attachments.length > 0
    ? db.saveDraft(source, sessionId, draft.text, metadataOf(draft))
    : db.deleteDraft(source, sessionId)
  ).catch(() => {})

const updateDraft = (sessionId: string | null, update: (draft: Draft) => Draft) => {
  const source = draftSource()
  let changed = EMPTY_DRAFT
  useDrafts.setState((state) => {
    changed = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (changed.text || changed.attachments.length > 0) {
      drafts.set(sessionId, changed)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })
  void persist(source, sessionId, changed)
}

export const setDraftText = (sessionId: string | null, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

const upload = (sessionId: string | null, attachment: DraftAttachment, apiKey: string) => {
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口；完成后把 file_id 写进草稿，
  // 刷新后即可直接复用，不必重新上传。草稿此时可能已切换数据源或被清空，按发起时的来源写入。
  const source = draftSource()
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  )
    .then((serverId) => db.setDraftAttachmentServerId(source, sessionId, attachment.id, serverId))
    .catch(() => {})
}

/** 整批校验通过后才加入草稿并开始上传。 */
export const addDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const error = validateFiles(files, getDraft(sessionId).attachments.length)
  if (error) {
    return error
  }
  const added = files.map(
    (file): DraftAttachment => ({
      id: createId(),
      file,
      isImage: isImage(resolveMimeType(file)),
    })
  )
  // 先写原件再更新草稿记录，避免刷新后记录指向尚未写入的原件。
  void db
    .saveDraftFiles(added.map((attachment) => ({ id: attachment.id, blob: attachment.file })))
    .catch(() => {})
  updateDraft(sessionId, (draft) => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  added.forEach((attachment) => upload(sessionId, attachment, apiKey))
  return null
}

export const retryDraftAttachment = (
  sessionId: string | null,
  attachmentId: string,
  apiKey: string
) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (attachment) {
    upload(sessionId, attachment, apiKey)
  }
}

/** 发送按钮和实际提交共用规则：有内容，且全部附件已上传成功。 */
export const prepareDraftMessage = (draft: Draft, tasks: Record<string, UploadTask>) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const files: (FileAttachment & { serverId: string; blob: Blob })[] = []
  for (const attachment of draft.attachments) {
    const task = tasks[attachment.id]
    if (task?.status !== 'done' || !task.serverId) {
      return null
    }
    files.push({
      id: attachment.id,
      serverId: task.serverId,
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
      blob: attachment.file,
    })
  }
  return { text, files }
}

export const removeDraftAttachment = (sessionId: string | null, attachmentId: string) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  cancelUpload(attachment.id)
  void db.deleteDraftFiles([attachment.id]).catch(() => {})
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
}

/** 发送成功后原件与 serverId 已交给会话，草稿及其原件一起删除。 */
export const clearSentDraft = (sessionId: string | null) => {
  const ids = getDraft(sessionId).attachments.map((attachment) => attachment.id)
  void db.deleteDraftFiles(ids).catch(() => {})
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 删除会话后释放尚未发送的草稿及上传任务，持久化的记录一并删除。 */
export const clearDraft = (sessionId: string | null) => {
  const attachments = getDraft(sessionId).attachments
  attachments.forEach((attachment) => cancelUpload(attachment.id))
  void db.deleteDraftFiles(attachments.map((attachment) => attachment.id)).catch(() => {})
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 清空或替换历史后丢弃该数据源的全部草稿，包括已持久化的记录与原件。 */
export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => cancelUpload(attachment.id))
  }
  useDrafts.setState({ drafts: new Map() })
  void db.deleteSourceDrafts(draftSource()).catch(() => {})
}

/** 切换数据源时只清空内存；各数据源已持久化的草稿在切回时恢复。 */
export const resetDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => cancelUpload(attachment.id))
  }
  useDrafts.setState({ drafts: new Map() })
}

/** 注销账号后清掉该账号在本机保存的草稿。 */
export const clearSourceDrafts = (source: string) => {
  void db.deleteSourceDrafts(source).catch(() => {})
}

/**
 * 读取当前数据源的草稿，启动和切换数据源后调用。
 * 内存中已有（加载期间刚输入）的草稿优先；缺少原件的附件会被丢弃。
 */
export const loadDrafts = async (): Promise<void> => {
  const source = draftSource()
  const stored = await db.loadDrafts(source).catch(() => [])
  if (draftSource() !== source) {
    return
  }
  const apiKey = useSettings.getState().apiKey ?? ''
  const restored = new Map<string | null, Draft>()
  const pending: { sessionId: string | null; attachment: DraftAttachment }[] = []
  for (const item of stored) {
    if (useDrafts.getState().drafts.has(item.sessionId)) {
      continue
    }
    const attachments: DraftAttachment[] = []
    for (const meta of item.attachments) {
      const blob = await db.loadDraftFile(meta.id).catch(() => undefined)
      if (!blob) {
        continue
      }
      const attachment: DraftAttachment = {
        id: meta.id,
        file: new File([blob], meta.name, { type: meta.type }),
        isImage: meta.isImage,
      }
      attachments.push(attachment)
      if (meta.serverId) {
        restoreUploadTask(meta.id, meta.serverId)
      } else {
        pending.push({ sessionId: item.sessionId, attachment })
      }
    }
    if (!item.text && attachments.length === 0) {
      if (item.attachments.length > 0) {
        void db.deleteDraft(source, item.sessionId).catch(() => {})
      }
      continue
    }
    restored.set(item.sessionId, { text: item.text, attachments })
    if (attachments.length !== item.attachments.length) {
      void persist(source, item.sessionId, { text: item.text, attachments })
    }
  }
  if (draftSource() !== source) {
    return
  }
  // 加载附件原件期间用户可能已经继续输入，合并时以内存中的版本为准。
  const drafts = new Map(useDrafts.getState().drafts)
  const merged = new Set<string>()
  for (const [sessionId, draft] of restored) {
    if (drafts.has(sessionId)) {
      continue
    }
    drafts.set(sessionId, draft)
    draft.attachments.forEach((attachment) => merged.add(attachment.id))
  }
  useDrafts.setState({ drafts })
  for (const { sessionId, attachment } of pending) {
    if (!merged.has(attachment.id)) {
      continue
    }
    if (apiKey) {
      upload(sessionId, attachment, apiKey)
    } else {
      // 没有 API Key 时给出可重试的失败状态，填好 Key 后点重试即可上传。
      markUploadInterrupted(attachment.id)
    }
  }
}
