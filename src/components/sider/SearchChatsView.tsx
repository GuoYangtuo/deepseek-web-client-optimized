import clsx from 'clsx'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { reportStorageError, searchSessions } from '../../services/chat/storage.js'
import { selectSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSearchMatch, SessionSummary } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { IconCloseOutline16, IconSearchOutline16 } from '../base/icons.js'
import { closeMobileSider } from './mobileSiderState.js'
import { closeSearch } from './searchDialogState.js'
import styles from './SearchChatsView.module.css'

const SEARCH_DELAY = 200

/** 把摘要中的关键词包成高亮，便于在搜索结果里定位。 */
const highlight = (text: string, query: string): ReactNode[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return [text]
  }
  const lower = text.toLowerCase()
  const parts: ReactNode[] = []
  let start = 0
  let at = lower.indexOf(needle)
  while (at >= 0) {
    if (at > start) {
      parts.push(text.slice(start, at))
    }
    parts.push(
      <mark key={at} className={styles.mark}>
        {text.slice(at, at + needle.length)}
      </mark>
    )
    start = at + needle.length
    at = lower.indexOf(needle, start)
  }
  if (start < text.length) {
    parts.push(text.slice(start))
  }
  return parts
}

/** 当天只显示时间，今年显示月日，更早显示完整日期。 */
const formatTime = (time: number, locale: string) => {
  const date = new Date(time)
  const now = new Date()
  const sameYear = date.getFullYear() === now.getFullYear()
  const sameDay =
    sameYear && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : sameYear
      ? { month: 'short', day: 'numeric' }
      : { year: 'numeric', month: 'short', day: 'numeric' }
  return new Intl.DateTimeFormat(locale, options).format(date)
}

/** 主内容区的历史对话搜索：无边框输入框 + 结果列表，结果带时间和命中上下文。 */
export const SearchChatsView = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<SessionSearchMatch[]>([])
  const [searching, setSearching] = useState(false)
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const searchText = query.trim()

  const results = useMemo(() => {
    if (!searchText) {
      return []
    }
    const byId = new Map(sessions.map((session) => [session.id, session]))
    return matches
      .flatMap((match) => {
        const session = byId.get(match.id)
        return session ? [{ session, snippet: match.snippet }] : []
      })
      .sort((a, b) => b.session.updatedAt - a.session.updatedAt)
  }, [matches, searchText, sessions])

  useEffect(() => {
    if (!searchText) {
      setMatches([])
      setSearching(false)
      return
    }
    setSearching(true)
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchSessions(searchText)
        .then((found) => {
          if (!cancelled) {
            setMatches(found)
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            reportStorageError('search sessions')(error)
            setMatches([])
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearching(false)
          }
        })
    }, SEARCH_DELAY)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchText])

  const updateThumb = useCallback(() => {
    const element = resultsRef.current
    if (!element) {
      setThumb(null)
      return
    }
    const { clientHeight, scrollHeight, scrollTop } = element
    if (scrollHeight <= clientHeight + 1) {
      setThumb(null)
      return
    }
    const height = Math.max(32, (clientHeight * clientHeight) / scrollHeight)
    const top = (scrollTop / (scrollHeight - clientHeight)) * (clientHeight - height)
    setThumb({ top, height })
  }, [])

  // 结果数量、窗口尺寸变化后重新计算自定义滚动条
  useEffect(() => {
    updateThumb()
  }, [results, searching, searchText, updateThumb])

  useEffect(() => {
    const element = resultsRef.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(updateThumb)
    observer.observe(element)
    return () => observer.disconnect()
  }, [updateThumb])

  const startThumbDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = resultsRef.current
    if (!element || !thumb) {
      return
    }
    event.preventDefault()
    const startY = event.clientY
    const startTop = element.scrollTop
    const maxScroll = element.scrollHeight - element.clientHeight
    const trackSpace = element.clientHeight - thumb.height
    if (trackSpace <= 0) {
      return
    }
    const ratio = maxScroll / trackSpace
    const onMove = (moveEvent: PointerEvent) => {
      element.scrollTop = startTop + (moveEvent.clientY - startY) * ratio
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeSearch()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const open = (session: SessionSummary) => {
    selectSession(session.id)
    closeSearch()
    closeMobileSider()
  }

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeSearch()
        }
      }}
    >
      <div className={styles.panel}>
        <div className={styles.searchCard}>
          <span className={styles.searchIcon}>
            <IconSearchOutline16 />
          </span>
          <input
            className={styles.input}
            value={query}
            placeholder={t('searchChatsPlaceholder')}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && results[0]) {
                open(results[0].session)
              }
            }}
          />
          <IconButton
            icon={<IconCloseOutline16 />}
            tooltip={t('close')}
            onClick={closeSearch}
          />
        </div>
        <div className={styles.resultsWrap}>
          <div ref={resultsRef} className={styles.results} onScroll={updateThumb}>
            {!searchText ? null : results.length === 0 ? (
              <div className={styles.hint} role="status">
                {searching ? t('searchingChats') : t('searchNoResults')}
              </div>
            ) : (
              results.map(({ session, snippet }) => (
                <button
                  key={session.id}
                  type="button"
                  className={clsx(styles.resultCard, session.id === activeId && styles.resultCardActive)}
                  onClick={() => open(session)}
                >
                  <span className={styles.head}>
                    <span className={styles.title}>{session.title || t('untitledChat')}</span>
                    <span className={styles.time}>{formatTime(session.updatedAt, locale)}</span>
                  </span>
                  {snippet ? (
                    <span className={styles.snippet}>{highlight(snippet, searchText)}</span>
                  ) : null}
                </button>
              ))
            )}
          </div>
          {thumb ? (
            <div className={styles.scrollbar}>
              <div
                className={styles.scrollThumb}
                style={{ height: thumb.height, transform: `translateY(${thumb.top}px)` }}
                onPointerDown={startThumbDrag}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  )
}
