import { formatEther } from 'ethers'
import { $, el, errorText, field, haptic, short, utcTime } from './ui.mjs'

const TOKEN_KEY = 'goke_admin_token'
let token = sessionStorage.getItem(TOKEN_KEY) || ''
let data = null
let busy = false
let authMethods = []

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let response
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('The service is temporarily unavailable. Please try again.')
  }
  let payload = null
  try { payload = await response.json() } catch {}
  if (!response.ok) {
    const error = new Error(payload?.error || `Something went wrong (${response.status}). Please try again.`)
    error.status = response.status
    throw error
  }
  return payload
}

function setNotice(text, tone = '') {
  const node = $('notice')
  node.hidden = !text
  node.textContent = text || ''
  node.className = `notice${tone ? ' ' + tone : ''}`
}

function showLogin(message = '', tone = 'bad') {
  $('adminPanel').hidden = true
  $('loginPanel').hidden = false
  if (message) setNotice(message, tone)
}

function signOut(message = '', tone = '') {
  token = ''
  data = null
  sessionStorage.removeItem(TOKEN_KEY)
  showLogin(message, tone)
}

async function load() {
  try {
    data = await api('/api/admin/overview')
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      signOut(error.status === 403 ? errorText(error) : 'Your administrator session has ended. Please sign in again.', 'bad')
      return
    }
    throw error
  }
  render()
}

async function run(task) {
  if (busy) return
  busy = true
  const controls = [...document.querySelectorAll('main button, main input, main select, main textarea')]
  controls.forEach(node => { node.disabled = true })
  try { await task() }
  catch (error) {
    if (token && (error.status === 401 || error.status === 403)) signOut(errorText(error), 'bad')
    else setNotice(errorText(error), 'bad')
  }
  finally {
    busy = false
    controls.forEach(node => { if (node.isConnected) node.disabled = false })
  }
}

function passwordForm() {
  const password = el('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true, minlength: 12, placeholder: 'Password' })
  const form = el('form', {
    id: 'loginForm',
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        const session = await api('/api/admin/session', { method: 'POST', body: { password: password.value }, auth: false })
        password.value = ''
        token = session.token
        sessionStorage.setItem(TOKEN_KEY, token)
        await load()
        if (token) { haptic(12); setNotice('Signed in.', 'ok') }
      })
    }
  }, field('Access password', password), el('button', { class: 'btn gold block', type: 'submit', text: 'Sign in' }))
  return form
}

function supabaseForm() {
  const email = el('input', { id: 'email', type: 'email', autocomplete: 'username', required: true, placeholder: 'Email address' })
  const password = el('input', { id: 'supabasePassword', type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Password' })
  return el('form', {
    id: 'supabaseForm',
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        const session = await api('/api/admin/session', { method: 'POST', body: { email: email.value.trim(), password: password.value }, auth: false })
        password.value = ''
        token = session.token
        sessionStorage.setItem(TOKEN_KEY, token)
        await load()
        if (token) { haptic(12); setNotice('Signed in.', 'ok') }
      })
    }
  }, field('Email', email), field('Password', password), el('button', { class: 'btn gold block', type: 'submit', text: 'Sign in' }))
}

function renderLogin() {
  const box = $('loginForms')
  box.replaceChildren()
  if (!authMethods.length) {
    box.append(el('p', { class: 'small muted', text: 'Sign-in is not available yet.' }))
    return
  }
  if (authMethods.includes('supabase')) {
    box.append(supabaseForm())
    if (authMethods.includes('password')) {
      box.append(el('details', { class: 'block' }, el('summary', { text: 'Use access password instead' }), passwordForm()))
    }
  } else {
    box.append(passwordForm())
  }
}

async function exportCsv() {
  let response
  try {
    response = await fetch('/api/admin/export.csv', { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new Error('The service is temporarily unavailable. Please try again.')
  }
  if (!response.ok) {
    let payload = null
    try { payload = await response.json() } catch {}
    if (response.status === 401) signOut('Your administrator session has ended. Please sign in again.')
    throw new Error(payload?.error || `The export could not be completed (${response.status}). Please try again.`)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = el('a', { href: url, download: `goke-rewards-${new Date().toISOString().slice(0, 10)}.csv` })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  haptic(10)
  setNotice('CSV exported.', 'ok')
}

function renderOverview() {
  const pending = data.tasks.filter(task => task.status === 'pending').length
  const points = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.points), 0n)
  const goke = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.gokeWei), 0n)
  $('overviewLine').textContent = `${pending} in review · ${data.wallets.length} wallet${data.wallets.length === 1 ? '' : 's'} · ${points.toLocaleString('en-US')} points · ${formatEther(goke)} GOKE estimated payout`
}

