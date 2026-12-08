import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { IconCheckOutline16, IconFolderOutline16 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { DEFAULT_FOLDER_ID, type ChatFolder } from '../../services/chat/folderTypes.js'
import {
  buildFolderTree,
  flattenFolderTree,
  moveSessionToFolder,
  resolveSessionFolderId,
  useFolderStore,
} from '../../services/chat/folders.js'
import type { SessionSummary } from '../../services/chat/types.js'
import styles from './MoveToFolderDialog.module.css'

/** 选择目标文件夹；对话只能放进某个文件夹。 */
export const MoveToFolderDialog = ({
  session,
  onClose,
}: {
  session: SessionSummary
  onClose: () => void
}) => {
  const t = useTranslate()
  const folders = useFolderStore((state) => state.folders)
  const current = resolveSessionFolderId(session, folders)
  const [selected, setSelected] = useState(current)
  const [pending, setPending] = useState(false)
  const rows = useMemo(() => flattenFolderTree(buildFolderTree(folders)), [folders])

  const nameOf = (folder: ChatFolder) =>
    folder.name.trim() ||
    (folder.id === DEFAULT_FOLDER_ID ? t('defaultFolderName') : t('untitledFolder'))

  const confirm = async () => {
    setPending(true)
    try {
      if (await moveSessionToFolder(session.id, selected)) {
        onClose()
      } else {
        showToast({ key: 'sessionMoveFailed', type: 'error' })
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <Modal
      title={t('moveToFolderTitle')}
      closable
      onClose={() => {
        if (!pending) {
          onClose()
        }
      }}
      footer={
        <>
          <Button variant="outlined" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={pending || selected === current} onClick={() => void confirm()}>
            {t('move')}
          </Button>
        </>
      }
    >
      <div className={styles.picker}>
        {rows.map(({ folder, depth }) => (
          <button
            key={folder.id}
            type="button"
            className={clsx(styles.row, selected === folder.id && styles.selected)}
            style={{ paddingLeft: 10 + depth * 16 }}
            onClick={() => setSelected(folder.id)}
          >
            <span className={styles.icon}>
              <IconFolderOutline16 />
            </span>
            <span className={styles.name}>{nameOf(folder)}</span>
            {selected === folder.id ? (
              <span className={styles.check}>
                <IconCheckOutline16 />
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </Modal>
  )
}
