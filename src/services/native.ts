import { App as NativeApp } from '@capacitor/app'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { closeTopModal, hasOpenModal } from '../components/base/Modal.js'
import { closeMobileSider, useMobileSider } from '../components/sider/mobileSiderState.js'
import { closeSearch, useSearchDialog } from '../components/sider/searchDialogState.js'

/** 是否运行在 Capacitor 原生容器（Android / iOS App）里 */
export const isNativeApp = () => Capacitor.isNativePlatform()

/** 状态栏与手势条图标的明暗跟随应用主题，避免深色界面下图标看不清 */
export const syncSystemBarsTheme = (dark: boolean) => {
  if (!isNativeApp()) {
    return
  }
  void SystemBars.setStyle({
    style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
  }).catch(() => {
    // 老版本 WebView 不支持时保持系统默认样式
  })
}

/** 下拉菜单等浮层按 Esc 关闭，返回键先交给它们处理 */
const closePopup = () => {
  if (!document.querySelector('[role="menu"], [role="listbox"]')) {
    return false
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  return true
}

/** Android 返回键：逐层关闭浮层，已经在主界面时退到后台而不是直接退出 */
export const setupNativeBackButton = () => {
  if (!isNativeApp()) {
    return
  }
  void NativeApp.addListener('backButton', () => {
    if (closePopup()) {
      return
    }
    if (hasOpenModal()) {
      closeTopModal()
      return
    }
    if (useSearchDialog.getState().open) {
      closeSearch()
      return
    }
    if (useMobileSider.getState().open) {
      closeMobileSider()
      return
    }
    void NativeApp.minimizeApp()
  })
}