function renderCampaigns() {
  const card = $('campaignCard')
  card.replaceChildren()
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Campaign links' }), el('span', { class: 'badge neutral', text: 'Official only' })))
  const campaigns = data.campaigns
  const inputs = {
    xProfile: el('input', { type: 'url', placeholder: 'https://x.com/…', value: campaigns.xProfile || '', autocomplete: 'off', spellcheck: 'false' }),
    xPost: el('input', { type: 'url', placeholder: 'https://x.com/…/status/…', value: campaigns.xPost || '', autocomplete: 'off', spellcheck: 'false' }),
    telegram: el('input', { type: 'url', placeholder: 'https://t.me/…', value: campaigns.telegram || '', autocomplete: 'off', spellcheck: 'false' }),
    hashtag: el('input', { type: 'text', placeholder: 'Goke', value: campaigns.hashtag || '', maxlength: 31, autocomplete: 'off', spellcheck: 'false' })
  }
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        const body = {}
        for (const [key, input] of Object.entries(inputs)) body[key] = input.value.trim()
        await api('/api/admin/campaigns', { method: 'PATCH', body })
        await load()
        haptic(12)
        setNotice('Links saved.', 'ok')
      })
    }
  })
  form.append(field('X profile URL', inputs.xProfile))
  form.append(field('Latest X post URL', inputs.xPost))
  form.append(field('Telegram group URL', inputs.telegram))
  form.append(field('Hashtag (no #)', inputs.hashtag))
  form.append(el('button', { class: 'btn gold block', type: 'submit', text: 'Save links' }))
  card.append(form)
}

function renderPoints() {
  const card = $('pointsCard')
  card.replaceChildren()
  const points = data.points || {}
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Task points' }), el('span', { class: 'badge neutral', text: 'Editable' })))
  const fields = [
    ['checkin', 'Daily check-in (1–1,000)', 1, 1000],
    ['streak', 'Seven-day streak bonus (0–10,000)', 0, 10000],
    ['social', 'Social task reward (1–1,000)', 1, 1000]
  ]
  const inputs = {}
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        const body = {}
        for (const [key] of fields) body[key] = inputs[key].value.trim()
        await api('/api/admin/points', { method: 'PATCH', body })
        await load()
        haptic(12)
        setNotice('Task points saved. Future rewards use the new values.', 'ok')
      })
    }
  })
  for (const [key, label, min, max] of fields) {
    inputs[key] = el('input', {
      id: `points-${key}`, type: 'number', min: String(min), max: String(max), step: '1',
      inputmode: 'numeric', required: true, value: String(points[key] ?? '')
    })
    form.append(field(label, inputs[key]))
  }
  form.append(el('p', { class: 'small muted section-gap', text: 'Whole numbers only. Rewards already credited are not changed.' }))
  form.append(el('button', { class: 'btn gold block', type: 'submit', text: 'Save task points' }))
  card.append(form)
}

function renderRate() {
  const card = $('rateCard')
  card.replaceChildren()
  const rate = BigInt(data.rateWeiPer1000)
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Reward rate' }), el('span', { class: `badge ${rate === 0n ? 'neutral' : 'ok'}`, text: rate === 0n ? 'Rate not active' : `${formatEther(rate)} GOKE / 1,000` })))
  const input = el('input', { inputmode: 'decimal', placeholder: '0', value: rate === 0n ? '0' : formatEther(rate), autocomplete: 'off' })
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        await api('/api/admin/rate', { method: 'PATCH', body: { rate: input.value.trim() } })
        await load()
        haptic(12)
        setNotice('Rate saved. No tokens have been sent.', 'ok')
      })
    }
  })
  form.append(field('GOKE per 1,000 points', input))
  form.append(el('button', { class: 'btn gold block', type: 'submit', text: 'Save rate' }))
  card.append(form)
  const points = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.points), 0n)
  const goke = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.gokeWei), 0n)
  card.append(el('div', { class: 'notice' }, `Total: ${points.toLocaleString('en-US')} pts → ${formatEther(goke)} GOKE.`))
}

