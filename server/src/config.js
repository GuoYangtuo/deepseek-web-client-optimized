import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const positiveNumber = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * 运行配置全部可通过环境变量覆盖：
 * - PORT / HOST：监听地址，默认 8787 / 0.0.0.0
 * - DATA_DIR：SQLite 与附件原件的存放目录，默认 ./data
 * - PUBLIC_DIR：可选，静态站点目录（默认 ../dist，存在时直接托管前端）
 * - TOKEN_TTL_DAYS：登录有效期，默认 30 天
 * - CORS_ORIGIN：跨域来源，默认 *（前端可能从任意静态地址访问）
 * - MAX_JSON_MB / MAX_FILE_MB：请求体与单个附件的大小上限
 */
export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: positiveNumber(process.env.PORT, 8787),
  dataDir: process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(root, 'data'),
  publicDir: process.env.PUBLIC_DIR
    ? path.resolve(process.env.PUBLIC_DIR)
    : path.resolve(root, '..', 'dist'),
  tokenTtlMs: positiveNumber(process.env.TOKEN_TTL_DAYS, 30) * 24 * 60 * 60 * 1000,
  corsOrigin: process.env.CORS_ORIGIN || '*',
  maxJsonBytes: positiveNumber(process.env.MAX_JSON_MB, 32) * 1024 * 1024,
  maxFileBytes: positiveNumber(process.env.MAX_FILE_MB, 64) * 1024 * 1024,
}

export const filesDir = path.join(config.dataDir, 'files')
export const importsDir = path.join(config.dataDir, 'imports')
export const databaseFile = path.join(config.dataDir, 'chat.db')
