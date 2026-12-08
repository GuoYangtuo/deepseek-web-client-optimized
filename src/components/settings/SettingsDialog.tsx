import clsx from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconDarkOutline16,
  IconDataOutline16,
  IconFollowsystemOutline16,
  IconGithubFill16,
  IconLightOutline16,
  IconSettingsOutline16,
} from '../base/icons.js'
import { useIsMobile } from '../../app/viewport.js'
import { REPO_URL } from '../../app/links.js'
import type { ChatModel } from '../../services/api/types.js'
import { regionCodes, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setLocale,
  setLocation,
  setModel,
  setSearchShortcut,
  setThemePreference,
  setTtsVoice,
  setVoiceShortcut,
  useSettings,
  type ThemePreference,
} from '../../services/settings.js'
import {
  formatShortcut,
  sameShortcut,
  shortcutFromEvent,
  type Shortcut,
} from '../../services/shortcuts.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { DataModeList } from './DataModeList.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import styles from './Settings.module.css'

/**
 * 设置弹窗：分「通用设置」与「数据管理」（API Key、离线模式与账号列表）。
 * 桌面端为居中弹窗、左侧导航；移动端为底部弹层、导航横排在内容上方
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  return open ? <SettingsContent /> : null
}

const sections: { value: SettingsSection; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
]

const SettingsContent = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  // 打开时按调用方指定的分组选中，之后在弹窗内切换
  const [section, setSection] = useState(() => useSettingsDialog.getState().section)
  // 切换分组不丢失正在输入的 API Key
  const apiKeyEditor = useApiKeyEditor()
  return (
    <>
      <Modal
        title={t('settings')}
        closable
        className={styles.dialog}
        mainClassName={styles.dialogMain}
        onClose={closeSettings}
      >
        <div role="tablist" className={styles.navigation}>
          {sections.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={section === item.value}
              className={clsx(styles.navItem, section === item.value && styles.navItemActive)}
              onClick={() => setSection(item.value)}
            >
              {item.icon}
              {t(item.label)}
            </button>
          ))}
        </div>
        <div role="tabpanel" className={styles.content}>
          {section === 'general' ? (
            <>
              <ThemeSetting />
              <LocaleSetting />
              <ModelSetting />
              <ShortcutSettings />
              <TtsVoiceSetting />
              <LocationSetting />
              <GithubSetting />
            </>
          ) : (
            <>
              <ApiKeyField editor={apiKeyEditor} />
              <DataModeList />
              {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
            </>
          )}
        </div>
      </Modal>
    </>
  )
}

const LocationSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const location = useSettings((state) => state.location)
  const province =
    location?.region === 'CN'
      ? provinces.find((item) => item.code === location.province)
      : undefined

  return (
    <SettingCell
      label={t('settingsLocation')}
      status={null}
      className={styles.locationCell}
      action={
        <div className={styles.locationSelectors}>
          {isChineseBrowser() ? (
            <>
              <Select
                ariaLabel={t('settingsLocationProvince')}
                className={styles.provinceSelect}
                value={province?.code ?? ''}
                placeholder={t('settingsLocationProvince')}
                options={provinces.map((item) => ({ value: item.code, label: item.name }))}
                onChange={(value) => {
                  if (value !== province?.code) {
                    setLocation({ region: 'CN', province: value })
                  }
                }}
              />
              <Select
                ariaLabel={t('settingsLocationCity')}
                className={styles.citySelect}
                value={province ? (location?.city ?? '') : ''}
                disabled={!province?.cities.length}
                placeholder={t('settingsLocationCity')}
                options={
                  province?.cities.map((item) => ({ value: item.code, label: item.name })) ?? []
                }
                onChange={(value) => {
                  if (province) {
                    setLocation({ region: 'CN', province: province.code, city: value })
                  }
                }}
              />
            </>
          ) : (
            <Select
              ariaLabel={t('settingsLocationRegion')}
              className={styles.regionSelect}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes
                .map((code) => ({ value: code, label: getRegionName(code, locale) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => setLocation({ region: value })}
            />
          )}
        </div>
      }
    />
  )
}

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

/** 仓库地址直接展示在通用设置里，方便查看与分享 */
const GithubSetting = () => {
  const t = useTranslate()
  return (
    <SettingCell
      label={t('githubRepo')}
      description={REPO_URL}
      status={null}
      action={
        <a className={styles.repoLink} href={REPO_URL} target="_blank" rel="noreferrer noopener">
          <IconGithubFill16 />
          {t('githubRepoOpen')}
        </a>
      }
    />
  )
}

const modelOptions: { value: ChatModel; label: TranslationKey }[] = [
  { value: 'deepseek-flash', label: 'settingsModelFlash' },
  { value: 'deepseek-v4-pro', label: 'settingsModelV4Pro' },
]

/** 模型：新对话与重新生成用它，「继续生成」沿用原回答记录下的模型。 */
const ModelSetting = () => {
  const t = useTranslate()
  const model = useSettings((state) => state.model)
  const label = t('settingsModel')
  return (
    <SettingCell
      label={label}
      description={t('settingsModelDescription')}
      status={null}
      action={
        <Select
          ariaLabel={label}
          value={model}
          options={modelOptions.map((option) => ({ value: option.value, label: t(option.label) }))}
          onChange={setModel}
        />
      }
    />
  )
}

const ShortcutSettings = () => {
  const t = useTranslate()
  const searchShortcut = useSettings((state) => state.searchShortcut)
  const voiceShortcut = useSettings((state) => state.voiceShortcut)
  return (
    <>
      <ShortcutSetting
        label={t('settingsSearchShortcut')}
        description={t('settingsShortcutDescription')}
        value={searchShortcut}
        other={voiceShortcut}
        onChange={setSearchShortcut}
      />
      <ShortcutSetting
        label={t('settingsVoiceShortcut')}
        description={t('settingsShortcutDescription')}
        value={voiceShortcut}
        other={searchShortcut}
        onChange={setVoiceShortcut}
      />
    </>
  )
}

/** 点击后监听下一次按键组合，Esc 取消；组合需包含 Ctrl/⌘ 或 Alt，且不能与另一个快捷键重复。 */
const ShortcutSetting = ({
  label,
  description,
  value,
  other,
  onChange,
}: {
  label: string
  description: string
  value: Shortcut
  other: Shortcut
  onChange: (shortcut: Shortcut) => void
}) => {
  const t = useTranslate()
  const [listening, setListening] = useState(false)
  const buttonRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!listening) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setListening(false)
        return
      }
      const shortcut = shortcutFromEvent(event)
      if (!shortcut) {
        return
      }
      if (sameShortcut(shortcut, other)) {
        showToast({ key: 'shortcutConflict', type: 'error' })
        return
      }
      onChange(shortcut)
      setListening(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!buttonRef.current?.contains(event.target as Node)) {
        setListening(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [listening, other, onChange])

  return (
    <SettingCell
      label={label}
      description={description}
      status={null}
      action={
        <span ref={buttonRef}>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            aria-pressed={listening}
            onClick={() => setListening(true)}
          >
            {listening ? t('shortcutRecording') : formatShortcut(value)}
          </Button>
        </span>
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

