import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { Rewards, HttpError } from './rewards.mjs'
import { createApi } from './http.mjs'
import { createSupabaseAdmin } from './supabase.mjs'
import { purchaseReceipt } from '../receipt.mjs'
import { JsonRpcProvider } from 'ethers'

export function secretFrom(env, dataDir) {
  if (env.REWARD_SECRET) return env.REWARD_SECRET
  const file = join(dataDir, '.session-secret')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  const secret = randomBytes(32).toString('hex')
  writeFileSync(file, secret, { mode: 0o600 })
  try { chmodSync(file, 0o600) } catch {}
  return secret
}

export function createRuntime(env = process.env, cwd = process.cwd()) {
  const dir = resolve(cwd, env.REWARD_DATA_DIR || 'data')
  mkdirSync(dir, { recursive: true })
  const secret = secretFrom(env, dir)
  const ipSecret = createHmac('sha256', secret).update('Goke task IP fingerprint v1').digest('hex')
  const rewards = new Rewards({ dir, secret, ipSecret })
  const sale = env.VITE_GOKE_PRESALE || env.GOKE_PRESALE || ''
  let verifyBuyer
  if (/^0x[0-9a-fA-F]{40}$/.test(sale)) {
    const provider = new JsonRpcProvider(env.BSC_RPC || 'https://bsc-rpc.publicnode.com', 56, { staticNetwork: true })
    verifyBuyer = async (wallet, hash) => {
      let record
      try { record = await purchaseReceipt(provider, sale, String(hash || '')) }
      catch (error) {
        const raw = typeof error?.message === 'string' ? error.message : ''
        const safe = raw && !/ethers|CALL_EXCEPTION|NETWORK_ERROR|could not detect network|missing revert data/i.test(raw)
        throw new HttpError(400, safe ? raw : 'We could not verify this purchase. Please check the transaction hash and try again.')
      }
      const match = record.entries.find(entry => entry.buyer.toLowerCase() === wallet.toLowerCase())
      if (!match) throw new HttpError(403, 'We could not find a purchase from this wallet in that transaction.')
      return { txHash: record.hash, block: record.height }
    }
  }
  const siteOrigin = env.SITE_ORIGIN ? new URL(env.SITE_ORIGIN).origin : undefined
  if (Boolean(env.SUPABASE_URL) !== Boolean(env.SUPABASE_ANON_KEY)) {
    throw new Error('Set both SUPABASE_URL and SUPABASE_ANON_KEY, or neither.')
  }
  const supabaseAdmin = env.SUPABASE_URL
    ? createSupabaseAdmin({ url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, role: env.SUPABASE_ADMIN_ROLE || 'admin' })
    : null
  const admin = {
    supabase: !!supabaseAdmin,
    password: typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= 12
  }
  const api = createApi({ rewards, adminPassword: env.ADMIN_PASSWORD, trustProxy: env.TRUST_PROXY === '1', verifyBuyer, siteOrigin, supabaseAdmin })
  return { rewards, api, dir, admin }
}
