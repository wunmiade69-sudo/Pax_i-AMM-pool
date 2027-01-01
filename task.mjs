import { BrowserProvider, formatEther } from 'ethers'
import { $, el, errorText, field, haptic, short, utcTime } from './ui.mjs'

const SESSION_KEY = 'goke_task_session'
let token = sessionStorage.getItem(SESSION_KEY) || ''
let signer = null
let busy = false
let openTask = null
let lastPoints = null
let renderSeq = 0
let state = { catalog: [], campaigns: {}, points: { checkin: 10, social: 50, streak: 100 }, wallet: null }

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let response
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('The rewards service is temporarily unavailable. Please try again.')
  }
  let data = null
  try { data = await response.json() } catch {}
  if (!response.ok) {
    const error = new Error(data?.error || `Something went wrong (${response.status}). Please try again.`)
    error.status = response.status
    throw error
  }
  return data
}

function setNotice(text, tone = '') {
  const node = $('notice')
  node.hidden = !text
  node.textContent = text || ''
  node.className = `notice${tone ? ' ' + tone : ''}`
}

async function load() {
  const data = await api('/api/tasks', { auth: true })
  if (!data.wallet && token) {
    token = ''
    sessionStorage.removeItem(SESSION_KEY)
  }
  state = { catalog: data.catalog, campaigns: data.campaigns, points: data.points, wallet: data.wallet }
  render()
}

async function run(task) {
  if (busy) return
  busy = true
  setNotice('')
  const version = renderSeq
  const controls = [...document.querySelectorAll('main button, main input, main select, main textarea')]
  controls.forEach(node => { node.disabled = true })
  try { await task() }
  catch (error) { setNotice(errorText(error), 'bad') }
  finally {
    busy = false
    controls.forEach(node => { if (node.isConnected) node.disabled = false })
    if (renderSeq === version) render()
  }
}

async function connectAndSign() {
  if (!signer) {
    const eth = window.ethereum
    if (!eth) throw new Error('Use a wallet-enabled browser or install MetaMask to sign in.')
    await eth.request({ method: 'eth_requestAccounts' })
    const provider = new BrowserProvider(eth)
    signer = await provider.getSigner()
    eth.on?.('accountsChanged', () => {
      token = ''
      sessionStorage.removeItem(SESSION_KEY)
      location.reload()
    })
  }
  const address = await signer.getAddress()
  const request = await api('/api/nonce', { method: 'POST', body: { wallet: address }, auth: false })
  const signature = await signer.signMessage(request.message)
  const session = await api('/api/session', { method: 'POST', body: { wallet: address, signature }, auth: false })
  token = session.token
  sessionStorage.setItem(SESSION_KEY, token)
  await load()
  haptic(10)
  setNotice(`Signed in as ${short(session.wallet, 6, 4)}.`, 'ok')
}

function conversionText(view) {
  const rate = BigInt(view.rateWeiPer1000)
  if (rate === 0n) return 'Reward conversion is currently 0: 1,000 points equals 0 GOKE.'
  return `1,000 points = ${formatEther(rate)} GOKE (estimate only).`
}

function renderPoints() {
  const card = $('pointsCard')
  card.replaceChildren()
  const view = state.wallet
  if (!view) {
    card.append(
      el('div', { class: 'points-main' },
        el('div', {}, el('span', { class: 'points-label', text: 'Your points' }), el('b', { class: 'points-value', text: '—' })),
        el('span', { class: 'badge neutral', text: 'Not signed in' })),
      el('p', { class: 'small muted points-hint', text: 'Sign in with the wallet you used to buy GOKE.' }),
      el('button', {
        class: 'btn gold block points-cta', type: 'button', text: signer ? 'Sign in with wallet' : 'Connect wallet',
        onclick: () => run(connectAndSign)
      })
    )
    lastPoints = null
    return
  }
  const points = Number(view.points)
  const bump = lastPoints !== null && lastPoints !== points
  lastPoints = points
  const badge = view.frozen
    ? el('span', { class: 'badge warn', text: 'Under review' })
    : view.buyer
      ? el('span', { class: 'badge ok', text: 'Verified buyer' })
      : el('span', { class: 'badge warn', text: 'Purchase not verified' })
  const value = el('b', { class: `points-value${bump ? ' bump' : ''}`, text: points.toLocaleString('en-US') })
  const account = el('span', { class: 'points-account' },
    el('code', { text: short(view.wallet, 6, 4), title: view.wallet }),
    el('button', {
      class: 'btn small', type: 'button', text: 'Sign out',
      onclick: () => run(async () => {
        token = ''
        signer = null
        sessionStorage.removeItem(SESSION_KEY)
        openTask = null
        await load()
        haptic(8)
        setNotice('Signed out.', 'ok')
      })
    }))
  card.append(
    el('div', { class: 'points-main' },
      el('div', {}, el('span', { class: 'points-label', text: 'Your points' }), value),
      badge),
    el('div', { class: 'points-meta' },
      el('span', {}, 'Day streak ', el('b', { text: view.streak })),
      el('span', {}, 'Est. GOKE ', el('b', { text: formatEther(view.gokeWei) })),
      account),
    el('p', { class: 'small muted points-hint', text: conversionText(view) })
  )
  if (view.frozen) card.append(el('p', { class: 'notice warn', text: 'This wallet is under review. Check-in and tasks are paused while the Goke team reviews it.' }))
  else if (view.risk?.length) card.append(el('p', { class: 'notice', text: 'This wallet will be reviewed by the Goke team for network activity.' }))
  if (!view.buyer && !view.frozen) card.append(el('p', { class: 'notice warn', text: 'Verify your presale purchase below to access tasks.' }))
}

