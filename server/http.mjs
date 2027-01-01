import { createHash, timingSafeEqual } from 'node:crypto'
import { HttpError } from './rewards.mjs'

const MAX_BODY = 12_000

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
  res.end(JSON.stringify(body))
}

function bearer(req) {
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.authorization || '')
  return match?.[1] || ''
}

async function readJson(req) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Request body must be JSON.')
  if (Number(req.headers['content-length'] || 0) > MAX_BODY) throw new HttpError(413, 'The request is too large.')
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (Buffer.byteLength(body) > MAX_BODY) throw new HttpError(413, 'The request is too large.')
  }
  let data
  try { data = JSON.parse(body) } catch { throw new HttpError(400, 'The request body is not valid JSON.') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'The request format is not valid.')
  return data
}

function sameSecret(given, expected) {
  const a = createHash('sha256').update(String(given)).digest()
  const b = createHash('sha256').update(String(expected)).digest()
  return timingSafeEqual(a, b)
}

export function createApi({ rewards, adminPassword, trustProxy = false, verifyBuyer, siteOrigin, supabaseAdmin }) {
  const passwordReady = typeof adminPassword === 'string' && adminPassword.length >= 12
  const adminReady = passwordReady || !!supabaseAdmin
  const buckets = new Map()
  function limited(key, max, windowMs) {
    const at = Date.now()
    if (buckets.size > 2000) for (const [name, bucket] of buckets) if (bucket.reset < at) buckets.delete(name)
    let bucket = buckets.get(key)
    if (!bucket || bucket.reset < at) buckets.set(key, bucket = { count: 0, reset: at + windowMs })
    bucket.count++
    if (bucket.count > max) throw new HttpError(429, 'Too many requests. Please wait a moment and try again.')
  }
  function clientIp(req) {
    if (trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
      if (forwarded) return forwarded
    }
    return req.socket.remoteAddress || 'unknown'
  }
  function walletAuth(req) {
    const wallet = rewards.verifyToken(bearer(req), 'user')
    if (!wallet) throw new HttpError(401, 'Your wallet session has ended. Please sign in again.')
    return wallet
  }
  async function adminAuth(req) {
    if (!adminReady) throw new HttpError(503, 'Administrator sign-in is not available right now.')
    const token = bearer(req)
    if (!token) throw new HttpError(401, 'Your administrator session has ended. Please sign in again.')
    if (passwordReady && rewards.verifyToken(token, 'admin') === 'operator') return
    if (supabaseAdmin) {
      const result = await supabaseAdmin.verify(token)
      if (result.ok) return
      if (result.reason === 'forbidden') throw new HttpError(403, 'This account does not have access to task management.')
    }
    throw new HttpError(401, 'Your administrator session has ended. Please sign in again.')
  }

  return async function api(req, res, next) {
    if (!req.url?.startsWith('/api/')) return next ? next() : send(res, 404, { error: 'We could not find that page.' })
    try {
      const origin = req.headers.origin
      if (!['GET', 'HEAD'].includes(req.method) && origin) {
        let host
        try { host = new URL(origin).host } catch {}
        if (siteOrigin ? origin !== siteOrigin : host !== req.headers.host) throw new HttpError(403, 'Requests from this page are not allowed.')
      }
      const ip = clientIp(req)
      const path = req.url.split('?')[0]
      const route = req.method + ' ' + path

      if (route === 'GET /api/tasks') {
        const wallet = rewards.verifyToken(bearer(req), 'user')
        return send(res, 200, {
          wallet: wallet ? { ...rewards.view(wallet), tasks: rewards.tasksFor(wallet) } : null,
          campaigns: rewards.campaigns(), catalog: rewards.catalog(), points: rewards.points()
        })
      }
      if (route === 'POST /api/nonce') {
        limited(`nonce:${ip}`, 30, 300000)
        return send(res, 200, rewards.nonce((await readJson(req)).wallet))
      }
      if (route === 'POST /api/session') {
        limited(`login:${ip}`, 40, 300000)
        const { wallet, signature } = await readJson(req)
        const session = rewards.login(wallet, signature)
        rewards.noteNetwork(session.wallet, ip)
        return send(res, 200, session)
      }
      if (route === 'GET /api/me') {
        const wallet = walletAuth(req)
        return send(res, 200, { ...rewards.view(wallet), tasks: rewards.tasksFor(wallet), campaigns: rewards.campaigns() })
      }
      if (route === 'POST /api/buyer/verify') {
        const wallet = walletAuth(req)
        limited(`verify:${wallet}`, 10, 600000)
        if (!verifyBuyer) throw new HttpError(503, 'Buyer verification is not available right now.')
        const { hash } = await readJson(req)
        const proof = await verifyBuyer(wallet, hash)
        const view = rewards.markBuyer(wallet, proof.txHash, proof.block)
        return send(res, 200, { ...view, tasks: rewards.tasksFor(wallet) })
      }
      if (route === 'POST /api/checkin') {
        const wallet = walletAuth(req)
        limited(`action:${wallet}`, 15, 60000)
        rewards.noteNetwork(wallet, ip)
        return send(res, 200, { ...rewards.checkin(wallet), tasks: rewards.tasksFor(wallet) })
      }
      if (route === 'POST /api/task') {
        const wallet = walletAuth(req)
        limited(`action:${wallet}`, 15, 60000)
        rewards.noteNetwork(wallet, ip)
        return send(res, 200, { task: rewards.submitTask(wallet, await readJson(req)), view: rewards.view(wallet), tasks: rewards.tasksFor(wallet) })
      }
      if (route === 'GET /api/admin/config') {
        limited(`admin-config:${ip}`, 60, 300000)
        const methods = []
        if (supabaseAdmin) methods.push('supabase')
        if (passwordReady) methods.push('password')
        return send(res, 200, { methods })
      }
      if (route === 'POST /api/admin/session') {
        limited(`admin:${ip}`, 8, 900000)
        if (!adminReady) throw new HttpError(503, 'Administrator sign-in is not available right now.')
        const input = await readJson(req)
        if (input.email !== undefined) {
          if (!supabaseAdmin) throw new HttpError(400, 'Email sign-in is not available right now.')
          return send(res, 200, await supabaseAdmin.signIn(input.email, input.password))
        }
        if (!passwordReady) throw new HttpError(400, 'Password sign-in is not available right now.')
        if (!sameSecret(input.password || '', adminPassword)) throw new HttpError(401, 'That password is not correct.')
        return send(res, 200, { token: rewards.token('admin', 'operator', 28800000), method: 'password' })
      }
      if (path.startsWith('/api/admin/')) {
        limited(`admin-auth:${ip}`, 240, 60000)
        await adminAuth(req)
        limited(`admin-action:${ip}`, 120, 60000)
        if (route === 'GET /api/admin/overview') return send(res, 200, { ...rewards.overview(), catalog: rewards.catalog(), points: rewards.points() })
        if (route === 'PATCH /api/admin/campaigns') return send(res, 200, rewards.updateCampaigns(await readJson(req)))
        if (route === 'PATCH /api/admin/points') return send(res, 200, { points: rewards.setPoints(await readJson(req)) })
        if (route === 'PATCH /api/admin/rate') return send(res, 200, { rateWeiPer1000: rewards.setRate((await readJson(req)).rate) })
        if (route === 'POST /api/admin/review') {
          const { id, decision, reason } = await readJson(req)
          return send(res, 200, rewards.review(id, decision, reason))
        }
        if (route === 'POST /api/admin/freeze') {
          const { wallet, frozen } = await readJson(req)
          return send(res, 200, rewards.freeze(wallet, !!frozen))
        }
        if (route === 'GET /api/admin/export.csv') {
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="goke-rewards-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
          return res.end(rewards.exportCsv())
        }
      }
      throw new HttpError(404, 'That request is not available.')
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message })
      if (error?.code === 'INVALID_ARGUMENT') return send(res, 400, { error: 'Some details are not valid. Please check and try again.' })
      console.error('Rewards API error:', error?.message || error)
      return send(res, 500, { error: 'The service is temporarily unavailable. Please try again.' })
    }
  }
}
