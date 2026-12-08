import type { ChatFolder } from '../chat/folderTypes.js'
import type { Session, SessionSearchMatch, SessionSummary } from '../chat/types.js'

/** 在线模式默认连接的本机服务地址，可在设置里修改。 */
export const DEFAULT_SERVER_URL = 'http://localhost:8787'

export class OnlineError extends Error {
  readonly status?: number
  readonly code?: string
  /** 连不上服务器或服务端暂时不可用时可以退回本地缓存。 */
  readonly offline: boolean

  constructor(message: string, options: { status?: number; code?: string; offline?: boolean } = {}) {
    super(message)
    this.name = 'OnlineError'
    this.status = options.status
    this.code = options.code
    this.offline = options.offline ?? false
  }
}

export const isOfflineError = (error: unknown): boolean =>
  error instanceof OnlineError && error.offline

export type ApiContext = { serverUrl: string; token: string | null }

export type OnlineUser = { id: string; username: string }

let unauthorizedHandler: (() => void) | null = null

/** 由 auth 注册：已登录请求返回 401 时统一处理（退出在线模式）。 */
export const setUnauthorizedHandler = (handler: (() => void) | null) => {
  unauthorizedHandler = handler
}

type RequestOptions = {
  method?: string
  body?: unknown
  raw?: Blob
  timeoutMs?: number
}

const JSON_TIMEOUT = 15_000
const FILE_TIMEOUT = 120_000

const buildUrl = (serverUrl: string, path: string) => `${serverUrl.replace(/\/+$/, '')}${path}`

const request = async (
  context: ApiContext,
  path: string,
  options: RequestOptions = {}
): Promise<Response> => {
  if (!context.serverUrl) {
    throw new OnlineError('请先填写服务器地址', { offline: true })
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs ?? JSON_TIMEOUT)
  const headers: Record<string, string> = {}
  if (context.token) {
    headers.Authorization = `Bearer ${context.token}`
  }
  let body: BodyInit | undefined
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  } else if (options.raw) {
    headers['Content-Type'] = options.raw.type || 'application/octet-stream'
    body = options.raw
  }
  try {
    const response = await fetch(buildUrl(context.serverUrl, path), {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: controller.signal,
    })
    if (response.status === 401 && context.token) {
      unauthorizedHandler?.()
    }
    return response
  } catch {
    throw new OnlineError(
      controller.signal.aborted ? '连接服务器超时' : '无法连接服务器，请检查服务器地址和网络',
      { offline: true }
    )
  } finally {
    window.clearTimeout(timer)
  }
}

const errorOf = async (response: Response): Promise<OnlineError> => {
  let message = `请求失败（HTTP ${response.status}）`
  let code: string | undefined
  try {
    const payload = (await response.json()) as { error?: { code?: string; message?: string } }
    if (payload?.error?.message) {
      message = payload.error.message
    }
    code = payload?.error?.code
  } catch {
    // 响应不是 JSON，沿用状态码文案
  }
  return new OnlineError(message, {
    status: response.status,
    code,
    offline: response.status >= 500 || response.status === 408,
  })
}

const readJson = async <T>(response: Response): Promise<T> => {
  try {
    return (await response.json()) as T
  } catch {
    throw new OnlineError('服务器返回的数据无法解析', { status: response.status })
  }
}

