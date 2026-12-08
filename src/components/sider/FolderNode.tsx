import clsx from 'clsx'
import { useState, type DragEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconEditOutline16,
  IconEllipsisOutline16,
  IconFolderOutline16,
  IconPlusOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { Menu, type MenuOption } from '../base/Menu.js'
import { showToast } from '../base/toastState.js'
import { DEFAULT_FOLDER_ID, type ChatFolder } from '../../services/chat/folderTypes.js'
import {
  createFolder,
  moveFolder,
  moveFolderAround,
  moveSessionToFolder,
  renameFolder,
  setFolderExpanded,
  setFolderShowAll,
  type FolderNode,
} from '../../services/chat/folders.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { FOLDER_DRAG_TYPE, SESSION_DRAG_TYPE } from './dragTypes.js'
import { SessionItem } from './SessionItem.js'
import styles from './FolderNode.module.css'

/** 默认文件夹只显示最近变化的这些对话，其余折叠起来。 */
const DEFAULT_VISIBLE_SESSIONS = 5

type FolderNodeViewProps = {
  node: FolderNode
  depth: number
  activeId: string | null
  sessionsByFolder: Map<string, SessionSummary[]>
  /** 正在重命名的文件夹 ID；新建文件夹后也会进入重命名 */
  renamingId: string | null
  onStartRename: (id: string) => void
  onStopRename: () => void
  onDeleteSession: (session: SessionSummary) => void
  onMoveSession: (session: SessionSummary) => void
  onDeleteFolder: (folder: ChatFolder) => void
  /** 清空默认文件夹中的对话 */
  onClearFolder: (folder: ChatFolder) => void
}

export const FolderNodeView = (props: FolderNodeViewProps) => {
  const { node, depth, activeId, sessionsByFolder, renamingId } = props
  const t = useTranslate()
  const { folder } = node
  const isDefault = folder.id === DEFAULT_FOLDER_ID
  const [dragZone, setDragZone] = useState<'before' | 'into' | 'after' | null>(null)
  const displayName =
    folder.name.trim() || (isDefault ? t('defaultFolderName') : t('untitledFolder'))
  const sessions = sessionsByFolder.get(folder.id) ?? []
  const collapsed = isDefault && !folder.showAll && sessions.length > DEFAULT_VISIBLE_SESSIONS
  const visibleSessions = collapsed ? sessions.slice(0, DEFAULT_VISIBLE_SESSIONS) : sessions
  const indent = { paddingLeft: 8 + depth * 16 }

  if (renamingId === folder.id) {
    const finish = (name: string) => {
      props.onStopRename()
      const trimmed = name.trim()
      if (trimmed && trimmed !== displayName) {
        void renameFolder(folder.id, trimmed).then((ok) => {
          if (!ok) {
            showToast({ key: 'folderRenameFailed', type: 'error' })
          }
        })
      }
    }
    return (
      <input
        className={styles.renameInput}
        style={indent}
        defaultValue={folder.name}
        placeholder={displayName}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            props.onStopRename()
          }
        }}
      />
    )
  }

  const createSubfolder = async () => {
    const id = await createFolder(folder.id)
    if (id) {
      props.onStartRename(id)
    } else {
      showToast({ key: 'folderCreateFailed', type: 'error' })
    }
  }

  const options: MenuOption[] = [
    {
      key: 'new-subfolder',
      label: t('newSubfolder'),
      icon: <IconPlusOutline16 />,
      onSelect: () => void createSubfolder(),
    },
    {
      key: 'rename',
      label: t('folderMenuRename'),
      icon: <IconEditOutline16 />,
      onSelect: () => props.onStartRename(folder.id),
    },
    ...(isDefault
      ? sessions.length > 0
        ? [
            {
              key: 'clear',
              label: t('folderMenuClear'),
              icon: <IconTrashOutline16 />,
              danger: true,
              onSelect: () => props.onClearFolder(folder),
            },
          ]
        : []
      : [
          {
            key: 'delete',
            label: t('delete'),
            icon: <IconTrashOutline16 />,
            danger: true,
            onSelect: () => props.onDeleteFolder(folder),
          },
        ]),
  ]

  /** 拖到上下边缘时调整同级顺序，拖到中间时移入文件夹。 */
  const zoneFor = (event: DragEvent<HTMLDivElement>): 'before' | 'into' | 'after' => {
    if (isDefault || !event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) {
      return 'into'
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / rect.height
    return ratio < 0.3 ? 'before' : ratio > 0.7 ? 'after' : 'into'
  }

  const dropFolder = async (folderId: string, zone: 'before' | 'into' | 'after') => {
    const ok =
      zone === 'into'
        ? await moveFolder(folderId, folder.id)
        : await moveFolderAround(folderId, folder.id, zone)
    if (!ok) {
      showToast({ key: 'folderMoveFailed', type: 'error' })
    }
  }

  return (
    <div className={styles.group}>
      <div
        className={clsx(
          styles.folder,
          dragZone === 'into' && styles.dropTarget,
          dragZone === 'before' && styles.dropBefore,
          dragZone === 'after' && styles.dropAfter
        )}
        style={indent}
        draggable={!isDefault}
        onDragStart={(event) => {
          event.dataTransfer.setData(FOLDER_DRAG_TYPE, folder.id)
          event.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(event) => {
          const types = event.dataTransfer.types
          if (!types.includes(SESSION_DRAG_TYPE) && !types.includes(FOLDER_DRAG_TYPE)) {
            return
          }
          event.preventDefault()
          event.stopPropagation()
          event.dataTransfer.dropEffect = 'move'
          setDragZone(zoneFor(event))
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragZone(null)
          }
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          const zone = dragZone ?? 'into'
          setDragZone(null)
          const folderId = event.dataTransfer.getData(FOLDER_DRAG_TYPE)
          if (folderId) {
            if (folderId !== folder.id) {
              void dropFolder(folderId, zone)
            }
            return
          }
          const sessionId = event.dataTransfer.getData(SESSION_DRAG_TYPE)
          if (sessionId) {
            void moveSessionToFolder(sessionId, folder.id).then((ok) => {
              if (!ok) {
                showToast({ key: 'sessionMoveFailed', type: 'error' })
              }
            })
          }
        }}
        onClick={() => void setFolderExpanded(folder.id, !folder.expanded)}
      >
        <span className={styles.chevron}>
          {folder.expanded ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
        </span>
        <span className={styles.folderIcon}>
          <IconFolderOutline16 />
        </span>
        <span className={styles.folderName}>{displayName}</span>
        <span className={styles.action} onClick={(event) => event.stopPropagation()}>
          <Menu options={options}>
            {({ toggle }) => (
              <IconButton icon={<IconEllipsisOutline16 />} aria-label={t('more')} onClick={toggle} />
            )}
          </Menu>
        </span>
      </div>
      {folder.expanded ? (
        <>
          {node.children.map((child) => (
            <FolderNodeView key={child.folder.id} {...props} node={child} depth={depth + 1} />
          ))}
          {visibleSessions.map((session) => (
            <SessionItem
              key={session.id}
              session={session}
              active={session.id === activeId}
              depth={depth + 1}
              folderId={folder.id}
              onDelete={() => props.onDeleteSession(session)}
              onMove={() => props.onMoveSession(session)}
            />
          ))}
          {isDefault && sessions.length > DEFAULT_VISIBLE_SESSIONS ? (
            <button
              type="button"
              className={styles.moreRow}
              style={{ paddingLeft: 8 + (depth + 1) * 16 }}
              onClick={() => void setFolderShowAll(folder.id, !folder.showAll)}
            >
              {folder.showAll
                ? t('showFewerSessions')
                : t('showMoreSessions', { count: sessions.length - DEFAULT_VISIBLE_SESSIONS })}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
