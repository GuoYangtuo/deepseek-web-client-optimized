import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { createToken, hashPassword, verifyPassword } from './auth.js'
import { config, filesDir } from './config.js'
import * as store from './db.js'
import { searchSessions } from './search.js'

const ID_PATTERN = /^[A-Za-z0-9_.-]{1,120}$/
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/

class HttpError extends Error {
  constructor(status, message, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}

const setCors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', config.corsOrigin)
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
}

const sendJson = (res, status, payload) => {
  if (res.headersSent) {
    return
  }
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

const readBody = (req, limit) =>
  new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) {
        return
      }
      size += chunk.length
      if (size > limit) {
        settled = true
        req.resume()
        reject(new HttpError(413, '请求体过大', 'payload_too_large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!settled) {
        settled = true
        resolve(Buffer.concat(chunks))
      }
    })
    req.on('error', (error) => {
      if (!settled) {
        settled = true
        reject(error)
      }
    })
  })

const readJson = async (req) => {
  const body = await readBody(req, config.maxJsonBytes)
  if (body.length === 0) {
    return {}
  }
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, '请求体不是有效的 JSON', 'invalid_json')
  }
}

const bearerToken = (req) => {
  const header = req.headers.authorization
  if (typeof header !== 'string') {
    return null
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  return match ? match[1] : null
}

const requireUser = (req) => {
  const token = bearerToken(req)
  if (!token) {
    throw new HttpError(401, '请先登录', 'unauthorized')
  }
  const user = store.findTokenUser(token, Date.now())
  if (!user) {
    throw new HttpError(401, '登录已过期，请重新登录', 'unauthorized')
  }
  return { ...user, token }
}

const decodeId = (raw) => {
  let id
  try {
    id = decodeURIComponent(raw)
  } catch {
    throw new HttpError(400, '标识无效', 'invalid_id')
  }
  // 附件 ID 会拼进文件路径，拒绝 . 与 .. 之类的特殊名称。
  if (!ID_PATTERN.test(id) || id === '.' || id === '..') {
    throw new HttpError(400, '标识无效', 'invalid_id')
  }
  return id
}

const requireSessionId = (raw) => {
  const id = decodeId(raw)
  if (id === 'move') {
    throw new HttpError(400, '会话 ID 无效', 'invalid_id')
  }
  return id
}

const parseCredentials = (body) => {
  const username = typeof body?.username === 'string' ? body.username.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!USERNAME_PATTERN.test(username)) {
    throw new HttpError(400, '用户名需为 3-32 位字母、数字或 _ . -', 'invalid_username')
  }
  if (password.length < 6 || password.length > 128) {
    throw new HttpError(400, '密码长度需为 6-128 位', 'invalid_password')
  }
  return { username, password }
}

const issueToken = (userId) => {
  store.deleteExpiredTokens(Date.now())
  const token = createToken()
  store.createToken(token, userId, Date.now() + config.tokenTtlMs)
  return token
}

/** 只保留前端会话模型需要的字段，其余原样保存。 */
const parseSession = (raw, id) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, '会话数据格式错误', 'invalid_session')
  }
  if (raw.id !== id) {
    throw new HttpError(400, '会话 ID 不匹配', 'invalid_session')
  }
  if (!Array.isArray(raw.messages)) {
    throw new HttpError(400, '会话消息格式错误', 'invalid_session')
  }
  const now = Date.now()
  return {
    ...raw,
    id,
    title: typeof raw.title === 'string' ? raw.title : '',
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
    folderId:
      typeof raw.folderId === 'string' && raw.folderId
        ? raw.folderId
        : store.DEFAULT_FOLDER_ID,
  }
}

const parseFolder = (raw) => {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    throw new HttpError(400, '文件夹数据格式错误', 'invalid_folder')
  }
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    parentId: typeof raw.parentId === 'string' && raw.parentId ? raw.parentId : null,
    order: Number.isFinite(raw.order) ? raw.order : 0,
    expanded: raw.expanded !== false,
    showAll: raw.showAll === true,
  }
}

const parseImportedSession = (raw) => {
  if (typeof raw?.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    throw new HttpError(400, '导入会话 ID 无效', 'invalid_import')
  }
  return parseSession(raw, raw.id)
}