const call = async <T>(
  context: ApiContext,
  path: string,
  options: RequestOptions = {}
): Promise<T> => {
  const response = await request(context, path, options)
  if (!response.ok) {
    throw await errorOf(response)
  }
  return readJson<T>(response)
}

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`
const folderPath = (id: string) => `/api/folders/${encodeURIComponent(id)}`
const filePath = (id: string) => `/api/files/${encodeURIComponent(id)}`
const importPath = (id: string, suffix = '') =>
  `/api/imports/${encodeURIComponent(id)}${suffix ? `/${suffix}` : ''}`

type AuthResult = { token: string; user: OnlineUser }

export const api = {
  register: (context: ApiContext, username: string, password: string) =>
    call<AuthResult>(context, '/api/auth/register', {
      method: 'POST',
      body: { username, password },
    }),

  login: (context: ApiContext, username: string, password: string) =>
    call<AuthResult>(context, '/api/auth/login', {
      method: 'POST',
      body: { username, password },
    }),

  logout: (context: ApiContext) =>
    call<{ ok: boolean }>(context, '/api/auth/logout', { method: 'POST' }),

  me: (context: ApiContext) => call<{ user: OnlineUser }>(context, '/api/auth/me'),

  deleteAccount: (context: ApiContext) =>
    call<{ ok: boolean }>(context, '/api/auth/account', { method: 'DELETE' }),

  listSessions: (context: ApiContext) =>
    call<{ sessions: SessionSummary[] }>(context, '/api/sessions').then((result) => result.sessions),

  getSession: async (context: ApiContext, id: string): Promise<Session | null> => {
    const response = await request(context, sessionPath(id))
    if (response.status === 404) {
      return null
    }
    if (!response.ok) {
      throw await errorOf(response)
    }
    return (await readJson<{ session: Session }>(response)).session
  },

  putSession: (context: ApiContext, session: Session) =>
    call<{ summary: SessionSummary }>(context, sessionPath(session.id), {
      method: 'PUT',
      body: session,
    }).then((result) => result.summary),

  patchSession: (context: ApiContext, id: string, patch: { title?: string; folderId?: string }) =>
    call<{ summary: SessionSummary }>(context, sessionPath(id), {
      method: 'PATCH',
      body: patch,
    }).then((result) => result.summary),

  deleteSession: (context: ApiContext, id: string) =>
    call<{ ok: boolean }>(context, sessionPath(id), { method: 'DELETE' }),

  moveSessions: (context: ApiContext, ids: readonly string[], folderId: string) =>
    call<{ updated: number }>(context, '/api/sessions/move', {
      method: 'POST',
      body: { ids, folderId },
    }),

  listFolders: (context: ApiContext) =>
    call<{ folders: ChatFolder[] }>(context, '/api/folders').then((result) => result.folders),

  putFolders: (context: ApiContext, folders: readonly ChatFolder[]) =>
    call<{ folders: ChatFolder[] }>(context, '/api/folders', {
      method: 'PUT',
      body: { folders },
    }).then((result) => result.folders),

  deleteFolder: (context: ApiContext, id: string) =>
    call<{ ok: boolean }>(context, folderPath(id), { method: 'DELETE' }),

  uploadFile: async (context: ApiContext, id: string, blob: Blob): Promise<void> => {
    const response = await request(context, filePath(id), {
      method: 'PUT',
      raw: blob,
      timeoutMs: FILE_TIMEOUT,
    })
    if (!response.ok) {
      throw await errorOf(response)
    }
  },

  downloadFile: async (context: ApiContext, id: string): Promise<Blob | null> => {
    const response = await request(context, filePath(id), { timeoutMs: FILE_TIMEOUT })
    if (response.status === 404) {
      return null
    }
    if (!response.ok) {
      throw await errorOf(response)
    }
    return response.blob()
  },

  search: (context: ApiContext, query: string) =>
    call<{ matches: SessionSearchMatch[] }>(
      context,
      `/api/search?q=${encodeURIComponent(query)}`
    ).then((result) => result.matches),

  clearHistory: (context: ApiContext) =>
    call<{ ok: boolean }>(context, '/api/history', { method: 'DELETE' }),

  beginImport: (context: ApiContext) =>
    call<{ importId: string }>(context, '/api/imports', { method: 'POST' }).then(
      (result) => result.importId
    ),

  putImportSessions: (context: ApiContext, importId: string, sessions: readonly Session[]) =>
    call<{ ok: boolean }>(context, importPath(importId, 'sessions'), {
      method: 'PUT',
      body: { sessions },
    }),

  putImportFolders: (context: ApiContext, importId: string, folders: readonly ChatFolder[]) =>
    call<{ ok: boolean }>(context, importPath(importId, 'folders'), {
      method: 'PUT',
      body: { folders },
    }),

  putImportFile: async (
    context: ApiContext,
    importId: string,
    id: string,
    blob: Blob
  ): Promise<void> => {
    const response = await request(context, importPath(importId, `files/${encodeURIComponent(id)}`), {
      method: 'PUT',
      raw: blob,
      timeoutMs: FILE_TIMEOUT,
    })
    if (!response.ok) {
      throw await errorOf(response)
    }
  },

  updateImportSessionFolders: (
    context: ApiContext,
    importId: string,
    mapping: Record<string, string>
  ) =>
    call<{ ok: boolean }>(context, importPath(importId, 'session-folders'), {
      method: 'PUT',
      body: { mapping },
    }),

  updateImportFileTypes: (
    context: ApiContext,
    importId: string,
    types: Record<string, string>,
    sessionIds: string[]
  ) =>
    call<{ ok: boolean }>(context, importPath(importId, 'file-types'), {
      method: 'PUT',
      body: { types, sessionIds },
    }),

  commitImport: (context: ApiContext, importId: string) =>
    call<{ summaries: SessionSummary[]; folders: ChatFolder[] }>(
      context,
      importPath(importId, 'commit'),
      { method: 'POST' }
    ),

  cancelImport: (context: ApiContext, importId: string) =>
    call<{ ok: boolean }>(context, importPath(importId), { method: 'DELETE' }),
}