function renderEligibility() {
  const card = $('eligibilityCard')
  card.replaceChildren()
  const view = state.wallet
  const tag = view ? el('span', { class: `badge ${view.buyer ? 'ok' : 'warn'}`, text: view.buyer ? 'Verified' : 'Not verified' }) : el('span', { class: 'badge neutral', text: 'Sign in' })
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Buyer check' }), tag))
  if (!view) {
    card.append(el('p', { class: 'small muted', text: 'Sign in to check your presale purchase.' }))
    return
  }
  if (view.buyer) {
    const link = el('a', { href: `https://bscscan.com/tx/${view.purchaseTx}`, target: '_blank', rel: 'noopener noreferrer', text: `${short(view.purchaseTx, 10, 6)} ↗` })
    card.append(el('p', { class: 'small' }, 'Confirmed presale purchase: ', link))
    return
  }
  card.append(el('p', { class: 'small muted', text: 'Task access is available to confirmed GOKE presale buyers. Paste your purchase transaction hash below; a token approval is not a purchase.' }))
  const input = el('input', { id: 'verifyHash', placeholder: '0x…', autocomplete: 'off', spellcheck: 'false' })
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        await api('/api/buyer/verify', { method: 'POST', body: { hash: input.value.trim() } })
        await load()
        haptic(14)
        setNotice('Purchase verified. Tasks are now available.', 'ok')
      })
    }
  }, field('Purchase transaction hash', input), el('button', { class: 'btn gold block', type: 'submit', text: 'Verify purchase' }))
  card.append(form)
}

function renderDaily() {
  const card = $('dailyCard')
  card.replaceChildren()
  const view = state.wallet
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Daily check-in' }), el('span', { class: 'badge warn', text: `+${state.points.checkin} pts` })))
  card.append(el('p', { class: 'small muted', text: `Once per UTC day. Every 7th day in a row adds +${state.points.streak}.` }))
  if (view && !view.buyer) {
    card.append(el('p', { class: 'small muted', text: 'Available after your purchase is verified.' }))
  } else if (view?.frozen) {
    card.append(el('p', { class: 'small muted', text: 'Paused while this wallet is under review.' }))
  } else if (view?.checkedInToday) {
    card.append(el('p', { class: 'small muted', text: `Checked in today. Streak: ${view.streak} day${view.streak === 1 ? '' : 's'}.` }))
  } else if (view) {
    const remaining = 7 - (view.streak % 7)
    card.append(el('p', { class: 'small muted', text: view.streak ? `Check in today. ${remaining} more day${remaining === 1 ? '' : 's'} to the +${state.points.streak} bonus.` : 'Check in today to start a streak.' }))
  }
  const disabled = !view || !view.buyer || view.frozen || view.checkedInToday
  const label = !view ? 'Sign in to check in' : view.frozen ? 'Wallet under review' : !view.buyer ? 'Purchase verification required' : view.checkedInToday ? 'Checked in today' : `Check in · +${state.points.checkin} points`
  card.append(el('button', {
    class: 'btn gold block', type: 'button', text: label, disabled,
    onclick: () => run(async () => {
      const result = await api('/api/checkin', { method: 'POST', body: {} })
      await load()
      haptic(result.bonus ? [16, 35, 24] : 14)
      setNotice(result.bonus ? `Checked in: +${result.awarded} points, including the +${result.bonus} streak bonus.` : `Checked in: +${result.awarded} points.`, 'ok')
    })
  }))
}

function statusMeta(task) {
  if (!task) return null
  if (task.status === 'pending') return { text: 'In review', tone: 'warn' }
  if (task.status === 'approved') return { text: `Approved · +${task.reward} pts`, tone: 'ok' }
  return { text: 'Not approved', tone: 'bad' }
}

