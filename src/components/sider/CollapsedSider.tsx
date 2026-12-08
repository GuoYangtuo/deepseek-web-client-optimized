import { IconPanelLeftOutline16, IconSearchOutline16, NewChatIcon } from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { setSiderCollapsed, useSettings } from '../../services/settings.js'
import { formatShortcut } from '../../services/shortcuts.js'
import { newChat } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { closeSearch, openSearch, useSearchDialog } from './searchDialogState.js'
import styles from './Sider.module.css'

/** 收起后左上角的按钮组 */
export const CollapsedSider = () => {
  const t = useTranslate()
  const searchOpen = useSearchDialog((state) => state.open)
  const searchShortcut = useSettings((state) => state.searchShortcut)
  return (
    <div className={styles.collapsed}>
      <div className={styles.collapsedGroup}>
        <IconButton
          size="m"
          tone="primary"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('expandSiderbarButton')}
          onClick={() => setSiderCollapsed(false)}
        />
        <IconButton
          size="m"
          tone="primary"
          icon={<IconSearchOutline16 />}
          tooltip={`${t('searchChats')} (${formatShortcut(searchShortcut)})`}
          onClick={() => (searchOpen ? closeSearch() : openSearch())}
        />
        <IconButton
          size="m"
          tone="primary"
          icon={<NewChatIcon />}
          tooltip={t('newChat')}
          onClick={() => {
            closeSearch()
            newChat()
          }}
        />
      </div>
    </div>
  )
}
