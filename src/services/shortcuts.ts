/** 快捷键的存储格式、展示与匹配；mod 在 macOS 上对应 ⌘，其他平台对应 Ctrl。 */

export type Shortcut = {
  mod: boolean
  alt: boolean
  shift: boolean
  /** KeyboardEvent.code，例如 KeyK、Space */
  code: string
}

export const DEFAULT_SEARCH_SHORTCUT: Shortcut = {
  mod: true,
  alt: false,
  shift: false,
  code: 'KeyK',
}

export const DEFAULT_VOICE_SHORTCUT: Shortcut = {
  mod: false,
  alt: true,
  shift: false,
  code: 'KeyM',
}

const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform)

const NAMED_KEYS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
}

const keyLabel = (code: string) => {
  if (code.startsWith('Key')) {
    return code.slice(3)
  }
  if (code.startsWith('Digit')) {
    return code.slice(5)
  }
  if (code.startsWith('Numpad')) {
    return code.slice(6)
  }
  return NAMED_KEYS[code] ?? code
}

/** 展示用文本：macOS 使用符号拼接，其他平台用 + 连接。 */
export const formatShortcut = (shortcut: Shortcut) => {
  const key = keyLabel(shortcut.code)
  if (isMacPlatform()) {
    return `${shortcut.mod ? '⌘' : ''}${shortcut.alt ? '⌥' : ''}${shortcut.shift ? '⇧' : ''}${key}`
  }
  return [
    shortcut.mod ? 'Ctrl' : '',
    shortcut.alt ? 'Alt' : '',
    shortcut.shift ? 'Shift' : '',
    key,
  ]
    .filter(Boolean)
    .join('+')
}

export const sameShortcut = (a: Shortcut, b: Shortcut) =>
  a.mod === b.mod && a.alt === b.alt && a.shift === b.shift && a.code === b.code

export const matchesShortcut = (event: KeyboardEvent, shortcut: Shortcut) => {
  const mac = isMacPlatform()
  const mod = mac ? event.metaKey : event.ctrlKey
  return (
    mod === shortcut.mod &&
    event.altKey === shortcut.alt &&
    event.shiftKey === shortcut.shift &&
    event.code === shortcut.code
  )
}

/** 从按键事件生成快捷键；单独的修饰键、以及没有 Ctrl/⌘ 或 Alt 的组合不接收。 */
export const shortcutFromEvent = (event: KeyboardEvent): Shortcut | null => {
  if (event.isComposing || !event.code || event.code === 'Unidentified') {
    return null
  }
  if (/^(Control|Meta|Alt|Shift)(Left|Right)?$/.test(event.code)) {
    return null
  }
  const mac = isMacPlatform()
  const mod = mac ? event.metaKey : event.ctrlKey
  if (!mod && !event.altKey) {
    return null
  }
  return { mod, alt: event.altKey, shift: event.shiftKey, code: event.code }
}

export const parseShortcut = (value: string | null, fallback: Shortcut): Shortcut => {
  if (!value) {
    return fallback
  }
  try {
    const item = JSON.parse(value) as Partial<Shortcut>
    if (typeof item.code === 'string' && item.code) {
      return {
        mod: item.mod === true,
        alt: item.alt === true,
        shift: item.shift === true,
        code: item.code,
      }
    }
  } catch {
    // 存储内容损坏时回退到默认值
  }
  return fallback
}

export const serializeShortcut = (shortcut: Shortcut) => JSON.stringify(shortcut)
