import { createHash } from 'node:crypto'
import { HttpError } from './rewards.mjs'

const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const MAX_TOKEN = 4096

function tokenExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

function hasAdminRole(user, role) {
  const meta = user?.app_metadata
  if (!meta || typeof meta !== 'object') return false
  if (meta.role === role) return true
  return Array.isArray(meta.roles) && meta.roles.includes(role)
}

export function createSupabaseAdmin({
  url,
  anonKey,
  role = 'admin',
  fetch: fetchImpl = fetch,
  now = Date.now,
  cacheMs = 15000
}) {
  let parsed
  try { parsed = new URL(url) } catch { throw new Error('SUPABASE_URL must be a valid URL.') }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error('SUPABASE_URL must use https.')
  }
  if (typeof anonKey !== 'string' || anonKey.length < 20) throw new Error('SUPABASE_ANON_KEY is required.')
  if (typeof role !== 'string' || !role.trim()) throw new Error('SUPABASE_ADMIN_ROLE must not be empty.')
  const base = parsed.toString().replace(/\/+$/, '')
  const adminRole = role.trim()
  const cache = new Map()

  function remember(key, result, ttl, expiresAt) {
    if (cache.size > 500) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, { result, until: now() + ttl, expiresAt })
  }

  async function readJson(response) {
    try { return await response.json() } catch { return null }
  }

  async function verify(token) {
    if (typeof token !== 'string' || token.length > MAX_TOKEN || !JWT.test(token)) return { ok: false, reason: 'invalid' }
    const expiresAt = tokenExpiry(token)
    if (expiresAt !== null && expiresAt <= now()) return { ok: false, reason: 'invalid' }
    const key = createHash('sha256').update(token).digest('base64url')
    const cached = cache.get(key)
    if (cached && cached.until > now() && (cached.expiresAt === null || cached.expiresAt > now())) return cached.result

    let response
    try {
      response = await fetchImpl(`${base}/auth/v1/user`, {
        method: 'GET',
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      })
    } catch {
      throw new HttpError(503, 'Sign-in verification is temporarily unavailable. Please try again.')
    }
    if (response.status === 401 || response.status === 403) {
      const result = { ok: false, reason: 'invalid' }
      remember(key, result, Math.min(cacheMs, 5000), expiresAt)
      return result
    }
    if (!response.ok) throw new HttpError(503, 'Sign-in verification is temporarily unavailable. Please try again.')
    const user = await readJson(response)
    if (!user || typeof user.id !== 'string' || !user.id) {
      throw new HttpError(503, 'Sign-in verification is temporarily unavailable. Please try again.')
    }
    const result = hasAdminRole(user, adminRole)
      ? { ok: true, userId: user.id }
      : { ok: false, reason: 'forbidden' }
    remember(key, result, result.ok ? cacheMs : Math.min(cacheMs, 5000), expiresAt)
    return result
  }

  async function signIn(email, password) {
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      throw new HttpError(400, 'Enter your email and password.')
    }
    let response
    try {
      response = await fetchImpl(`${base}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
        signal: AbortSignal.timeout(10000)
      })
    } catch {
      throw new HttpError(503, 'Sign-in is temporarily unavailable. Please try again.')
    }
    const payload = await readJson(response)
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        throw new HttpError(401, 'That email or password is not correct.')
      }
      if (response.status === 429) throw new HttpError(429, 'Too many sign-in attempts. Please wait a moment and try again.')
      throw new HttpError(503, 'Sign-in is temporarily unavailable. Please try again.')
    }
    const token = payload?.access_token
    if (typeof token !== 'string' || !token) throw new HttpError(503, 'Sign-in is temporarily unavailable. Please try again.')
    const verified = await verify(token)
    if (!verified.ok) {
      if (verified.reason === 'forbidden') throw new HttpError(403, 'This account does not have access to task management.')
      throw new HttpError(401, 'Sign-in could not be completed. Please try again.')
    }
    return { token, method: 'supabase' }
  }

  return { verify, signIn, role: adminRole }
}