function reviewLabel(value) {
  if (value === 'shared_network') return 'Network review note'
  return String(value).replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase())
}

function evidenceBlock(label, content) {
  const box = el('div', { class: 'evidence' }, el('b', { text: label }))
  if (content instanceof Node) box.append(content)
  else box.append(document.createTextNode(content))
  return box
}

function renderReview() {
  const card = $('reviewCard')
  card.replaceChildren()
  const pending = data.tasks.filter(task => task.status === 'pending')
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'In review' }), el('span', { class: `badge ${pending.length ? 'warn' : 'ok'}`, text: `${pending.length} to review` })))
  if (!pending.length) {
    card.append(el('p', { class: 'small muted', text: 'No submissions are waiting for review.' }))
    return
  }
  const titles = new Map(data.catalog.map(task => [task.id, task]))
  const wallets = new Map(data.wallets.map(wallet => [wallet.wallet, wallet]))
  for (const task of pending) {
    const definition = titles.get(task.type)
    const wallet = wallets.get(task.wallet)
    const item = el('div', { class: 'review-item' })
    const headline = el('div', { class: 'task-head' },
      el('h3', { text: definition?.title || task.type }),
      el('div', { class: 'pill-row' },
        el('span', { class: 'badge warn', text: `+${definition?.reward ?? data.points.social} pts` }),
        wallet?.buyer ? el('span', { class: 'badge ok', text: 'Verified buyer' }) : el('span', { class: 'badge warn', text: 'Purchase not verified' })
      )
    )
    item.append(headline)
    const meta = el('div', { class: 'review-meta' },
      el('span', { class: 'small muted' }, 'Wallet ', el('code', { text: task.wallet })),
      el('span', { class: 'small muted', text: `Handle @${task.handle}` }),
      el('span', { class: 'small muted', text: `Submitted ${utcTime(task.created_at)}` })
    )
    if (wallet?.risk?.length) {
      for (const risk of wallet.risk) meta.append(el('span', { class: 'badge warn', text: reviewLabel(risk) }))
    }
    item.append(meta)
    if (task.evidence_url) {
      const href = /^https:\/\//.test(task.evidence_url) ? task.evidence_url : null
      const link = href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: task.evidence_url }) : document.createTextNode(task.evidence_url)
      item.append(evidenceBlock(task.platform === 'x' ? 'X post link' : 'Telegram link', link))
    }
    if (task.evidence_text) item.append(evidenceBlock('Submitted text', task.evidence_text))
    const reason = el('input', { placeholder: 'Add a short review note', maxlength: 200, autocomplete: 'off' })
    const actions = el('div', { class: 'actions form-message' },
      el('button', {
        class: 'btn small ok', type: 'button', text: 'Approve & credit',
        onclick: () => {
          if (!window.confirm(`Approve “${definition?.title || task.type}” and credit ${definition?.reward ?? data.points.social} points to ${short(task.wallet)}?`)) return
          run(async () => {
            await api('/api/admin/review', { method: 'POST', body: { id: task.id, decision: 'approve', reason: '' } })
            await load()
            haptic([14, 30, 20])
            setNotice(`Approved “${definition?.title || task.type}”. Points credited.`, 'ok')
          })
        }
      }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Decline',
        onclick: () => {
          if (!reason.value.trim()) { setNotice('Add a short note before declining this submission.', 'bad'); return }
          run(async () => {
            await api('/api/admin/review', { method: 'POST', body: { id: task.id, decision: 'reject', reason: reason.value.trim() } })
            await load()
            haptic(10)
            setNotice(`Declined “${definition?.title || task.type}”.`, 'ok')
          })
        }
      })
    )
    item.append(field('Review note', reason))
    item.append(actions)
    card.append(item)
  }
}

