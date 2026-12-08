import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconPanelLeftOutline16,
  IconPlusOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import {
  buildFolderTree,
  createFolder,
  deleteFolder,
  resolveSessionFolderId,
  useFolderStore,
} from '../../services/chat/folders.js'
import { createDefaultFolder, type ChatFolder } from '../../services/chat/folderTypes.js'
import { newChat, removeSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { FolderNodeView } from './FolderNode.js'
import { MoveToFolderDialog } from './MoveToFolderDialog.js'
import { closeSearch, openSearch, useSearchDialog } from './searchDialogState.js'
import styles from './Sider.module.css'

/** 展开的侧边栏：顶部图标按钮、文件夹树；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const folders = useFolderStore((state) => state.folders)
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletingFolder, setDeletingFolder] = useState<ChatFolder | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [folderDeletePending, setFolderDeletePending] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [moving, setMoving] = useState<SessionSummary | null>(null)
  const searchOpen = useSearchDialog((state) => state.open)

  const tree = useMemo(
    () => buildFolderTree(folders.length > 0 ? folders : [createDefaultFolder()]),
    [folders]
  )
  const sessionsByFolder = useMemo(() => {
    const known = folders.length > 0 ? folders : [createDefaultFolder()]
    const map = new Map<string, SessionSummary[]>()
    for (const session of sessions) {
      const id = resolveSessionFolderId(session, known)
      const list = map.get(id)
      if (list) {
        list.push(session)
      } else {
        map.set(id, [session])
      }
    }
    return map
  }, [folders, sessions])

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <IconButton
          size="m"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('collapseSiderbarButton')}
          tooltipPlacement="bottom"
          onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
        />
        <IconButton
          size="m"
          icon={<NewChatIcon />}
          tooltip={t('newChat')}
          tooltipPlacement="bottom"
          onClick={() => {
            closeSearch()
            newChat()
            closeMobileSider()
          }}
        />
        <IconButton
          size="m"
          icon={<IconPlusOutline16 />}
          tooltip={t('newFolder')}
          tooltipPlacement="bottom"
          onClick={() => {
            void createFolder().then((id) => {
              if (id) {
                setRenamingId(id)
              } else {
                showToast({ key: 'folderCreateFailed', type: 'error' })
              }
            })
          }}
        />
        <IconButton
          className={styles.topEnd}
          size="m"
          icon={<IconSearchOutline16 />}
          tooltip={t('searchChats')}
          tooltipPlacement="bottom"
          onClick={() => {
            if (searchOpen) {
              closeSearch()
              return
            }
            closeMobileSider()
            openSearch()
          }}
        />
        <IconButton
          size="m"
          icon={<IconSettingsOutline16 />}
          tooltip={t('settings')}
          tooltipPlacement="bottom"
          onClick={() => openSettings('general')}
        />
      </div>
      <div className={styles.listWrap}>
        <div className={styles.list}>
          {tree.map((node) => (
            <FolderNodeView
              key={node.folder.id}
              node={node}
              depth={0}
              activeId={activeId}
              sessionsByFolder={sessionsByFolder}
              renamingId={renamingId}
              onStartRename={setRenamingId}
              onStopRename={() => setRenamingId(null)}
              onDeleteSession={setDeleting}
              onMoveSession={setMoving}
              onDeleteFolder={setDeletingFolder}
            />
          ))}
        </div>
      </div>
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
      {deletingFolder ? (
        <Modal
          title={t('deleteFolderModalTitle')}
          onClose={() => {
            if (!folderDeletePending) {
              setDeletingFolder(null)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={folderDeletePending}
                onClick={() => setDeletingFolder(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={folderDeletePending}
                onClick={async () => {
                  setFolderDeletePending(true)
                  try {
                    if (await deleteFolder(deletingFolder.id)) {
                      setDeletingFolder(null)
                    } else {
                      showToast({ key: 'folderDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setFolderDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteFolderModalDescription')}
        </Modal>
      ) : null}
      {moving ? <MoveToFolderDialog session={moving} onClose={() => setMoving(null)} /> : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