const handleApi = async (req, res, url) => {
  const method = req.method || 'GET'
  const { pathname } = url

  if (pathname === '/api/auth/register' && method === 'POST') {
    const { username, password } = parseCredentials(await readJson(req))
    if (store.findUserByUsername(username)) {
      throw new HttpError(409, '该用户名已被注册', 'username_taken')
    }
    const user = store.createUser(randomUUID(), username, hashPassword(password))
    sendJson(res, 201, { token: issueToken(user.id), user })
    return
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const { username, password } = parseCredentials(await readJson(req))
    const user = store.findUserByUsername(username)
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new HttpError(401, '用户名或密码错误', 'invalid_credentials')
    }
    sendJson(res, 200, {
      token: issueToken(user.id),
      user: { id: user.id, username: user.username },
    })
    return
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const user = requireUser(req)
    store.deleteToken(user.token)
    sendJson(res, 200, { ok: true })
    return
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = requireUser(req)
    sendJson(res, 200, { user: { id: user.id, username: user.username } })
    return
  }

  if (pathname === '/api/auth/account' && method === 'DELETE') {
    const user = requireUser(req)
    store.deleteAccount(user.id)
    sendJson(res, 200, { ok: true })
    return
  }

  if (pathname === '/api/imports' && method === 'POST') {
    const user = requireUser(req)
    // 清理该账号此前中断的导入暂存
    for (const row of store.listImports(user.id)) {
      store.deleteImport(row.import_id)
      await fsp.rm(store.importDir(row.import_id), { recursive: true, force: true })
    }
    const importId = randomUUID()
    store.createImport(importId, user.id)
    sendJson(res, 201, { importId })
    return
  }

  if (pathname === '/api/sessions' && method === 'GET') {
    const user = requireUser(req)
    sendJson(res, 200, { sessions: store.listSessionSummaries(user.id) })
    return
  }

  if (pathname === '/api/sessions/move' && method === 'POST') {
    const user = requireUser(req)
    const body = await readJson(req)
    const ids = Array.isArray(body?.ids) ? body.ids : null
    const folderId = typeof body?.folderId === 'string' && body.folderId ? body.folderId : null
    if (!ids || !folderId || ids.length > 1000 || ids.some((id) => typeof id !== 'string')) {
      throw new HttpError(400, '移动参数无效', 'invalid_move')
    }
    let updated = 0
    for (const rawId of ids) {
      if (!ID_PATTERN.test(rawId)) {
        continue
      }
      if (store.patchSession(user.id, rawId, { folderId })) {
        updated++
      }
    }
    sendJson(res, 200, { updated })
    return
  }

  const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname)
  if (sessionMatch) {
    const user = requireUser(req)
    const id = requireSessionId(sessionMatch[1])
    if (method === 'GET') {
      const session = store.getSession(user.id, id)
      if (!session) {
        throw new HttpError(404, '会话不存在', 'session_not_found')
      }
      sendJson(res, 200, { session })
      return
    }
    if (method === 'PUT') {
      const session = parseSession(await readJson(req), id)
      sendJson(res, 200, { summary: store.saveSession(user.id, session) })
      return
    }
    if (method === 'PATCH') {
      const body = await readJson(req)
      const patch = {}
      if (body?.title !== undefined) {
        if (typeof body.title !== 'string') {
          throw new HttpError(400, '标题格式错误', 'invalid_patch')
        }
        patch.title = body.title
      }
      if (body?.folderId !== undefined) {
        if (typeof body.folderId !== 'string' || !body.folderId) {
          throw new HttpError(400, '文件夹格式错误', 'invalid_patch')
        }
        patch.folderId = body.folderId
      }
      if (Object.keys(patch).length === 0) {
        throw new HttpError(400, '没有需要更新的字段', 'invalid_patch')
      }
      const summary = store.patchSession(user.id, id, patch)
      if (!summary) {
        throw new HttpError(404, '会话不存在', 'session_not_found')
      }
      sendJson(res, 200, { summary })
      return
    }
    if (method === 'DELETE') {
      store.deleteSession(user.id, id)
      sendJson(res, 200, { ok: true })
      return
    }
    throw new HttpError(405, '不支持的请求方法', 'method_not_allowed')
  }

  if (pathname === '/api/folders' && method === 'GET') {
    const user = requireUser(req)
    sendJson(res, 200, { folders: store.listFolders(user.id) })
    return
  }

  if (pathname === '/api/folders' && method === 'PUT') {
    const user = requireUser(req)
    const body = await readJson(req)
    const folders = Array.isArray(body?.folders) ? body.folders : null
    if (!folders || folders.length > 1000) {
      throw new HttpError(400, '文件夹数据格式错误', 'invalid_folders')
    }
    for (const folder of folders) {
      store.saveFolder(user.id, parseFolder(folder))
    }
    sendJson(res, 200, { folders: store.listFolders(user.id) })
    return
  }

  const folderMatch = /^\/api\/folders\/([^/]+)$/.exec(pathname)
  if (folderMatch && method === 'DELETE') {
    const user = requireUser(req)
    const id = decodeId(folderMatch[1])
    if (id === store.DEFAULT_FOLDER_ID) {
      throw new HttpError(400, '默认文件夹不能删除', 'invalid_folder')
    }
    store.deleteFolder(user.id, id)
    sendJson(res, 200, { ok: true })
    return
  }

  const importMatch = /^\/api\/imports\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(pathname)
  if (importMatch) {
    const user = requireUser(req)
    const importId = decodeId(importMatch[1])
    if (!store.findImport(importId, user.id)) {
      throw new HttpError(404, '导入会话不存在或已结束', 'import_not_found')
    }
    const action = importMatch[2]
    const sub = importMatch[3]

    if (action === 'sessions' && method === 'PUT') {
      const body = await readJson(req)
      const sessions = Array.isArray(body?.sessions) ? body.sessions : null
      if (!sessions || sessions.length === 0 || sessions.length > 500) {
        throw new HttpError(400, '导入会话格式错误', 'invalid_import')
      }
      for (const raw of sessions) {
        store.saveImportSession(importId, parseImportedSession(raw))
      }
      sendJson(res, 200, { ok: true })
      return
    }

    if (action === 'folders' && method === 'PUT') {
      const body = await readJson(req)
      const folders = Array.isArray(body?.folders) ? body.folders : null
      if (!folders || folders.length > 1000) {
        throw new HttpError(400, '导入文件夹格式错误', 'invalid_import')
      }
      for (const raw of folders) {
        store.saveImportFolder(importId, parseFolder(raw))
      }
      sendJson(res, 200, { ok: true })
      return
    }

    if (action === 'session-folders' && method === 'PUT') {
      const body = await readJson(req)
      const mapping = body?.mapping
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
        throw new HttpError(400, '导入文件夹归属格式错误', 'invalid_import')
      }
      const entries = Object.entries(mapping)
      if (
        entries.length > 100000 ||
        entries.some(([key, value]) => !ID_PATTERN.test(key) || typeof value !== 'string' || !value)
      ) {
        throw new HttpError(400, '导入文件夹归属格式错误', 'invalid_import')
      }
      store.updateImportSessionFolders(importId, Object.fromEntries(entries))
      sendJson(res, 200, { ok: true })
      return
    }

    if (action === 'file-types' && method === 'PUT') {
      const body = await readJson(req)
      const types = body?.types
      const sessionIds = Array.isArray(body?.sessionIds) ? body.sessionIds : null
      if (
        !types ||
        typeof types !== 'object' ||
        Array.isArray(types) ||
        !sessionIds ||
        sessionIds.length > 100000 ||
        sessionIds.some((id) => typeof id !== 'string')
      ) {
        throw new HttpError(400, '导入附件类型格式错误', 'invalid_import')
      }
      const clean = {}
      for (const [key, value] of Object.entries(types)) {
        if (ID_PATTERN.test(key) && typeof value === 'string' && value.length <= 200) {
          clean[key] = value
        }
      }
      store.updateImportFileTypes(importId, clean, sessionIds)
      sendJson(res, 200, { ok: true })
      return
    }

    if (action === 'files' && sub && method === 'PUT') {
      const fileId = decodeId(sub)
      const body = await readBody(req, config.maxFileBytes)
      const mime =
        typeof req.headers['content-type'] === 'string'
          ? req.headers['content-type']
          : 'application/octet-stream'
      const target = store.importFilePath(importId, fileId)
      await fsp.mkdir(path.dirname(target), { recursive: true })
      const temporary = `${target}.upload-${randomUUID()}`
      await fsp.writeFile(temporary, body)
      await fsp.rename(temporary, target)
      store.saveImportFileMeta(importId, fileId, mime, body.length)
      sendJson(res, 200, { id: fileId, size: body.length })
      return
    }

    if (action === 'commit' && method === 'POST') {
      const staged = store.listImportFiles(importId)
      const previous = store.listFileIds(user.id)
      const finalDir = path.join(filesDir, user.id)
      await fsp.mkdir(finalDir, { recursive: true })
      for (const file of staged) {
        const from = store.importFilePath(importId, file.id)
        const to = path.join(finalDir, file.id)
        try {
          await fsp.rename(from, to)
        } catch (error) {
          // 归档里只有元数据、没有原件的附件允许缺失
          if (error.code !== 'ENOENT') {
            throw error
          }
        }
      }
      const result = store.commitImport(user.id, importId)
      const keep = new Set(staged.map((file) => file.id))
      for (const id of previous) {
        if (!keep.has(id)) {
          await fsp.rm(path.join(finalDir, id), { force: true })
        }
      }
      await fsp.rm(store.importDir(importId), { recursive: true, force: true })
      sendJson(res, 200, result)
      return
    }

    if (!action && method === 'DELETE') {
      store.deleteImport(importId)
      await fsp.rm(store.importDir(importId), { recursive: true, force: true })
      sendJson(res, 200, { ok: true })
      return
    }

    throw new HttpError(404, '接口不存在', 'not_found')
  }

  const fileMatch = /^\/api\/files\/([^/]+)$/.exec(pathname)
  if (fileMatch) {
    const user = requireUser(req)
    const id = decodeId(fileMatch[1])
    const target = store.filePath(user.id, id)
    if (method === 'PUT') {
      const body = await readBody(req, config.maxFileBytes)
      const mime =
        typeof req.headers['content-type'] === 'string'
          ? req.headers['content-type']
          : 'application/octet-stream'
      await fsp.mkdir(path.dirname(target), { recursive: true })
      const temporary = `${target}.upload-${randomUUID()}`
      await fsp.writeFile(temporary, body)
      await fsp.rename(temporary, target)
      store.saveFileMeta(user.id, id, mime, body.length)
      sendJson(res, 200, { id, size: body.length })
      return
    }
    if (method === 'GET' || method === 'HEAD') {
      const meta = store.getFileMeta(user.id, id)
      if (!meta) {
        throw new HttpError(404, '文件不存在', 'file_not_found')
      }
      let stat
      try {
        stat = await fsp.stat(target)
      } catch {
        throw new HttpError(404, '文件不存在', 'file_not_found')
      }
      res.writeHead(200, {
        'Content-Type': meta.mime || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'private, max-age=31536000, immutable',
      })
      if (method === 'HEAD') {
        res.end()
        return
      }
      fs.createReadStream(target)
        .on('error', () => res.destroy())
        .pipe(res)
      return
    }
    if (method === 'DELETE') {
      store.deleteFileMeta(user.id, id)
      await fsp.rm(target, { force: true })
      sendJson(res, 200, { ok: true })
      return
    }
    throw new HttpError(405, '不支持的请求方法', 'method_not_allowed')
  }

  if (pathname === '/api/search' && method === 'GET') {
    const user = requireUser(req)
    const query = url.searchParams.get('q') ?? ''
    sendJson(res, 200, { matches: searchSessions(user.id, query) })
    return
  }

  if (pathname === '/api/history' && method === 'DELETE') {
    const user = requireUser(req)
    store.clearUserData(user.id)
    sendJson(res, 200, { ok: true })
    return
  }

  throw new HttpError(404, '接口不存在', 'not_found')
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
}