function renderWallets() {
  const card = $('walletListCard')
  card.replaceChildren()
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Wallets' }), el('span', { class: 'badge neutral', text: `${data.wallets.length} tracked` })))
  if (!data.wallets.length) {
    card.append(el('p', { class: 'small muted', text: 'No wallets yet.' }))
    return
  }
  const rows = data.wallets.map(wallet => {
    const risk = el('div', { class: 'pill-row' })
    if (wallet.risk?.length) for (const item of wallet.risk) risk.append(el('span', { class: 'badge warn', text: reviewLabel(item) }))
    else risk.append(el('span', { class: 'small muted', text: '—' }))
    const freeze = el('button', {
      class: 'btn small', type: 'button', text: wallet.frozen ? 'Resume' : 'Pause',
      onclick: () => {
        if (!wallet.frozen && !window.confirm(`Pause ${short(wallet.wallet)}? Check-in, submissions and approvals will be paused until resumed.`)) return
        run(async () => {
          await api('/api/admin/freeze', { method: 'POST', body: { wallet: wallet.wallet, frozen: !wallet.frozen } })
          await load()
          haptic(12)
          setNotice(wallet.frozen ? `Resumed ${short(wallet.wallet)}.` : `Paused ${short(wallet.wallet)}.`, 'ok')
        })
      }
    })
    return el('tr', {},
      el('td', { class: 'wrap' }, el('code', { text: wallet.wallet })),
      el('td', {}, wallet.buyer ? el('span', { class: 'badge ok', text: 'Verified' }) : el('span', { class: 'badge warn', text: 'Not verified' })),
      el('td', { text: Number(wallet.points).toLocaleString('en-US') }),
      el('td', { text: wallet.streak }),
      el('td', { class: 'wrap' }, risk),
      el('td', { text: formatEther(wallet.gokeWei) }),
      el('td', {}, wallet.frozen ? el('span', { class: 'badge warn', text: 'Paused' }) : el('span', { class: 'badge ok', text: 'Active' })),
      el('td', {}, freeze)
    )
  })
  const table = el('table', {},
    el('thead', {}, el('tr', {}, ['Wallet', 'Purchase', 'Points', 'Streak', 'Review notes', 'Est. GOKE', 'Status', 'Action'].map(label => el('th', { text: label })))),
    el('tbody', {}, rows)
  )
  card.append(el('div', { class: 'table-wrap' }, table))
}

function renderHistory() {
  const box = $('historyList')
  box.replaceChildren()
  const reviewed = data.tasks.filter(task => task.status !== 'pending').slice(0, 50)
  if (!reviewed.length) {
    box.append(el('p', { class: 'small muted', text: 'No review history yet.' }))
    return
  }
  const titles = new Map(data.catalog.map(task => [task.id, task.title]))
  const rows = reviewed.map(task => el('tr', {},
    el('td', { class: 'wrap' }, el('code', { text: task.wallet })),
    el('td', { text: titles.get(task.type) || task.type }),
    el('td', {}, task.status === 'approved' ? el('span', { class: 'badge ok', text: 'Approved' }) : el('span', { class: 'badge warn', text: 'Not approved' })),
    el('td', { text: task.handle ? `@${task.handle}` : '—' }),
    el('td', { class: 'wrap', text: task.reason || '—' }),
    el('td', { text: task.reviewed_at ? utcTime(task.reviewed_at) : '—' })
  ))
  box.append(el('div', { class: 'table-wrap' }, el('table', {},
    el('thead', {}, el('tr', {}, ['Wallet', 'Task', 'Decision', 'Handle', 'Review note', 'Reviewed'].map(label => el('th', { text: label })))),
    el('tbody', {}, rows)
  )))
}

function render() {
  $('loginPanel').hidden = true
  $('adminPanel').hidden = false
  renderOverview()
  renderCampaigns()
  renderPoints()
  renderRate()
  renderReview()
  renderWallets()
  renderHistory()
}

$('logout').onclick = () => { haptic(8); signOut('Signed out.') }
$('export').onclick = () => run(exportCsv)

async function init() {
  try {
    const config = await api('/api/admin/config', { auth: false })
    authMethods = Array.isArray(config.methods) ? config.methods : []
  } catch (error) {
    setNotice(errorText(error), 'bad')
  }
  renderLogin()
  if (token) {
    try { await load() }
    catch (error) {
      if (error.status === 401 || error.status === 403 || error.status === 503) {
        token = ''
        sessionStorage.removeItem(TOKEN_KEY)
        showLogin(errorText(error))
      } else setNotice(errorText(error), 'bad')
    }
  } else {
    showLogin()
  }
}
init()
