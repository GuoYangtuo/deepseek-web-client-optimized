/** 默认文件夹的固定 ID：新对话都放在这里，且不能删除或移动。 */
export const DEFAULT_FOLDER_ID = 'default'

/** 对话历史文件夹；会话通过 folderId 归属到其中一个文件夹。 */
export type ChatFolder = {
  id: string
  /** 空字符串表示未命名，界面按默认文件夹名或其他占位名显示 */
  name: string
  /** null 表示顶层，与默认文件夹同级 */
  parentId: string | null
  /** 同一父文件夹下的排列顺序，越小越靠前 */
  order: number
  /** 文件夹内容是否展开；随文件夹一起保存 */
  expanded: boolean
  /** 默认文件夹是否显示全部对话；false 时只显示最近变化的若干个 */
  showAll: boolean
}

export const createDefaultFolder = (): ChatFolder => ({
  id: DEFAULT_FOLDER_ID,
  name: '',
  parentId: null,
  order: 0,
  expanded: true,
  showAll: false,
})
