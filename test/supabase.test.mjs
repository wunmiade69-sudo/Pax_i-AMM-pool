import test from 'node:test'
import assert from 'node:assert/strict'
import { createSupabaseAdmin } from '../server/supabase.mjs'

const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url')
const tokenFor = (payload) => `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const config = { url: 'https://project.supabase.co', anonKey: 'a'.repeat(32) }

test('Supabase admin sign-in checks app_metadata role and caches verification', async () => {
  let clock = Date.UTC(2026, 11, 31, 12)
  const calls = []
  const access = tokenFor({ exp: Math.floor((clock + 3600000) / 1000) })
  const admin = createSupabaseAdmin({
    ...config,
    now: () => clock,
    fetch: async (url, options) => {
      calls.push({ url, options })
      if (url.endsWith('/auth/v1/token?grant_type=password')) {
        assert.equal(options.method, 'POST')
        assert.equal(options.headers.apikey, config.anonKey)
        assert.deepEqual(JSON.parse(options.body), { email: 'admin@example.com', password: 'secret-password' })
        return json({ access_token: access })
      }
      if (url.endsWith('/auth/v1/user')) {
        assert.equal(options.headers.apikey, config.anonKey)
        assert.equal(options.headers.Authorization, `Bearer ${access}`)
        return json({ id: 'user-1', app_metadata: { role: 'admin' }, user_metadata: {} })
      }
      throw new Error('Unexpected request')
    }
  })
  const session = await admin.signIn(' admin@example.com ', 'secret-password')
  assert.equal(session.method, 'supabase')
  assert.equal(session.token, access)
  assert.equal(calls.length, 2)
  assert.equal((await admin.verify(access)).ok, true)
  assert.equal(calls.length, 2, 'role verification is cached briefly')
  clock += 16000
  assert.equal((await admin.verify(access)).ok, true)
  assert.equal(calls.length, 3)
})

test('Supabase role must come from app_metadata, never user_metadata', async () => {
  const access = tokenFor({ exp: Math.floor(Date.now() / 1000) + 3600 })
  const admin = createSupabaseAdmin({
    ...config,
    fetch: async (url) => {
      if (url.includes('/auth/v1/token')) return json({ access_token: access })
      return json({ id: 'user-2', app_metadata: {}, user_metadata: { role: 'admin' } })
    }
  })
  assert.deepEqual(await admin.verify(access), { ok: false, reason: 'forbidden' })
  await assert.rejects(admin.signIn('user@example.com', 'secret-password'), (error) => error.status === 403 && /access to task management/.test(error.message))

  const roles = createSupabaseAdmin({
    ...config,
    fetch: async () => json({ id: 'user-3', app_metadata: { roles: ['editor', 'admin'] } })
  })
  assert.equal((await roles.verify(access)).ok, true)
})

test('Supabase errors, invalid tokens and expired tokens are rejected safely', async () => {
  const admin = createSupabaseAdmin({
    ...config,
    fetch: async (url) => {
      if (url.includes('/auth/v1/token')) return json({ error_description: 'Invalid login credentials' }, 400)
      return json({ msg: 'invalid JWT' }, 401)
    }
  })
  assert.deepEqual(await admin.verify('not-a-jwt'), { ok: false, reason: 'invalid' })
  assert.deepEqual(await admin.verify('a.b.c'), { ok: false, reason: 'invalid' })
  await assert.rejects(admin.signIn('user@example.com', 'wrong-password'), (error) => error.status === 401 && /email or password is not correct/.test(error.message))
  await assert.rejects(admin.signIn('', 'password'), (error) => error.status === 400)

  const expired = tokenFor({ exp: Math.floor(Date.now() / 1000) - 60 })
  assert.deepEqual(await admin.verify(expired), { ok: false, reason: 'invalid' })

  const offline = createSupabaseAdmin({ ...config, fetch: async () => { throw new Error('network down') } })
  await assert.rejects(offline.verify(tokenFor({ exp: Math.floor(Date.now() / 1000) + 3600 })), (error) => error.status === 503)
})