const statOrNull = async (target) => {
  try {
    return await fsp.stat(target)
  } catch {
    return null
  }
}

const sendFile = async (req, res, target, stat) => {
  const type = CONTENT_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  fs.createReadStream(target)
    .on('error', () => res.destroy())
    .pipe(res)
}

/** 存在构建产物时顺带托管前端；不存在的路径回退到 index.html 以支持前端路由。 */
const serveStatic = async (req, res, pathname) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return false
  }
  const root = path.resolve(config.publicDir)
  if (!(await statOrNull(root))?.isDirectory()) {
    return false
  }
  let relative
  try {
    relative = decodeURIComponent(pathname)
  } catch {
    return false
  }
  const target = path.resolve(root, `.${relative}`)
  if (target !== root && !target.startsWith(root + path.sep)) {
    return false
  }
  const stat = await statOrNull(target)
  if (stat?.isFile()) {
    await sendFile(req, res, target, stat)
    return true
  }
  if (!path.extname(relative)) {
    const index = path.join(root, 'index.html')
    const indexStat = await statOrNull(index)
    if (indexStat?.isFile()) {
      await sendFile(req, res, index, indexStat)
      return true
    }
  }
  return false
}

const server = http.createServer((req, res) => {
  setCors(res)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Max-Age': '86400' })
    res.end()
    return
  }
  void (async () => {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/health' && req.method === 'GET') {
          sendJson(res, 200, { ok: true, time: Date.now() })
          return
        }
        await handleApi(req, res, url)
        return
      }
      if (await serveStatic(req, res, url.pathname)) {
        return
      }
      sendJson(res, 404, { error: { code: 'not_found', message: '接口不存在' } })
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: { code: error.code, message: error.message } })
        return
      }
      // eslint-disable-next-line no-console
      console.error('[chat-server]', req.method, url?.pathname, error)
      sendJson(res, 500, { error: { code: 'internal', message: '服务器内部错误' } })
    }
  })()
})

server.listen(config.port, config.host, () => {
  // eslint-disable-next-line no-console
  console.log(`chat-server 已启动：http://${config.host}:${config.port}`)
  // eslint-disable-next-line no-console
  console.log(`数据目录：${config.dataDir}`)
  // eslint-disable-next-line no-console
  console.log(`附件目录：${filesDir}`)
})
