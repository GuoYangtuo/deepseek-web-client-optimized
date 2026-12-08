import clsx from 'clsx'
import { memo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconEditOutline16,
  IconEllipsisOutline16,
  IconFolderOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { isFolderInside, moveFolder, moveSessionToFolder, useFolderStore } from '../../services/chat/folders.js'
import { renameSession, selectSession } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { showToast } from '../base/toastState.js'
import { closeMobileSider } from './mobileSiderState.js'
import { FOLDER_DRAG_TYPE, SESSION_DRAG_TYPE } from './dragTypes.js'
import styles from './SessionItem.module.css'

/** 文件夹树中的一条对话；缩进表示所属文件夹的层级。 */
export const SessionItem = memo(function SessionItem({
  session,
  active,
  depth,
  folderId,
  onDelete,
  onMove,
}: {
  session: SessionSummary
  active: boolean
  depth: number
  /** 当前所属文件夹；拖到本条对话上即放进这个文件夹 */
  folderId: string
  onDelete: () => void
  onMove: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const displayTitle = session.title || t('untitledChat')
  const indent = { paddingLeft: 10 + depth * 16 }

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <input
        className={styles.renameInput}
        style={indent}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
      />
    )
  }

  return (
    <div
      className={clsx(styles.item, active && styles.active, dragOver && styles.dropTarget)}
      style={indent}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(SESSION_DRAG_TYPE, session.id)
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
        setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragOver(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragOver(false)
        const draggedFolder = event.dataTransfer.getData(FOLDER_DRAG_TYPE)
        if (draggedFolder) {
          // 已经在目标文件夹里，或目标是它自己的子文件夹时不做处理。
          const folders = useFolderStore.getState().folders
          if (draggedFolder !== folderId && !isFolderInside(folders, folderId, draggedFolder)) {
            void moveFolder(draggedFolder, folderId).then((ok) => {
              if (!ok) {
                showToast({ key: 'folderMoveFailed', type: 'error' })
              }
            })
          }
          return
        }
        const draggedSession = event.dataTransfer.getData(SESSION_DRAG_TYPE)
        if (draggedSession && draggedSession !== session.id) {
          void moveSessionToFolder(draggedSession, folderId).then((ok) => {
            if (!ok) {
              showToast({ key: 'sessionMoveFailed', type: 'error' })
            }
          })
        }
      }}
      onClick={() => {
        selectSession(session.id)
        closeMobileSider()
      }}
    >
      <div className={styles.title}>{displayTitle}</div>
      <div className={styles.action} onClick={(event) => event.stopPropagation()}>
        <Menu
          options={[
            {
              key: 'rename',
              label: t('sessionItemMenuRenameOption'),
              icon: <IconEditOutline16 />,
              onSelect: () => setEditing(true),
            },
            {
              key: 'move',
              label: t('sessionMenuMoveTo'),
              icon: <IconFolderOutline16 />,
              onSelect: onMove,
            },
            {
              key: 'delete',
              label: t('delete'),
              icon: <IconTrashOutline16 />,
              danger: true,
              onSelect: onDelete,
            },
          ]}
        >
          {({ toggle }) => (
            <IconButton icon={<IconEllipsisOutline16 />} aria-label={t('more')} onClick={toggle} />
          )}
        </Menu>
      </div>
    </div>
  )
})
