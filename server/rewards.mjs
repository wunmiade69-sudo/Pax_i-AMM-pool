import { DatabaseSync } from 'node:sqlite'
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getAddress, parseEther, formatEther, verifyMessage } from 'ethers'

const DAY = 86400000
const ROLES = ['x', 'telegram']

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const CATALOG = [
  { id: 'x-follow', platform: 'x', title: 'Follow GOKE on X', instruction: 'Follow the official account.', field: 'handle', target: 'xProfile' },
  { id: 'x-like', platform: 'x', title: 'Like the latest post', instruction: 'Like the linked post.', field: 'handle', target: 'xPost' },
  { id: 'x-repost', platform: 'x', title: 'Repost the latest post', instruction: 'Repost the linked post.', field: 'handle', target: 'xPost' },
  { id: 'x-comment', platform: 'x', title: 'Comment on the latest post', instruction: 'Add a relevant comment. Include the text you posted.', field: 'text', target: 'xPost' },
  { id: 'x-post', platform: 'x', title: 'Publish a post about GOKE', instruction: 'Publish a post and submit its link.', field: 'url', target: 'xPost' },
  { id: 'telegram-join', platform: 'telegram', title: 'Join GOKE on Telegram', instruction: 'Join the official Telegram community.', field: 'handle', target: 'telegram' },
  { id: 'telegram-share', platform: 'telegram', title: 'Share a GOKE post on Telegram', instruction: 'Share a campaign post and submit the message link.', field: 'url', target: 'telegram' }
]
export const POINTS = { checkin: 10, social: 50, streak: 100 }
export const POINT_LIMITS = {
  checkin: { label: 'Daily check-in points', min: 1, max: 1000 },
  streak: { label: 'Seven-day streak bonus', min: 0, max: 10000 },
  social: { label: 'Social task points', min: 1, max: 1000 }
}
const COOLDOWN = 2000

function address(value) {
  try { return getAddress(value || '').toLowerCase() } catch { throw new HttpError(400, 'Connect a valid wallet.') }
}

function cleanText(value, max, label, required = true) {
  if (typeof value !== 'string') value = ''
  const text = value.trim().replace(/\s+/g, ' ')
  if (required && !text) throw new HttpError(400, `${label} is required.`)
  if (text.length > max || /[\u0000-\u001f\u007f]/.test(text)) throw new HttpError(400, `${label} is too long or includes characters that cannot be used.`)
  return text
}

export function normalizeXUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new HttpError(400, 'Enter a full X post link.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(url.hostname.toLowerCase())) throw new HttpError(400, 'Enter a full X post link.')
  const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})(?:\/|$)/)
  if (!match || url.pathname.length > 120) throw new HttpError(400, 'Enter a link to the published X post.')
  return { url: `https://x.com/${match[1]}/${'status'}/${match[2]}`, handle: match[1].toLowerCase(), id: match[2] }
}

