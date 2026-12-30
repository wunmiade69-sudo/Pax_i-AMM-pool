import { formatEther } from 'ethers'
import { $, el, errorText, field, short, utcTime } from './ui.mjs'

const TOKEN_KEY = 'goke_admin_token'
let token = sessionStorage.getItem(TOKEN_KEY) || ''
let data = null
let busy = false

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let response
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('Cannot reach the local admin server. Start the site server and try again.')
  }
  let payload = null
  try { payload = await response.json() } catch {}
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status}).`)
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

function showLogin(message = '') {
  $('adminPanel').hidden = true
  $('loginPanel').hidden = false
  if (message) setNotice(message, 'bad')
}

function signOut(message = '') {
  token = ''
  data = null
  sessionStorage.removeItem(TOKEN_KEY)
  showLogin()
  if (message) setNotice(message, '')
}

async function load() {
  try {
    data = await api('/api/admin/overview')
  } catch (error) {
    if (error.status === 401) {
      signOut('Admin session expired. Sign in again.')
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
  catch (error) { setNotice(errorText(error), 'bad') }
  finally {
    busy = false
    controls.forEach(node => { if (node.isConnected) node.disabled = false })
  }
}

async function signIn(password) {
  const session = await api('/api/admin/session', { method: 'POST', body: { password }, auth: false })
  token = session.token
  sessionStorage.setItem(TOKEN_KEY, token)
  await load()
  if (token) setNotice('Signed in as operator.', 'ok')
}

async function exportCsv() {
  let response
  try {
    response = await fetch('/api/admin/export.csv', { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new Error('Cannot reach the local admin server. Try again.')
  }
  if (!response.ok) {
    let payload = null
    try { payload = await response.json() } catch {}
    if (response.status === 401) signOut('Admin session expired. Sign in again.')
    throw new Error(payload?.error || `Export failed (${response.status}).`)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = el('a', { href: url, download: `goke-rewards-${new Date().toISOString().slice(0, 10)}.csv` })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  setNotice('Payout CSV exported. It contains points, estimated GOKE and verification flags only.', 'ok')
}

function renderOverview() {
  const pending = data.tasks.filter(task => task.status === 'pending').length
  const points = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.points), 0n)
  const goke = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.gokeWei), 0n)
  $('overviewLine').textContent = `${pending} pending review${pending === 1 ? '' : 's'} · ${data.wallets.length} wallet${data.wallets.length === 1 ? '' : 's'} · ${points.toLocaleString('en-US')} points · ${formatEther(goke)} GOKE estimated payout`
}

function renderCampaigns() {
  const card = $('campaignCard')
  card.replaceChildren()
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Campaign links' }), el('span', { class: 'badge neutral', text: 'Official accounts only' })))
  card.append(el('p', { class: 'small muted', text: 'These links are shown on the task page. Leave a field blank and save to disable that campaign group. Do not enter placeholder or unowned accounts.' }))
  const campaigns = data.campaigns
  const inputs = {
    xProfile: el('input', { type: 'url', placeholder: 'https://x.com/GokeToken', value: campaigns.xProfile || '', autocomplete: 'off', spellcheck: 'false' }),
    xPost: el('input', { type: 'url', placeholder: 'https://x.com/GokeToken/status/…', value: campaigns.xPost || '', autocomplete: 'off', spellcheck: 'false' }),
    telegram: el('input', { type: 'url', placeholder: 'https://t.me/GokeCommunity', value: campaigns.telegram || '', autocomplete: 'off', spellcheck: 'false' }),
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
        setNotice('Campaign links saved.', 'ok')
      })
    }
  })
  form.append(field('Official X profile URL', inputs.xProfile))
  form.append(field('Latest X post URL (like, repost and comment target)', inputs.xPost))
  form.append(field('Official Telegram group URL', inputs.telegram))
  form.append(field('Campaign hashtag for published X posts (without #)', inputs.hashtag))
  form.append(el('button', { class: 'btn gold block', type: 'submit', text: 'Save campaign links' }))
  card.append(form)
}

function renderRate() {
  const card = $('rateCard')
  card.replaceChildren()
  const rate = BigInt(data.rateWeiPer1000)
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Reward conversion' }), el('span', { class: `badge ${rate === 0n ? 'neutral' : 'ok'}`, text: rate === 0n ? 'Not set (0)' : `${formatEther(rate)} GOKE / 1,000` })))
  card.append(el('p', { class: 'small muted', text: 'Default is 0 GOKE per 1,000 points. This only updates displayed estimates and the payout CSV. No tokens are transferred automatically.' }))
  const input = el('input', { inputmode: 'decimal', placeholder: '0', value: rate === 0n ? '0' : formatEther(rate), autocomplete: 'off' })
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        await api('/api/admin/rate', { method: 'PATCH', body: { rate: input.value.trim() } })
        await load()
        setNotice('Reward conversion updated. No tokens were transferred.', 'ok')
      })
    }
  })
  form.append(field('GOKE per 1,000 points', input))
  form.append(el('button', { class: 'btn gold block', type: 'submit', text: 'Save conversion' }))
  card.append(form)
  card.append(el('p', { class: 'small muted', text: 'Example: at 2 GOKE per 1,000 points, a wallet with 250 points shows 0.5 GOKE as its estimated reward. Floor rounding is applied.' }))
  const points = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.points), 0n)
  const goke = data.wallets.reduce((sum, wallet) => sum + BigInt(wallet.gokeWei), 0n)
  card.append(el('div', { class: 'notice' }, `Tracked total: ${points.toLocaleString('en-US')} points → ${formatEther(goke)} GOKE at the current rate.`))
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
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Pending review' }), el('span', { class: `badge ${pending.length ? 'warn' : 'ok'}`, text: `${pending.length} waiting` })))
  if (!pending.length) {
    card.append(el('p', { class: 'small muted', text: 'No social submissions are waiting for review.' }))
    return
  }
  card.append(el('p', { class: 'small muted', text: 'Check the account and evidence before approving. Approval credits points immediately; rejection requires a reason. This is manual review, not automated X or Telegram verification.' }))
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
        wallet?.buyer ? el('span', { class: 'badge ok', text: 'Verified buyer' }) : el('span', { class: 'badge bad', text: 'Not a buyer' })
      )
    )
    item.append(headline)
    const meta = el('div', { class: 'review-meta' },
      el('span', { class: 'small muted' }, 'Wallet ', el('code', { text: task.wallet })),
      el('span', { class: 'small muted', text: `Handle @${task.handle}` }),
      el('span', { class: 'small muted', text: `Submitted ${utcTime(task.created_at)}` })
    )
    if (wallet?.risk?.length) {
      for (const risk of wallet.risk) meta.append(el('span', { class: 'badge warn', text: risk.replaceAll('_', ' ') }))
    }
    item.append(meta)
    if (task.evidence_url) {
      const href = /^https:\/\//.test(task.evidence_url) ? task.evidence_url : null
      const link = href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: task.evidence_url }) : document.createTextNode(task.evidence_url)
      item.append(evidenceBlock(task.platform === 'x' ? 'X post link' : 'Telegram link', link))
    }
    if (task.evidence_text) item.append(evidenceBlock('Submitted text', task.evidence_text))
    const reason = el('input', { placeholder: 'Reason required to reject', maxlength: 200, autocomplete: 'off' })
    const actions = el('div', { class: 'actions form-message' },
      el('button', {
        class: 'btn small ok', type: 'button', text: 'Approve & credit',
        onclick: () => {
          if (!window.confirm(`Approve “${definition?.title || task.type}” and credit ${definition?.reward ?? data.points.social} points to ${short(task.wallet)}?`)) return
          run(async () => {
            await api('/api/admin/review', { method: 'POST', body: { id: task.id, decision: 'approve', reason: '' } })
            await load()
            setNotice(`Approved “${definition?.title || task.type}”. Points credited.`, 'ok')
          })
        }
      }),
      el('button', {
        class: 'btn small danger', type: 'button', text: 'Reject',
        onclick: () => {
          if (!reason.value.trim()) { setNotice('Add a reason before rejecting a submission.', 'bad'); return }
          run(async () => {
            await api('/api/admin/review', { method: 'POST', body: { id: task.id, decision: 'reject', reason: reason.value.trim() } })
            await load()
            setNotice(`Rejected “${definition?.title || task.type}”.`, 'ok')
          })
        }
      })
    )
    item.append(field('Review reason (required to reject)', reason))
    item.append(actions)
    card.append(item)
  }
}

function renderWallets() {
  const card = $('walletListCard')
  card.replaceChildren()
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Wallets' }), el('span', { class: 'badge neutral', text: `${data.wallets.length} tracked` })))
  card.append(el('p', { class: 'small muted', text: 'Freezing blocks check-in, task submissions and approval credits for a wallet. Shared-network flags appear after more than five wallets use the same network within 24 hours and are risk signals, not proof of abuse.' }))
  if (!data.wallets.length) {
    card.append(el('p', { class: 'small muted', text: 'No wallets have signed in yet.' }))
    return
  }
  const rows = data.wallets.map(wallet => {
    const risk = el('div', { class: 'pill-row' })
    if (wallet.risk?.length) for (const item of wallet.risk) risk.append(el('span', { class: 'badge warn', text: item.replaceAll('_', ' ') }))
    else risk.append(el('span', { class: 'small muted', text: '—' }))
    const freeze = el('button', {
      class: `btn small ${wallet.frozen ? '' : 'danger'}`, type: 'button', text: wallet.frozen ? 'Unfreeze' : 'Freeze',
      onclick: () => {
        if (!wallet.frozen && !window.confirm(`Freeze ${short(wallet.wallet)}? This blocks rewards activity until unfrozen.`)) return
        run(async () => {
          await api('/api/admin/freeze', { method: 'POST', body: { wallet: wallet.wallet, frozen: !wallet.frozen } })
          await load()
          setNotice(wallet.frozen ? `Unfroze ${short(wallet.wallet)}.` : `Froze ${short(wallet.wallet)}.`, 'ok')
        })
      }
    })
    return el('tr', {},
      el('td', { class: 'wrap' }, el('code', { text: wallet.wallet })),
      el('td', {}, wallet.buyer ? el('span', { class: 'badge ok', text: 'Verified' }) : el('span', { class: 'badge warn', text: 'No purchase' })),
      el('td', { text: Number(wallet.points).toLocaleString('en-US') }),
      el('td', { text: wallet.streak }),
      el('td', { class: 'wrap' }, risk),
      el('td', { text: formatEther(wallet.gokeWei) }),
      el('td', {}, wallet.frozen ? el('span', { class: 'badge bad', text: 'Frozen' }) : el('span', { class: 'badge ok', text: 'Active' })),
      el('td', {}, freeze)
    )
  })
  const table = el('table', {},
    el('thead', {}, el('tr', {}, ['Wallet', 'Buyer', 'Points', 'Streak', 'Risk signals', 'Est. GOKE', 'Status', 'Action'].map(label => el('th', { text: label })))),
    el('tbody', {}, rows)
  )
  card.append(el('div', { class: 'table-wrap' }, table))
}

function renderHistory() {
  const box = $('historyList')
  box.replaceChildren()
  const reviewed = data.tasks.filter(task => task.status !== 'pending').slice(0, 50)
  if (!reviewed.length) {
    box.append(el('p', { class: 'small muted', text: 'No submissions have been reviewed yet.' }))
    return
  }
  const titles = new Map(data.catalog.map(task => [task.id, task.title]))
  const rows = reviewed.map(task => el('tr', {},
    el('td', { class: 'wrap' }, el('code', { text: task.wallet })),
    el('td', { text: titles.get(task.type) || task.type }),
    el('td', {}, task.status === 'approved' ? el('span', { class: 'badge ok', text: 'Approved' }) : el('span', { class: 'badge bad', text: 'Rejected' })),
    el('td', { text: task.handle ? `@${task.handle}` : '—' }),
    el('td', { class: 'wrap', text: task.reason || '—' }),
    el('td', { text: task.reviewed_at ? utcTime(task.reviewed_at) : '—' })
  ))
  box.append(el('div', { class: 'table-wrap' }, el('table', {},
    el('thead', {}, el('tr', {}, ['Wallet', 'Task', 'Decision', 'Handle', 'Reason', 'Reviewed'].map(label => el('th', { text: label })))),
    el('tbody', {}, rows)
  )))
}

function render() {
  $('loginPanel').hidden = true
  $('adminPanel').hidden = false
  renderOverview()
  renderCampaigns()
  renderRate()
  renderReview()
  renderWallets()
  renderHistory()
}

$('loginForm').onsubmit = event => {
  event.preventDefault()
  const password = $('password').value
  run(async () => {
    await signIn(password)
    $('password').value = ''
  })
}
$('logout').onclick = () => signOut('Signed out.')
$('export').onclick = () => run(exportCsv)

if (token) {
  load().catch(error => {
    if (error.status === 401 || error.status === 503) {
      token = ''
      sessionStorage.removeItem(TOKEN_KEY)
      showLogin(errorText(error))
    } else setNotice(errorText(error), 'bad')
  })
} else {
  showLogin()
}
