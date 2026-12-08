import { useEffect } from 'react'
import { useTranslate } from '../i18n/index.js'
import { useSettings } from '../services/settings.js'
import { APP_TITLE } from './appTitle.js'
import { useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  resetChatState,
  retrySaveSessions,
  selectSession,
  useChatStore,
} from '../services/chat/store.js'
import { initFolders, resetFolders } from '../services/chat/folders.js'
import { loadDrafts } from '../services/chat/drafts.js'
import { resetOnlineConnection } from '../services/chat/storage.js'
import { onOnlineAuthChange, restoreOnlineSession, useOnlineAuth } from '../services/online/auth.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel } from '../components/search/searchPanelState.js'
import { SessionView } from '../components/session/SessionView.js'
import { MobileHeader } from '../components/session/MobileHeader.js'
import { Welcome } from '../components/session/Welcome.js'
import { ensureApiKey } from '../components/settings/settingsDialogState.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { Toast } from '../components/base/Toast.js'
import { showToast } from '../components/base/toastState.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { stopReadAloud } from '../services/speech/readAloud.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import { closeMobileSider } from '../components/sider/mobileSiderState.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import { SearchChatsView } from '../components/sider/SearchChatsView.js'
import { closeSearch, openSearch, useSearchDialog } from '../components/sider/searchDialogState.js'
import { useSettingsDialog } from '../components/settings/settingsDialogState.js'
import { matchesShortcut } from '../services/shortcuts.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  // 移动端侧边栏以独立抽屉管理开合状态
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const online = useOnlineAuth((state) => state.activeUserId !== null)
  const saveError = useChatStore((state) => Object.values(state.sessionSaveErrors).some(Boolean))
  const importingHistory = useChatStore((state) => state.importingHistory)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const sessionLoadError = useChatStore((state) =>
    state.activeId === null ? false : state.sessionLoadErrors[state.activeId] === true
  )
  const frameRef = useMobileViewport(isMobile)
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeId = useChatStore((state) => state.activeId)
  const activeTitle = useChatStore((state) =>
    state.activeId === null
      ? ''
      : (state.sessions.find((item) => item.id === state.activeId)?.title ?? '')
  )
  const searchOpen = useSearchDialog((state) => state.open)
  const searchShortcut = useSettings((state) => state.searchShortcut)

  usePreventPageScroll(isMobile)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // 标签页标题跟随当前对话；新对话或标题为空时显示项目名
  useEffect(() => {
    document.title = activeTitle.trim() || APP_TITLE
  }, [activeTitle])

  // 文件数、存储空间达到上限时，附件上只显示「上传失败」，原因用 toast 说明
  useEffect(() => onUploadNotice(showToast), [])
  useEffect(bindChatPersistence, [])

  // 搜索结果面板只属于当前会话
  useEffect(closeSearchPanel, [activeId])
  // 切换会话时停止朗读
  useEffect(stopReadAloud, [activeId])
  // 移动端选中会话、切换布局后收起抽屉
  useEffect(closeMobileSider, [activeId, isMobile])

  // 搜索结果与侧边栏都能切换会话；切换后关闭搜索，回到对话内容
  useEffect(() => {
    closeSearch()
  }, [activeId])

  // 可配置的搜索快捷键；设置弹窗打开时不抢占
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, searchShortcut) || useSettingsDialog.getState().open) {
        return
      }
      event.preventDefault()
      closeMobileSider()
      openSearch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [searchShortcut])

  useEffect(() => {
    // 登录、退出或令牌失效时切换数据源：清空内存后按新的存储模式重新读取
    return onOnlineAuthChange(() => {
      resetOnlineConnection()
      resetChatState()
      resetFolders()
      void initChat()
      void initFolders()
      void loadDrafts()
    })
  }, [])

  useEffect(() => {
    // 先按已保存的登录状态读取数据；令牌校验在后台进行，失效时切回离线模式
    void initChat()
    void initFolders()
    void loadDrafts()
    void restoreOnlineSession()
    // 首次打开先在设置里输入 API Key
    ensureApiKey()
  }, [])

  return (
    <>
      <div ref={frameRef} className={styles.frame}>
        {isMobile ? <MobileSider /> : siderCollapsed ? null : <Sider />}
        <main className={styles.main}>
          {saveError ? (
            <div className={styles.saveError} role="alert">
              <span>{t(online ? 'sessionSaveFailedOnline' : 'sessionSaveFailed')}</span>
              <Button
                variant="outlined"
                size="s"
                disabled={importingHistory}
                onClick={retrySaveSessions}
              >
                {t('retry')}
              </Button>
            </div>
          ) : null}
          <div className={styles.content}>
            {siderCollapsed ? <CollapsedSider /> : null}
            {!ready || (activeId !== null && !session) ? (
              <div className={styles.loadingView}>
                {isMobile ? <MobileHeader /> : null}
                <div className={styles.loadingState} role="status" aria-live="polite">
                  <span>
                    {(!ready ? initError : sessionLoadError)
                      ? t(!ready ? 'sessionListLoadFailed' : 'sessionLoadFailed')
                      : t('sessionLoading')}
                  </span>
                  {(!ready ? initError : sessionLoadError) ? (
                    <Button
                      variant="outlined"
                      size="m"
                      onClick={() => {
                        if (!ready) {
                          void initChat()
                        } else if (activeId !== null) {
                          selectSession(activeId)
                        }
                      }}
                    >
                      {t('retry')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : session ? (
              <SessionView
                session={session}
                streaming={streaming}
                siderCollapsed={siderCollapsed}
              />
            ) : (
              <Welcome />
            )}
          </div>
        </main>
        <SearchPanel />
      </div>
      <SettingsDialog />
      {searchOpen ? <SearchChatsView /> : null}
      <Toast />
    </>
  )
}