export function normalizeTelegramUrl(value, allowPost = false) {
  let url
  try { url = new URL(value) } catch { throw new HttpError(400, 'Enter a full Telegram link.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !['t.me', 'www.t.me'].includes(url.hostname.toLowerCase())) throw new HttpError(400, 'Enter a full Telegram link.')
  const path = url.pathname.replace(/\/+$/, '')
  if (/^\/(?:[A-Za-z0-9_]{5,32}|s\/[A-Za-z0-9_]{5,32})(?:\/\d{1,20})?$/.test(path) || /^\/\+[A-Za-z0-9_-]{6,80}$/.test(path) || /^\/c\/\d{5,20}(?:\/\d{1,20})?$/.test(path)) return { url: `https://t.me${path}`, handle: path.split('/')[1]?.toLowerCase() || '', id: path.split('/').at(-1) }
  if (allowPost && /^\/c\/\d{5,20}\/\d{1,20}$/.test(path)) return { url: `https://t.me${path}`, handle: 'private', id: path.split('/').at(-1) }
  throw new HttpError(400, allowPost ? 'Submit a Telegram message link.' : 'Enter an official Telegram group link.')
}

export function normalizeHandle(platform, value) {
  const handle = cleanText(value, 40, platform === 'x' ? 'X username' : 'Telegram username').replace(/^@/, '').toLowerCase()
  const valid = platform === 'x' ? /^[a-z0-9_]{1,15}$/ : /^[a-z0-9_]{5,32}$/
  if (!valid.test(handle)) throw new HttpError(400, `Enter a valid ${platform === 'x' ? 'X' : 'Telegram'} username.`)
  return handle
}

export function purchaseTotal(points, rateWeiPer1000) {
  return BigInt(points) * BigInt(rateWeiPer1000) / 1000n
}

export class Rewards {
  constructor({ dir, now = Date.now, secret, ipSecret }) {
    if (!secret || secret.length < 32) throw new Error('REWARD_SECRET must contain at least 32 characters.')
    if (!ipSecret) throw new Error('An IP fingerprint secret is required.')
    this.now = now
    this.secret = secret
    this.ipSecret = ipSecret
    mkdirSync(dir, { recursive: true })
    this.db = new DatabaseSync(join(dir, 'rewards.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nonces (wallet TEXT PRIMARY KEY, nonce TEXT NOT NULL, issued INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wallets (
        wallet TEXT PRIMARY KEY, points INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0,
        last_checkin TEXT, created_at INTEGER NOT NULL, risk TEXT NOT NULL DEFAULT '[]', frozen INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, points INTEGER NOT NULL CHECK(points > 0),
        kind TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
        FOREIGN KEY(wallet) REFERENCES wallets(wallet)
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, type TEXT NOT NULL, platform TEXT NOT NULL,
        handle TEXT NOT NULL DEFAULT '', evidence_url TEXT NOT NULL DEFAULT '', evidence_text TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')), reason TEXT NOT NULL DEFAULT '',
        reward INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, reviewed_at INTEGER,
        UNIQUE(wallet, type), FOREIGN KEY(wallet) REFERENCES wallets(wallet)
      );
      CREATE TABLE IF NOT EXISTS ip_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, ip_hash TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS buyers (
        wallet TEXT PRIMARY KEY REFERENCES wallets(wallet), tx_hash TEXT NOT NULL, block INTEGER NOT NULL, verified_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ip_lookup ON ip_events(ip_hash, at);
      CREATE INDEX IF NOT EXISTS task_status ON tasks(status, created_at);
    `)
    const init = this.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)')
    init.run('rate', '0')
    init.run('campaigns', JSON.stringify({ xProfile: '', xPost: '', telegram: '', hashtag: '' }))
    init.run('task_points', JSON.stringify(POINTS))
  }

  setting(key, value) {
    if (value === undefined) return this.db.prepare('SELECT value FROM settings WHERE key=?').get(key).value
    this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value))
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  wallet(wallet) {
    this.db.prepare('INSERT OR IGNORE INTO wallets(wallet,created_at) VALUES (?,?)').run(wallet, this.now())
    return this.db.prepare('SELECT * FROM wallets WHERE wallet=?').get(wallet)
  }

  sign(payload) {
    return createHmac('sha256', this.secret).update(payload).digest('base64url')
  }

  token(role, wallet, lifetime) {
    const payload = `${role}.${wallet}.${this.now() + lifetime}`
    return `${payload}.${this.sign(payload)}`
  }

  verifyToken(token, role) {
    if (typeof token !== 'string' || token.length > 300) return null
    const parts = token.split('.')
    if (parts.length !== 4 || parts[0] !== role) return null
    const payload = parts.slice(0, 3).join('.')
    const expected = Buffer.from(this.sign(payload))
    const actual = Buffer.from(parts[3])
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
    if (!Number.isSafeInteger(Number(parts[2])) || Number(parts[2]) <= this.now()) return null
    return parts[1]
  }

  nonce(walletInput) {
    const wallet = address(walletInput)
    const nonce = randomUUID()
    const issued = this.now()
    this.db.prepare('DELETE FROM nonces WHERE issued < ?').run(issued - 600000)
    this.db.prepare('INSERT INTO nonces(wallet,nonce,issued) VALUES (?,?,?) ON CONFLICT(wallet) DO UPDATE SET nonce=excluded.nonce,issued=excluded.issued').run(wallet, nonce, issued)
    return {
      nonce,
      message: `Goke task rewards\nWallet: ${wallet}\nNonce: ${nonce}\nThis signature confirms wallet ownership and does not send a transaction.`
    }
  }

  login(walletInput, signature) {
    const wallet = address(walletInput)
    const record = this.db.prepare('SELECT * FROM nonces WHERE wallet=?').get(wallet)
    if (!record || record.issued + 600000 < this.now()) throw new HttpError(401, 'Your sign-in request expired. Request a new sign-in and try again.')
    const message = `Goke task rewards\nWallet: ${wallet}\nNonce: ${record.nonce}\nThis signature confirms wallet ownership and does not send a transaction.`
    let verified = false
    try { verified = verifyMessage(message, String(signature || '')).toLowerCase() === wallet } catch {}
    if (!verified) throw new HttpError(401, 'This signature does not match the connected wallet. Please try again.')
    this.db.prepare('DELETE FROM nonces WHERE wallet=? AND nonce=?').run(wallet, record.nonce)
    this.wallet(wallet)
    return { token: this.token('user', wallet, 86400000), wallet }
  }

  ipHash(ip) {
    return createHmac('sha256', this.ipSecret).update(String(ip || '')).digest('hex')
  }

  // Shared-network flags are review signals, not proof of fraud.
  noteNetwork(wallet, ip) {
    const hash = this.ipHash(ip)
    const at = this.now()
    this.db.prepare('DELETE FROM ip_events WHERE at < ?').run(at - 3 * DAY)
    this.db.prepare('INSERT INTO ip_events(wallet,ip_hash,at) VALUES (?,?,?)').run(wallet, hash, at)
    const count = this.db.prepare('SELECT COUNT(DISTINCT wallet) AS count FROM ip_events WHERE ip_hash=? AND at>=?').get(hash, at - DAY).count
    if (count > 5) {
      const row = this.wallet(wallet)
      const risk = JSON.parse(row.risk)
      if (!risk.includes('shared_network')) {
        risk.push('shared_network')
        this.db.prepare('UPDATE wallets SET risk=? WHERE wallet=?').run(JSON.stringify(risk), wallet)
      }
    }
  }

  isBuyer(wallet) {
    return !!this.db.prepare('SELECT 1 FROM buyers WHERE wallet=?').get(wallet)
  }

  markBuyer(walletInput, txHash, block) {
    const wallet = address(walletInput)
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(txHash)) || !Number.isSafeInteger(block) || block < 0) throw new HttpError(400, 'That purchase transaction could not be verified.')
    this.wallet(wallet)
    this.db.prepare('INSERT INTO buyers(wallet,tx_hash,block,verified_at) VALUES (?,?,?,?) ON CONFLICT(wallet) DO UPDATE SET tx_hash=excluded.tx_hash,block=excluded.block,verified_at=excluded.verified_at').run(wallet, txHash.toLowerCase(), block, this.now())
    return this.view(wallet)
  }

  requireBuyer(wallet) {
    if (!this.isBuyer(wallet)) throw new HttpError(403, 'Only confirmed GOKE presale buyers can take part. Verify your purchase to continue.')
  }

  convert(points) {
    const rate = BigInt(this.setting('rate'))
    return { rate: rate.toString(), gokeWei: purchaseTotal(points, rate).toString() }
  }

  points() {
    let stored = null
    try { stored = JSON.parse(this.setting('task_points')) } catch {}
    const result = { ...POINTS }
    for (const [key, limits] of Object.entries(POINT_LIMITS)) {
      const value = stored?.[key]
      if (Number.isInteger(value) && value >= limits.min && value <= limits.max) result[key] = value
    }
    return result
  }

  setPoints(input) {
    const next = this.points()
    for (const [key, limits] of Object.entries(POINT_LIMITS)) {
      if (input[key] === undefined) continue
      const raw = String(input[key]).trim()
      if (!/^\d+$/.test(raw)) throw new HttpError(400, `${limits.label} must be a whole number.`)
      const value = Number(raw)
      if (!Number.isSafeInteger(value) || value < limits.min || value > limits.max) {
        throw new HttpError(400, `${limits.label} must be between ${limits.min} and ${limits.max}.`)
      }
      next[key] = value
    }
    this.setting('task_points', JSON.stringify(next))
    return next
  }

  view(walletInput) {
    const wallet = address(walletInput)
    const row = this.wallet(wallet)
    const conversion = this.convert(row.points)
    const buyer = this.db.prepare('SELECT tx_hash,block,verified_at FROM buyers WHERE wallet=?').get(wallet)
    return {
      wallet, points: row.points, streak: row.streak, frozen: !!row.frozen, risk: JSON.parse(row.risk),
      buyer: !!buyer, purchaseTx: buyer?.tx_hash || null,
      checkedInToday: row.last_checkin === this.date(this.now()),
      rateWeiPer1000: conversion.rate, gokeWei: conversion.gokeWei
    }
  }

  date(ms) { return new Date(ms).toISOString().slice(0, 10) }

  credit(wallet, points, kind, ref, note = '') {
    const result = this.db.prepare('INSERT OR IGNORE INTO ledger(wallet,points,kind,ref,note,created_at) VALUES (?,?,?,?,?,?)').run(wallet, points, kind, ref, note, this.now())
    if (result.changes) this.db.prepare('UPDATE wallets SET points=points+? WHERE wallet=?').run(points, wallet)
    return !!result.changes
  }

  checkin(walletInput) {
    const wallet = address(walletInput)
    return this.transaction(() => {
      const row = this.wallet(wallet)
      if (row.frozen) throw new HttpError(403, 'Rewards activity for this wallet is paused while it is under review. Please check back later.')
      this.requireBuyer(wallet)
      const now = this.now()
      const today = this.date(now)
      if (row.last_checkin === today) throw new HttpError(409, 'Already checked in today. Come back tomorrow.')
      const yesterday = this.date(now - DAY)
      if (row.last_checkin && row.last_checkin > today) throw new HttpError(409, 'The check-in date is not valid yet. Please try again later.')
      const pointsConfig = this.points()
      const streak = row.last_checkin === yesterday ? row.streak + 1 : 1
      const bonus = streak % 7 === 0 ? pointsConfig.streak : 0
      const points = pointsConfig.checkin + bonus
      this.credit(wallet, points, 'checkin', `daily:${wallet}:${today}`, bonus ? `Day ${streak} check-in and streak bonus` : `Day ${streak} check-in`)
      this.db.prepare('UPDATE wallets SET last_checkin=?,streak=? WHERE wallet=?').run(today, streak, wallet)
      return { awarded: points, bonus, ...this.view(wallet) }
    })
  }

  catalog() {
    const campaigns = this.campaigns()
    const points = this.points()
    return CATALOG.map(task => ({
      ...task, reward: points.social, available: !!campaigns[task.target],
      url: task.target === 'xProfile' ? campaigns.xProfile : task.target === 'xPost' ? campaigns.xPost : campaigns.telegram
    }))
  }

  campaigns() { return JSON.parse(this.setting('campaigns')) }

  updateCampaigns(input) {
    const next = { xProfile: '', xPost: '', telegram: '', hashtag: '' }
    if (input.xProfile) {
      let parsed
      try { parsed = new URL(String(input.xProfile)) } catch { throw new HttpError(400, 'Enter a full X profile URL.') }
      if (parsed.protocol !== 'https:' || parsed.search || parsed.hash || parsed.port || !['x.com', 'www.x.com'].includes(parsed.hostname)) throw new HttpError(400, 'Use an https://x.com profile link.')
      const match = parsed.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)
      if (!match) throw new HttpError(400, 'Use an X profile link, such as https://x.com/GokeToken.')
      next.xProfile = `https://x.com/${match[1]}`
    }
    if (input.xPost) next.xPost = normalizeXUrl(String(input.xPost)).url
    if (input.telegram) next.telegram = normalizeTelegramUrl(String(input.telegram)).url
    if (input.hashtag) {
      const tag = cleanText(String(input.hashtag), 31, 'Hashtag').replace(/^#/, '')
      if (!/^[A-Za-z0-9_]{2,30}$/.test(tag)) throw new HttpError(400, 'Use letters, numbers or underscores in the hashtag.')
      next.hashtag = tag
    }
    this.setting('campaigns', JSON.stringify(next))
    return next
  }

  submitTask(walletInput, input) {
    const wallet = address(walletInput)
    const definition = CATALOG.find(task => task.id === input.type)
    if (!definition) throw new HttpError(400, 'Choose a task from the list.')
    const campaigns = this.campaigns()
    if (!campaigns[definition.target]) throw new HttpError(409, 'This task is not available yet.')
    const platform = definition.platform
    let handle = normalizeHandle(platform, input.handle || '')
    let evidenceUrl = ''
    let evidenceText = ''
    if (definition.field === 'text') evidenceText = cleanText(input.text, 280, 'Comment')
    if (definition.field === 'url') {
      if (platform === 'x') {
        const parsed = normalizeXUrl(String(input.url || ''))
        if (parsed.handle !== handle) throw new HttpError(400, 'The X post link must match the X username you entered.')
        evidenceUrl = parsed.url
      } else {
        evidenceUrl = normalizeTelegramUrl(String(input.url || ''), true).url
      }
      evidenceText = cleanText(input.text, 280, 'Post text', false)
    }
    if (definition.id === 'x-post' && campaigns.hashtag && !evidenceText.toLowerCase().includes(`#${campaigns.hashtag.toLowerCase()}`)) throw new HttpError(400, `Include #${campaigns.hashtag} in the submitted post text.`)
    return this.transaction(() => {
      const row = this.wallet(wallet)
      if (row.frozen) throw new HttpError(403, 'Rewards activity for this wallet is paused while it is under review. Please check back later.')
      this.requireBuyer(wallet)
      const recent = this.db.prepare('SELECT created_at FROM tasks WHERE wallet=? ORDER BY created_at DESC LIMIT 1').get(wallet)
      if (recent && recent.created_at + COOLDOWN > this.now()) throw new HttpError(429, 'Please wait a moment before another submission.')
      const earlier = this.db.prepare("SELECT handle FROM tasks WHERE wallet=? AND platform=? AND status IN ('pending','approved') ORDER BY id LIMIT 1").get(wallet, platform)
      if (earlier && earlier.handle.toLowerCase() !== handle) throw new HttpError(409, `Use the same ${platform === 'x' ? 'X' : 'Telegram'} username for all your tasks.`)
      const taken = this.db.prepare("SELECT id FROM tasks WHERE platform=? AND lower(handle)=? AND wallet<>? AND status IN ('pending','approved')").get(platform, handle, wallet)
      if (taken) throw new HttpError(409, 'That social account is already linked to another wallet.')
      if (evidenceUrl) {
        const duplicate = this.db.prepare("SELECT id FROM tasks WHERE evidence_url=? AND wallet<>? AND status IN ('pending','approved')").get(evidenceUrl, wallet)
        if (duplicate) throw new HttpError(409, 'That link has already been submitted.')
      }
      const existing = this.db.prepare('SELECT * FROM tasks WHERE wallet=? AND type=?').get(wallet, definition.id)
      if (existing && existing.status !== 'rejected') throw new HttpError(409, 'You have already submitted this task.')
      if (existing) {
        this.db.prepare("UPDATE tasks SET handle=?,evidence_url=?,evidence_text=?,status='pending',reason='',created_at=?,reviewed_at=NULL WHERE id=?").run(handle, evidenceUrl, evidenceText, this.now(), existing.id)
        return this.taskById(existing.id)
      }
      const result = this.db.prepare('INSERT INTO tasks(wallet,type,platform,handle,evidence_url,evidence_text,status,created_at) VALUES (?,?,?,?,?,?,?,?)').run(wallet, definition.id, platform, handle, evidenceUrl, evidenceText, 'pending', this.now())
      return this.taskById(Number(result.lastInsertRowid))
    })
  }

  taskById(id) {
    return this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  }

  tasksFor(walletInput) {
    return this.db.prepare('SELECT * FROM tasks WHERE wallet=? ORDER BY id DESC').all(address(walletInput))
  }

  review(id, decision, reason = '') {
    if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, 'Choose approve or decline.')
    const note = cleanText(String(reason), 200, 'Review note', decision === 'reject')
    return this.transaction(() => {
      const task = this.taskById(Number(id))
      if (!task) throw new HttpError(404, 'We could not find that submission.')
      if (task.status !== 'pending') throw new HttpError(409, 'That submission has already been reviewed.')
      const definition = CATALOG.find(item => item.id === task.type)
      if (!definition) throw new HttpError(409, 'This task type is not recognized.')
      const reward = this.points().social
      if (decision === 'approve') {
        if (this.wallet(task.wallet).frozen) throw new HttpError(409, 'This wallet is paused. Resume it before approving.')
        this.credit(task.wallet, reward, 'social', `social:${task.id}`, definition.title)
      }
      this.db.prepare('UPDATE tasks SET status=?,reward=?,reason=?,reviewed_at=? WHERE id=?').run(decision === 'approve' ? 'approved' : 'rejected', decision === 'approve' ? reward : 0, note, this.now(), task.id)
      return this.taskById(task.id)
    })
  }

  freeze(walletInput, frozen) {
    const wallet = address(walletInput)
    this.db.prepare('UPDATE wallets SET frozen=? WHERE wallet=?').run(frozen ? 1 : 0, wallet)
    return this.view(wallet)
  }

  setRate(value) {
    let amount
    try { amount = parseEther(cleanText(String(value), 60, 'Conversion rate')) } catch { throw new HttpError(400, 'Enter how many GOKE equal 1,000 points, using up to 18 decimals.') }
    if (amount > 10n ** 30n) throw new HttpError(400, 'That conversion rate is too large. Please enter a smaller value.')
    this.setting('rate', amount.toString())
    return amount.toString()
  }

  overview() {
    return {
      rateWeiPer1000: this.setting('rate'),
      points: this.points(),
      campaigns: this.campaigns(),
      wallets: this.db.prepare('SELECT w.wallet,w.points,w.streak,w.last_checkin,w.risk,w.frozen,w.created_at,b.tx_hash as purchase_tx,b.block as purchase_block FROM wallets w LEFT JOIN buyers b ON b.wallet=w.wallet ORDER BY w.points DESC, w.created_at DESC').all().map(row => {
        const {rate, gokeWei} = this.convert(row.points)
        return {...row, risk: JSON.parse(row.risk), buyer: !!row.purchase_tx, rateWeiPer1000: rate, gokeWei}
      }),
      tasks: this.db.prepare('SELECT * FROM tasks ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, created_at DESC').all()
    }
  }

  exportCsv() {
    const safe = cell => {
      let text = String(cell ?? '')
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
      return `"${text.replaceAll('"', '""')}"`
    }
    const rows = [['wallet', 'points', 'goke_reward', 'rate_goke_per_1000_points', 'risk_signals', 'frozen', 'verified_buyer', 'purchase_tx']]
    for (const row of this.overview().wallets) rows.push([row.wallet, row.points, formatEther(row.gokeWei), formatEther(row.rateWeiPer1000), row.risk.join('|'), row.frozen ? 'yes' : 'no', row.buyer ? 'yes' : 'no', row.purchase_tx || ''])
    return rows.map(row => row.map(safe).join(',')).join('\r\n') + '\r\n'
  }

  close() {
    if (this.db.isOpen) this.db.close()
  }
}
