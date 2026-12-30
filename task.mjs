import { BrowserProvider, formatEther } from 'ethers'
import { $, el, errorText, field, short, utcTime } from './ui.mjs'

const SESSION_KEY = 'goke_task_session'
let token = sessionStorage.getItem(SESSION_KEY) || ''
let signer = null
let busy = false
let state = { catalog: [], campaigns: {}, points: { checkin: 10, social: 50, streak: 100 }, wallet: null }

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let response
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('Cannot reach the rewards server. Start the local site server and try again.')
  }
  let data = null
  try { data = await response.json() } catch {}
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status}).`)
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
  const controls = [...document.querySelectorAll('main button, main input, main select, main textarea')]
  controls.forEach(node => { node.disabled = true })
  try { await task() }
  catch (error) { setNotice(errorText(error), 'bad') }
  finally {
    busy = false
    controls.forEach(node => { node.disabled = false })
    render()
  }
}

async function connectAndSign() {
  if (!signer) {
    const eth = window.ethereum
    if (!eth) throw new Error('Open this page in a wallet browser or install MetaMask to sign in.')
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
  setNotice(`Signed in as ${short(session.wallet, 6, 4)}.`, 'ok')
}

function conversionText(view) {
  const rate = BigInt(view.rateWeiPer1000)
  if (rate === 0n) return 'Conversion is not set: 1,000 points currently equals 0 GOKE.'
  return `1,000 points = ${formatEther(rate)} GOKE.`
}

function renderWallet() {
  const card = $('walletCard')
  card.replaceChildren()
  const view = state.wallet
  const tag = view ? el('span', { class: `badge ${view.buyer ? 'ok' : 'warn'}`, text: view.buyer ? 'Verified buyer' : 'Not a buyer' }) : el('span', { class: 'badge neutral', text: 'Not signed in' })
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Wallet' }), tag))
  if (!view) {
    card.append(el('p', { class: 'small muted', text: 'Connect the wallet you used for the GOKE presale. Signing proves wallet control, is free, and does not send a transaction.' }))
    card.append(el('button', { class: 'btn gold block', type: 'button', text: signer ? 'Sign in with wallet' : 'Connect wallet', onclick: () => run(connectAndSign) }))
    return
  }
  card.append(el('div', { class: 'addr' }, el('code', { text: view.wallet })))
  card.append(el('div', { class: 'summary-grid' },
    el('div', { class: 'stat' }, el('small', { text: 'Points' }), el('b', { text: Number(view.points).toLocaleString('en-US') })),
    el('div', { class: 'stat' }, el('small', { text: 'Day streak' }), el('b', { text: view.streak })),
    el('div', { class: 'stat' }, el('small', { text: 'Est. GOKE' }), el('b', { text: formatEther(view.gokeWei) }))
  ))
  card.append(el('p', { class: 'small muted', text: conversionText(view) }))
  if (view.frozen) card.append(el('p', { class: 'notice bad', text: 'This wallet is frozen for review. Check-in and task submissions are blocked until an admin unfreezes it.' }))
  if (view.risk?.length) card.append(el('p', { class: 'notice', text: 'Review signal: shared network. This is a risk indicator for admin review, not proof of abuse.' }))
  card.append(el('button', {
    class: 'btn small', type: 'button', text: 'Sign out',
    onclick: () => run(async () => {
      token = ''
      signer = null
      sessionStorage.removeItem(SESSION_KEY)
      await load()
      setNotice('Signed out.', 'ok')
    })
  }))
}

function renderEligibility() {
  const card = $('eligibilityCard')
  card.replaceChildren()
  const view = state.wallet
  const tag = view ? el('span', { class: `badge ${view.buyer ? 'ok' : 'warn'}`, text: view.buyer ? 'Eligible' : 'Locked' }) : el('span', { class: 'badge neutral', text: 'Sign in required' })
  card.append(el('div', { class: 'card-head' }, el('h2', { text: 'Buyer check' }), tag))
  if (!view) {
    card.append(el('p', { class: 'small muted', text: 'Connect and sign in to check whether this wallet has a confirmed GOKE presale purchase.' }))
    return
  }
  if (view.buyer) {
    card.append(el('p', { class: 'small', text: 'This wallet is verified as a GOKE presale buyer. Daily check-in and social tasks are unlocked.' }))
    const link = el('a', { href: `https://bscscan.com/tx/${view.purchaseTx}`, target: '_blank', rel: 'noopener noreferrer', text: `${short(view.purchaseTx, 10, 6)} ↗` })
    card.append(el('p', { class: 'small muted' }, 'Verified purchase transaction: ', link))
    return
  }
  card.append(el('p', { class: 'notice warn', text: 'This wallet has no verified GOKE presale purchase. Only confirmed buyers can check in or submit social tasks.' }))
  card.append(el('p', { class: 'small muted', text: 'Paste the transaction hash of your confirmed presale purchase, not the USDC approval. You can find it on the Presale page under “Find a purchase receipt”.' }))
  const input = el('input', { id: 'verifyHash', placeholder: '0x…', autocomplete: 'off', spellcheck: 'false' })
  const form = el('form', {
    onsubmit: event => {
      event.preventDefault()
      run(async () => {
        await api('/api/buyer/verify', { method: 'POST', body: { hash: input.value.trim() } })
        await load()
        setNotice('Purchase verified. Daily check-in and social tasks are unlocked.', 'ok')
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
  card.append(el('p', { class: 'small muted', text: `Check in once per calendar day (UTC). Every seventh consecutive day adds a +${state.points.streak} point streak bonus. Points are credited immediately.` }))
  if (!view) {
    card.append(el('p', { class: 'small muted', text: 'Sign in with a verified buyer wallet to check in.' }))
  } else if (!view.buyer) {
    card.append(el('p', { class: 'small muted', text: 'Locked — verify a confirmed GOKE presale purchase above first.' }))
  } else if (view.frozen) {
    card.append(el('p', { class: 'small muted', text: 'Locked — this wallet is frozen for review.' }))
  } else if (view.checkedInToday) {
    card.append(el('p', { class: 'small muted', text: `Checked in today. Current streak: ${view.streak} day${view.streak === 1 ? '' : 's'}.` }))
  } else {
    const remaining = 7 - (view.streak % 7)
    card.append(el('p', { class: 'small muted', text: view.streak ? `${remaining} more consecutive day${remaining === 1 ? '' : 's'} until the next +${state.points.streak} streak bonus.` : 'Check in today to start a streak.' }))
  }
  const disabled = !view || !view.buyer || view.frozen || view.checkedInToday
  const label = !view ? 'Sign in to check in' : view.frozen ? 'Wallet frozen' : !view.buyer ? 'Locked — buyers only' : view.checkedInToday ? 'Checked in today' : `Check in · +${state.points.checkin} points`
  card.append(el('button', {
    class: 'btn gold block', type: 'button', text: label, disabled,
    onclick: () => run(async () => {
      const result = await api('/api/checkin', { method: 'POST', body: {} })
      await load()
      setNotice(result.bonus ? `Checked in: +${result.awarded} points, including the +${result.bonus} seven-day streak bonus.` : `Checked in: +${result.awarded} points.`, 'ok')
    })
  }))
}

function statusMeta(task, view) {
  if (!task) return null
  if (task.status === 'pending') return { text: 'Under review', tone: 'warn' }
  if (task.status === 'approved') return { text: `Approved · +${task.reward} points credited`, tone: 'ok' }
  return { text: 'Rejected', tone: 'bad' }
}

function renderSocial() {
  const container = $('taskList')
  container.replaceChildren()
  const view = state.wallet
  const existingByType = new Map((view?.tasks || []).map(task => [task.type, task]))
  if (!view) {
    container.append(el('p', { class: 'notice', text: 'Sign in with a verified presale buyer wallet to submit tasks.' }))
  } else if (!view.buyer) {
    container.append(el('p', { class: 'notice warn', text: 'Tasks are locked until this wallet is verified as a GOKE presale buyer.' }))
  } else if (view.frozen) {
    container.append(el('p', { class: 'notice bad', text: 'Tasks are locked while this wallet is frozen for review.' }))
  }
  for (const task of state.catalog) {
    const existing = existingByType.get(task.id)
    const status = statusMeta(existing, view)
    const item = el('div', { class: `task-item${existing?.status === 'approved' ? ' done' : existing?.status === 'rejected' ? ' rejected' : ''}` })
    const head = el('div', { class: 'task-head' }, el('h3', { text: task.title }), el('span', { class: 'badge warn', text: `+${task.reward} pts` }))
    item.append(head)
    item.append(el('p', { class: 'small muted', text: task.instruction }))
    if (task.available && task.url) {
      const label = task.target === 'xProfile' ? 'Open X profile ↗' : task.target === 'xPost' ? 'Open X post ↗' : 'Open Telegram ↗'
      item.append(el('p', { class: 'small' }, el('a', { href: task.url, target: '_blank', rel: 'noopener noreferrer', text: label })))
    } else {
      item.append(el('p', { class: 'small muted', text: 'Not available yet — the admin has not configured the official campaign link.' }))
    }
    if (existing) {
      const statusRow = el('div', { class: 'task-status' }, el('span', { class: `badge ${status.tone}`, text: status.text }))
      if (existing.reason) statusRow.append(el('span', { class: 'small muted', text: `Review note: ${existing.reason}` }))
      if (existing.created_at) statusRow.append(el('span', { class: 'small muted', text: `Submitted ${utcTime(existing.created_at)}` }))
      item.append(statusRow)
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
          await load()
          setNotice(`Submitted “${task.title}” for admin review. Points will be credited only if approved.`, 'ok')
        })
      }
    })
    form.append(field(handleLabel, handle))
    if (urlInput) form.append(field(task.platform === 'x' ? 'Published X post link' : 'Telegram message link', urlInput))
    if (textInput) {
      const label = task.id === 'x-comment' ? 'Your comment' : task.id === 'x-post' ? `Post text${state.campaigns.hashtag ? ` (must include #${state.campaigns.hashtag})` : ' (optional)'}` : 'Text'
      form.append(field(label, textInput))
    }
    const buttonLabel = locked ? (existing.status === 'pending' ? 'Under review' : 'Approved') : existing?.status === 'rejected' ? 'Resubmit for review' : 'Submit for review'
    form.append(el('button', { class: 'btn block', type: 'submit', text: buttonLabel, disabled }))
    item.append(form)
    container.append(item)
  }
}

function render() {
  renderWallet()
  renderEligibility()
  renderDaily()
  renderSocial()
}

render()
load().catch(error => setNotice(errorText(error), 'bad'))
