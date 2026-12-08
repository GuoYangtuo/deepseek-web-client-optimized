import clsx from 'clsx'
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconFolderAddOutline16,
  IconGithubFill16,
  IconPanelLeftOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  NewChatIcon,
} from '../base/icons.js'
import {
  SIDER_MAX_WIDTH,
  SIDER_MIN_WIDTH,
  setSiderCollapsed,
  setSiderWidth,
  useSettings,
} from '../../services/settings.js'
import { formatShortcut } from '../../services/shortcuts.js'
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
import { REPO_URL } from '../../app/links.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Tooltip } from '../base/Tooltip.js'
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
  const [clearingFolder, setClearingFolder] = useState<{
    folder: ChatFolder
    count: number
  } | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [folderDeletePending, setFolderDeletePending] = useState(false)
  const [clearPending, setClearPending] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [moving, setMoving] = useState<SessionSummary | null>(null)
  const searchOpen = useSearchDialog((state) => state.open)
  const searchShortcut = useSettings((state) => state.searchShortcut)
  const savedWidth = useSettings((state) => state.siderWidth)
  const [width, setWidth] = useState(savedWidth)
  const [resizing, setResizing] = useState(false)
  const widthRef = useRef(width)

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

  /** 拖动右侧边缘调整宽度，松开后保存；移动端抽屉固定宽度不参与拖动。 */
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mobile) {
      return
    }
    event.preventDefault()
    setResizing(true)
    const startX = event.clientX
    const startWidth = widthRef.current
    const maxWidth = Math.max(
      SIDER_MIN_WIDTH,
      Math.min(SIDER_MAX_WIDTH, window.innerWidth - 320)
    )
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        Math.max(startWidth + moveEvent.clientX - startX, SIDER_MIN_WIDTH),
        maxWidth
      )
      widthRef.current = next
      setWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizing(false)
      setSiderWidth(widthRef.current)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div
      className={clsx(styles.sider, mobile && styles.mobile)}
      style={mobile ? undefined : { width }}
    >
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
          icon={<IconSettingsOutline16 />}
          tooltip={t('settings')}
          tooltipPlacement="bottom"
          onClick={() => openSettings('general')}
        />
        <IconButton
          size="m"
          icon={<IconFolderAddOutline16 />}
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
          tooltip={`${t('searchChats')} (${formatShortcut(searchShortcut)})`}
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
          icon={<NewChatIcon />}
          tooltip={t('newChat')}
          tooltipPlacement="bottom"
          onClick={() => {
            closeSearch()
            newChat()
            closeMobileSider()
          }}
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
              onClearFolder={(folder) =>
                setClearingFolder({
                  folder,
                  count: (sessionsByFolder.get(folder.id) ?? []).length,
                })
              }
            />
          ))}
        </div>
      </div>
      <div className={styles.footer}>
        <Tooltip content={t('githubRepo')} placement="top">
          <a
            className={styles.footerLink}
            href={REPO_URL}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={t('githubRepo')}
          >
            <IconGithubFill16 />
          </a>
        </Tooltip>
      </div>
      {mobile ? null : (
        <div
          className={clsx(styles.resizer, resizing && styles.resizing)}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('resizeSiderbar')}
          onPointerDown={startResize}
        />
      )}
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
      {clearingFolder ? (
        <Modal
          title={t('clearFolderModalTitle')}
          onClose={() => {
            if (!clearPending) {
              setClearingFolder(null)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={clearPending}
                onClick={() => setClearingFolder(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={clearPending}
                onClick={async () => {
                  const ids = (sessionsByFolder.get(clearingFolder.folder.id) ?? []).map(
                    (session) => session.id
                  )
                  setClearPending(true)
                  try {
                    const results = await Promise.all(ids.map((id) => removeSession(id)))
                    if (results.every(Boolean)) {
                      showToast(
                        ids.length === 1
                          ? { key: 'folderClearedOne' }
                          : { key: 'folderCleared', params: { count: ids.length } }
                      )
                      setClearingFolder(null)
                    } else {
                      showToast({ key: 'clearFolderFailed', type: 'error' })
                    }
                  } finally {
                    setClearPending(false)
                  }
                }}
              >
                {t('clear')}
              </Button>
            </>
          }
        >
          {t(
            clearingFolder.count === 1 ? 'clearFolderDescriptionOne' : 'clearFolderDescription',
            { count: clearingFolder.count }
          )}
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
