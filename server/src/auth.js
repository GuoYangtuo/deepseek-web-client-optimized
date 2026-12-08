import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)

const KEY_LENGTH = 64
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const MAX_MEM = 64 * 1024 * 1024

const scryptOptions = (n, r, p) => ({ N: n, r, p, maxmem: MAX_MEM })

/** 密码以 scrypt 加盐哈希保存，格式：scrypt$N$r$p$salt$hash。异步计算，避免登录请求阻塞事件循环 */
export const hashPassword = async (password) => {
  const salt = randomBytes(16)
  const hash = await scryptAsync(
    password,
    salt,
    KEY_LENGTH,
    scryptOptions(SCRYPT_N, SCRYPT_R, SCRYPT_P)
  )
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('hex'), hash.toString('hex')].join(
    '$'
  )
}

export const verifyPassword = async (password, stored) => {
  const parts = String(stored).split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false
  }
  const [, n, r, p, saltHex, hashHex] = parts
  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scryptAsync(
    password,
    Buffer.from(saltHex, 'hex'),
    expected.length,
    scryptOptions(Number(n), Number(r), Number(p))
  )
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export const createToken = () => randomBytes(32).toString('hex')

/** 登录令牌只保存 SHA-256 摘要，数据库泄露时也无法直接拿来登录 */
export const hashToken = (token) => createHash('sha256').update(token).digest('hex')