function renderSocial() {
  const container = $('taskList')
  container.replaceChildren()
  $('socialReward').textContent = `+${state.points.social} pts each`
  const view = state.wallet
  const existingByType = new Map((view?.tasks || []).map(task => [task.type, task]))
  if (!view) {
    container.append(el('p', { class: 'notice', text: 'Sign in to submit tasks.' }))
  } else if (!view.buyer) {
    container.append(el('p', { class: 'notice warn', text: 'Tasks are available after your purchase is verified.' }))
  } else if (view.frozen) {
    container.append(el('p', { class: 'notice warn', text: 'Tasks are paused while this wallet is under review.' }))
  }
  for (const task of state.catalog) {
    const existing = existingByType.get(task.id)
    const status = statusMeta(existing)
    const details = el('details', {
      class: `task-item${existing?.status === 'approved' ? ' done' : existing?.status === 'rejected' ? ' rejected' : ''}`,
      open: openTask === task.id
    })
    details.addEventListener('toggle', () => {
      if (details.open) openTask = task.id
      else if (openTask === task.id) openTask = null
    })
    const tags = el('span', { class: 'task-tags' })
    if (status) tags.append(el('span', { class: `badge ${status.tone}`, text: status.text }))
    tags.append(el('span', { class: 'badge warn', text: `+${task.reward} pts` }))
    details.append(el('summary', { class: 'task-summary' },
      el('span', { class: 'task-title', text: task.title }),
      el('span', { class: 'task-summary-side' },
        tags,
        el('span', { class: 'task-chevron', 'aria-hidden': 'true', text: '▾' }))))

    const body = el('div', { class: 'task-body' })
    body.append(el('p', { class: 'small muted', text: task.instruction }))
    if (task.available && task.url) {
      const label = task.target === 'xProfile' ? 'Open X profile ↗' : task.target === 'xPost' ? 'Open X post ↗' : 'Open Telegram ↗'
      body.append(el('p', { class: 'small' }, el('a', { href: task.url, target: '_blank', rel: 'noopener noreferrer', text: label })))
    } else {
      body.append(el('p', { class: 'small muted', text: 'Official link will be added when announced.' }))
    }
    if (existing) {
      const statusRow = el('div', { class: 'task-status' }, el('span', { class: `badge ${status.tone}`, text: status.text }))
      if (existing.reason) statusRow.append(el('span', { class: 'small muted', text: `Note: ${existing.reason}` }))
      if (existing.created_at) statusRow.append(el('span', { class: 'small muted', text: `Submitted ${utcTime(existing.created_at)}` }))
      body.append(statusRow)
    }
    const locked = existing && (existing.status === 'pending' || existing.status === 'approved')
    const disabled = !view || !view.buyer || view.frozen || !task.available || locked
    const handle = el('input', { placeholder: task.platform === 'x' ? '@username' : '@telegram_username', autocomplete: 'off', spellcheck: 'false', maxlength: task.platform === 'x' ? 16 : 33, value: existing?.handle || '' })
    const handleLabel = task.platform === 'x' ? 'X username' : 'Telegram username'
    let urlInput, textInput
    if (task.field === 'url') {
      urlInput = el('input', {
        type: 'url', autocomplete: 'off', spellcheck: 'false',
        placeholder: task.platform === 'x' ? 'https://x.com/username/status/…' : 'https://t.me/…',
        value: existing?.evidence_url || ''
      })
    }
    if (task.field === 'text' || task.id === 'x-comment' || task.id === 'x-post') {
      const tag = state.campaigns.hashtag ? ` (include #${state.campaigns.hashtag})` : ''
      textInput = el('textarea', {
        maxlength: 280, placeholder: task.id === 'x-comment' ? 'Write the comment you posted' : `Text of your published post${tag}`,
      })
      textInput.value = existing?.evidence_text || ''
    }
    const form = el('form', {
      onsubmit: event => {
        event.preventDefault()
        const body = { type: task.id, handle: handle.value.trim() }
        if (urlInput) body.url = urlInput.value.trim()
        if (textInput) body.text = textInput.value.trim()
        run(async () => {
          await api('/api/task', { method: 'POST', body })
          openTask = null
          await load()
          haptic(12)
          setNotice(`Submitted “${task.title}” for review. Points are added once approved.`, 'ok')
        })
      }
    })
    form.append(field(handleLabel, handle))
    if (urlInput) form.append(field(task.platform === 'x' ? 'Published X post link' : 'Telegram message link', urlInput))
    if (textInput) {
      const label = task.id === 'x-comment' ? 'Your comment' : task.id === 'x-post' ? `Post text${state.campaigns.hashtag ? ` (must include #${state.campaigns.hashtag})` : ' (optional)'}` : 'Text'
      form.append(field(label, textInput))
    }
    const buttonLabel = locked ? (existing.status === 'pending' ? 'In review' : 'Approved') : existing?.status === 'rejected' ? 'Submit again for review' : 'Submit for review'
    form.append(el('button', { class: 'btn block', type: 'submit', text: buttonLabel, disabled }))
    body.append(form)
    details.append(body)
    container.append(details)
  }
}

function render() {
  renderSeq++
  renderPoints()
  renderEligibility()
  renderDaily()
  renderSocial()
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && token && !busy) load().catch(error => setNotice(errorText(error), 'bad'))
})

render()
load().catch(error => setNotice(errorText(error), 'bad'))
