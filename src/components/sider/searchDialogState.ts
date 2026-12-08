import { create } from 'zustand'

/** 历史对话搜索弹窗；侧边栏展开或收起时都可以打开。 */
export const useSearchDialog = create(() => ({ open: false }))

export const openSearch = () => useSearchDialog.setState({ open: true })

export const closeSearch = () => useSearchDialog.setState({ open: false })
