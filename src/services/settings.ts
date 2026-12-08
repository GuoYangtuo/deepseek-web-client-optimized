import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import { CHAT_MODELS, type ChatModel } from './api/types.js'
import { normalizeLocation, type UserLocation } from './location.js'
import {
  DEFAULT_SEARCH_SHORTCUT,
  DEFAULT_VOICE_SHORTCUT,
  parseShortcut,
  serializeShortcut,
  type Shortcut,
} from './shortcuts.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、模型、深度思考与智能搜索开关、侧边栏收起状态、快捷键 */
type Settings = {
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  model: ChatModel
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
  /** 展开状态侧边栏宽度（px），拖动右边框调整 */
  siderWidth: number
  searchShortcut: Shortcut
  voiceShortcut: Shortcut
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  model: 'chat-demo:model',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
  siderWidth: 'chat-demo:sider-width',
  searchShortcut: 'chat-demo:search-shortcut',
  voiceShortcut: 'chat-demo:voice-shortcut',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const isChatModel = (value: string | null): value is ChatModel =>
  CHAT_MODELS.includes(value as ChatModel)

/** 未保存过时使用 deepseek-flash */
const initialModel = (): ChatModel => {
  const saved = read(KEYS.model)
  return isChatModel(saved) ? saved : 'deepseek-flash'
}

export const SIDER_MIN_WIDTH = 200
export const SIDER_MAX_WIDTH = 560
const DEFAULT_SIDER_WIDTH = 261

const initialSiderWidth = () => {
  const value = Number(read(KEYS.siderWidth))
  return Number.isFinite(value) && value >= SIDER_MIN_WIDTH && value <= SIDER_MAX_WIDTH
    ? value
    : DEFAULT_SIDER_WIDTH
}

export const useSettings = create<Settings>(() => ({
  apiKey: read(KEYS.apiKey),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  model: initialModel(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  siderWidth: initialSiderWidth(),
  searchShortcut: parseShortcut(read(KEYS.searchShortcut), DEFAULT_SEARCH_SHORTCUT),
  voiceShortcut: parseShortcut(read(KEYS.voiceShortcut), DEFAULT_VOICE_SHORTCUT),
}))

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setModel = (model: ChatModel) => {
  write(KEYS.model, model)
  useSettings.setState({ model })
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setSiderWidth = (siderWidth: number) => {
  write(KEYS.siderWidth, String(siderWidth))
  useSettings.setState({ siderWidth })
}

export const setSearchShortcut = (searchShortcut: Shortcut) => {
  write(KEYS.searchShortcut, serializeShortcut(searchShortcut))
  useSettings.setState({ searchShortcut })
}

export const setVoiceShortcut = (voiceShortcut: Shortcut) => {
  write(KEYS.voiceShortcut, serializeShortcut(voiceShortcut))
  useSettings.setState({ voiceShortcut })
}
