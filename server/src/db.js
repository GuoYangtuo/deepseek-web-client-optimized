import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { hashToken } from './auth.js'
import { config, databaseFile, filesDir, importsDir } from './config.js'

/** 默认文件夹的固定 ID，与前端 folderTypes.ts 保持一致。 */
export const DEFAULT_FOLDER_ID = 'default'

fs.mkdirSync(config.dataDir, { recursive: true })
fs.mkdirSync(filesDir, { recursive: true })
fs.mkdirSync(importsDir, { recursive: true })

const db = new DatabaseSync(databaseFile)

db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA foreign_keys = ON')
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);

  CREATE TABLE IF NOT EXISTS sessions (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    folder_id TEXT NOT NULL DEFAULT '${DEFAULT_FOLDER_ID}',
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS folders (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    parent_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    expanded INTEGER NOT NULL DEFAULT 1,
    show_all INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id)
  );

  CREATE TABLE IF NOT EXISTS files (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  CREATE TABLE IF NOT EXISTS imports (
    import_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS imports_user ON imports(user_id);

  CREATE TABLE IF NOT EXISTS import_sessions (
    import_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    folder_id TEXT NOT NULL DEFAULT '${DEFAULT_FOLDER_ID}',
    data TEXT NOT NULL,
    PRIMARY KEY (import_id, id)
  );

  CREATE TABLE IF NOT EXISTS import_folders (
    import_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    parent_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    expanded INTEGER NOT NULL DEFAULT 1,
    show_all INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (import_id, id)
  );

  CREATE TABLE IF NOT EXISTS import_files (
    import_id TEXT NOT NULL,
    id TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (import_id, id)
  );
`)

// 旧版本把令牌明文存进 tokens(token)，升级为摘要存储；已有令牌迁移后仍可继续使用
const tokenColumns = db.prepare('PRAGMA table_info(tokens)').all()
if (tokenColumns.some((column) => column.name === 'token')) {
  const rows = db.prepare('SELECT token, user_id, created_at, expires_at FROM tokens').all()
  db.exec('BEGIN')
  try {
    db.exec('DROP TABLE tokens')
    db.exec(`
      CREATE TABLE tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `)
    const insert = db.prepare(
      'INSERT OR REPLACE INTO tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
    )
    for (const row of rows) {
      insert.run(hashToken(row.token), row.user_id, row.created_at, row.expires_at)
    }
    db.exec('CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id)')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const sessionSummary = (row) => ({
  id: row.id,
  title: row.title,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  folderId: row.folder_id || DEFAULT_FOLDER_ID,
})

export const findUserByUsername = (username) =>
  db
    .prepare('SELECT id, username, password_hash AS passwordHash FROM users WHERE username = ?')
    .get(username)

export const createUser = (id, username, passwordHash) => {
  db.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    username,
    passwordHash,
    Date.now()
  )
  return { id, username }
}

export const createToken = (tokenHash, userId, expiresAt) => {
  db.prepare(
    'INSERT INTO tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, Date.now(), expiresAt)
}

export const findTokenUser = (tokenHash, now) =>
  db
    .prepare(
      'SELECT u.id AS id, u.username AS username FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.expires_at > ?'
    )
    .get(tokenHash, now)

export const deleteToken = (tokenHash) => {
  db.prepare('DELETE FROM tokens WHERE token_hash = ?').run(tokenHash)
}

export const deleteExpiredTokens = (now) => {
  db.prepare('DELETE FROM tokens WHERE expires_at <= ?').run(now)
}

export const listSessionSummaries = (userId) =>
  db
    .prepare(
      'SELECT id, title, created_at, updated_at, folder_id FROM sessions WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId)
    .map(sessionSummary)

export const getSession = (userId, id) => {
  const row = db.prepare('SELECT data FROM sessions WHERE user_id = ? AND id = ?').get(userId, id)
  if (!row) {
    return null
  }
  try {
    return JSON.parse(row.data)
  } catch {
    return null
  }
}

export const getSessionSummary = (userId, id) => {
  const row = db
    .prepare('SELECT id, title, created_at, updated_at, folder_id FROM sessions WHERE user_id = ? AND id = ?')
    .get(userId, id)
  return row ? sessionSummary(row) : null
}

export const saveSession = (userId, session) => {
  const summary = sessionSummary({
    id: session.id,
    title: session.title ?? '',
    created_at: session.createdAt,
    updated_at: session.updatedAt,
    folder_id: session.folderId || DEFAULT_FOLDER_ID,
  })
  db.prepare(
    `INSERT INTO sessions (user_id, id, title, created_at, updated_at, folder_id, data)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       title = excluded.title,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       folder_id = excluded.folder_id,
       data = excluded.data`
  ).run(
    userId,
    session.id,
    summary.title,
    summary.createdAt,
    summary.updatedAt,
    summary.folderId,
    JSON.stringify(session)
  )
  return summary
}

/** 只改标题或文件夹，updatedAt 保持不变，与本地重命名/移动的行为一致。 */
export const patchSession = (userId, id, patch) => {
  const session = getSession(userId, id)
  if (!session) {
    return null
  }
  if (patch.title !== undefined) {
    session.title = patch.title
  }
  if (patch.folderId !== undefined) {
    session.folderId = patch.folderId
  }
  return saveSession(userId, session)
}

export const deleteSession = (userId, id) => {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id = ?').run(userId, id)
}

export const listFolders = (userId) =>
  db
    .prepare(
      'SELECT id, name, parent_id, position, expanded, show_all FROM folders WHERE user_id = ? ORDER BY position ASC'
    )
    .all(userId)
    .map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parent_id ?? null,
      order: row.position,
      expanded: row.expanded !== 0,
      showAll: row.show_all !== 0,
    }))

export const saveFolder = (userId, folder) => {
  db.prepare(
    `INSERT INTO folders (user_id, id, name, parent_id, position, expanded, show_all)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       name = excluded.name,
       parent_id = excluded.parent_id,
       position = excluded.position,
       expanded = excluded.expanded,
       show_all = excluded.show_all`
  ).run(
    userId,
    folder.id,
    folder.name ?? '',
    folder.parentId ?? null,
    Number.isFinite(folder.order) ? folder.order : 0,
    folder.expanded === false ? 0 : 1,
    folder.showAll ? 1 : 0
  )
}

export const deleteFolder = (userId, id) => {
  db.prepare('DELETE FROM folders WHERE user_id = ? AND id = ?').run(userId, id)
}

export const filePath = (userId, id) => path.join(filesDir, userId, id)

export const getFileMeta = (userId, id) =>
  db.prepare('SELECT id, mime, size FROM files WHERE user_id = ? AND id = ?').get(userId, id)

export const saveFileMeta = (userId, id, mime, size) => {
  db.prepare(
    `INSERT INTO files (user_id, id, mime, size, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       mime = excluded.mime,
       size = excluded.size`
  ).run(userId, id, mime, size, Date.now())
}

export const deleteFileMeta = (userId, id) => {
  db.prepare('DELETE FROM files WHERE user_id = ? AND id = ?').run(userId, id)
}

export const listSessionRows = (userId) =>
  db
    .prepare('SELECT id, title, data FROM sessions WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId)

export const importDir = (importId) => path.join(importsDir, importId)
export const importFilePath = (importId, id) => path.join(importDir(importId), id)

export const createImport = (importId, userId) => {
  db.prepare('INSERT INTO imports (import_id, user_id, created_at) VALUES (?, ?, ?)').run(
    importId,
    userId,
    Date.now()
  )
}

export const findImport = (importId, userId) =>
  db
    .prepare('SELECT import_id FROM imports WHERE import_id = ? AND user_id = ?')
    .get(importId, userId)

export const listImports = (userId) =>
  db.prepare('SELECT import_id FROM imports WHERE user_id = ?').all(userId)

export const deleteImport = (importId) => {
  db.prepare('DELETE FROM import_sessions WHERE import_id = ?').run(importId)
  db.prepare('DELETE FROM import_folders WHERE import_id = ?').run(importId)
  db.prepare('DELETE FROM import_files WHERE import_id = ?').run(importId)
  db.prepare('DELETE FROM imports WHERE import_id = ?').run(importId)
}

export const saveImportSession = (importId, session) => {
  const summary = sessionSummary({
    id: session.id,
    title: session.title ?? '',
    created_at: session.createdAt,
    updated_at: session.updatedAt,
    folder_id: session.folderId || DEFAULT_FOLDER_ID,
  })
  db.prepare(
    `INSERT INTO import_sessions (import_id, id, title, created_at, updated_at, folder_id, data)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(import_id, id) DO UPDATE SET
       title = excluded.title,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       folder_id = excluded.folder_id,
       data = excluded.data`
  ).run(
    importId,
    session.id,
    summary.title,
    summary.createdAt,
    summary.updatedAt,
    summary.folderId,
    JSON.stringify(session)
  )
}

export const saveImportFolder = (importId, folder) => {
  db.prepare(
    `INSERT INTO import_folders (import_id, id, name, parent_id, position, expanded, show_all)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(import_id, id) DO UPDATE SET
       name = excluded.name,
       parent_id = excluded.parent_id,
       position = excluded.position,
       expanded = excluded.expanded,
       show_all = excluded.show_all`
  ).run(
    importId,
    folder.id,
    folder.name ?? '',
    folder.parentId ?? null,
    Number.isFinite(folder.order) ? folder.order : 0,
    folder.expanded === false ? 0 : 1,
    folder.showAll ? 1 : 0
  )
}

export const saveImportFileMeta = (importId, id, mime, size) => {
  db.prepare(
    `INSERT INTO import_files (import_id, id, mime, size, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(import_id, id) DO UPDATE SET
       mime = excluded.mime,
       size = excluded.size`
  ).run(importId, id, mime, size, Date.now())
}

export const listImportFiles = (importId) =>
  db.prepare('SELECT id FROM import_files WHERE import_id = ?').all(importId)

export const listFileIds = (userId) =>
  db.prepare('SELECT id FROM files WHERE user_id = ?').all(userId)

export const updateImportSessionFolders = (importId, mapping) => {
  const select = db.prepare('SELECT data FROM import_sessions WHERE import_id = ? AND id = ?')
  const update = db.prepare(
    'UPDATE import_sessions SET folder_id = ?, data = ? WHERE import_id = ? AND id = ?'
  )
  for (const [id, folderId] of Object.entries(mapping)) {
    const row = select.get(importId, id)
    if (!row) {
      continue
    }
    let session
    try {
      session = JSON.parse(row.data)
    } catch {
      continue
    }
    session.folderId = folderId
    update.run(folderId, JSON.stringify(session), importId, id)
  }
}

export const updateImportFileTypes = (importId, types, sessionIds) => {
  const select = db.prepare('SELECT data FROM import_sessions WHERE import_id = ? AND id = ?')
  const update = db.prepare('UPDATE import_sessions SET data = ? WHERE import_id = ? AND id = ?')
  for (const sessionId of sessionIds) {
    const row = select.get(importId, sessionId)
    if (!row) {
      continue
    }
    let session
    try {
      session = JSON.parse(row.data)
    } catch {
      continue
    }
    let changed = false
    const messages = Array.isArray(session.messages) ? session.messages : []
    for (const message of messages) {
      if (message?.role !== 'user' || !Array.isArray(message.files)) {
        continue
      }
      for (const file of message.files) {
        if (file && typeof file.id === 'string' && Object.hasOwn(types, file.id)) {
          file.mimeType = types[file.id]
          changed = true
        }
      }
    }
    if (changed) {
      update.run(JSON.stringify(session), importId, sessionId)
    }
  }
}

/** 用导入暂存整体替换该账号的会话、文件夹与附件元数据；调用方负责移动附件原件。 */
export const commitImport = (userId, importId) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM folders WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM files WHERE user_id = ?').run(userId)
    db.prepare(
      `INSERT INTO sessions (user_id, id, title, created_at, updated_at, folder_id, data)
       SELECT ?, id, title, created_at, updated_at, folder_id, data
       FROM import_sessions WHERE import_id = ?`
    ).run(userId, importId)
    db.prepare(
      `INSERT INTO folders (user_id, id, name, parent_id, position, expanded, show_all)
       SELECT ?, id, name, parent_id, position, expanded, show_all
       FROM import_folders WHERE import_id = ?`
    ).run(userId, importId)
    db.prepare(
      `INSERT INTO files (user_id, id, mime, size, created_at)
       SELECT ?, id, mime, size, created_at
       FROM import_files WHERE import_id = ?`
    ).run(userId, importId)
    deleteImport(importId)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return { summaries: listSessionSummaries(userId), folders: listFolders(userId) }
}

export const clearUserData = (userId) => {
  for (const row of listImports(userId)) {
    deleteImport(row.import_id)
    fs.rmSync(importDir(row.import_id), { recursive: true, force: true })
  }
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
  db.prepare('DELETE FROM folders WHERE user_id = ?').run(userId)
  db.prepare('DELETE FROM files WHERE user_id = ?').run(userId)
  fs.rmSync(path.join(filesDir, userId), { recursive: true, force: true })
}

/** 注销账号：清空该账号的全部数据后删除账号本身及其所有令牌。 */
export const deleteAccount = (userId) => {
  clearUserData(userId)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM tokens WHERE user_id = ?').run(userId)
    db.prepare('DELETE FROM users WHERE id = ?').run(userId)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
