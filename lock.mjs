import { BrowserProvider, Contract, Interface, JsonRpcProvider, ZeroAddress, formatEther, parseEther } from 'ethers'
import { saleAddress, saleAbi, lockAddress } from './sale-config.mjs'
import { $, el, errorText, haptic, short, utcTime } from './ui.mjs'

const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com', 56, { staticNetwork: true })
const factory = '0xca143ce32fe78f1f7019d7d551a6402fc5350c73'
const pairs = {
  USDC: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
  USDT: '0x55d398326f99059ff775485246999027b3197955',
  BNB: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  CAKE: '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82',
  ETH: '0x2170ed0880ac9a755fd29b2688956bd959f933f8',
  BTCB: '0x7130d2a12b9bcbfae4f2634d864a1ee1ce3eadc9'
}
const ercAbi = [
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)'
]
const factoryAbi = ['function getPair(address,address) view returns(address)']
const lockAbi = [
  'function lock(address pair,uint256 amount,uint64 unlockAt) returns(uint256)',
  'function getLock(uint256 id) view returns (tuple(address pair, address owner, uint128 amount, uint64 unlockAt))',
  'function withdraw(uint256 id)',
  'event Locked(uint256 indexed id,address indexed pair,address indexed owner,uint256 amount,uint64 unlockAt)',
  'event Withdrawn(uint256 indexed id)'
]
const lockInterface = new Interface(lockAbi)
const MAX_UINT64 = (1n << 64n) - 1n

let token
let signer
let symbol = 'USDC'
let pair = null
let wallet
let order
let tab = 'create'

function setStatus(text, hash = '') {
  $('status').textContent = text
  if (hash) {
    $('tx').href = `https://bscscan.com/tx/${hash}`
    $('tx').hidden = false
  }
}

function updateUnlockPreview() {
  const value = $('term').value
  if (value === 'permanent') {
    $('unlockPreview').textContent = 'Permanent lock — no unlock date and no withdrawal.'
    return
  }
  const days = Number(value)
  const when = new Date((Math.floor(Date.now() / 1000) + days * 86400) * 1000)
  $('unlockPreview').textContent = `Approximate unlock: ${utcTime(when.getTime())} (at least ${days} days from the locking block).`
}

function updatePairLine() {
  const link = $('pairLink')
  const label = $('pairText')
  if (pair) {
    link.href = `https://bscscan.com/address/${pair}`
    link.hidden = false
    label.textContent = short(pair, 8, 6)
  } else {
    link.hidden = true
    label.textContent = !lockAddress ? 'Lock contract not configured' : !saleAddress || !token ? 'Pool token unavailable' : `No GOKE/${symbol} pool found yet`
  }
}

async function refresh() {
  pair = null
  wallet = undefined
  const provider = signer?.provider ?? rpc
  if (token) {
    const registry = new Contract(factory, factoryAbi, provider)
    const found = await registry.getPair(token, pairs[symbol])
    pair = BigInt(found) ? found : null
  }
  updatePairLine()
  const owner = signer?.address
  if (!owner) {
    $('wallet').textContent = 'Not connected'
    preview()
    return
  }
  if (pair && token) {
    const lp = new Contract(pair, ercAbi, provider)
    const [balance, allowance] = await Promise.all([lp.balanceOf(owner), lp.allowance(owner, lockAddress)])
    wallet = { balance, allowance }
  } else {
    wallet = { balance: 0n, allowance: 0n }
  }
  $('wallet').textContent = short(owner, 6, 4)
  preview()
}

function preview() {
  order = undefined
  updateUnlockPreview()
  const action = $('action')
  action.disabled = true
  if (!lockAddress) {
    action.textContent = 'Lock contract not configured'
    $('quote').textContent = 'Deploy GokeLiquidityLock and set VITE_GOKE_LOCK, then rebuild the site.'
    $('balance').textContent = 'LP tokens to lock'
    return
  }
  if (!saleAddress) {
    action.textContent = 'Pool token unavailable'
    $('quote').textContent = 'Set VITE_GOKE_PRESALE so the page can resolve the GOKE token and its PancakeSwap pairs.'
    return
  }
  if (!token) {
    action.textContent = 'Pool token unavailable'
    $('quote').textContent = 'The GOKE token could not be read from the presale contract. Check the RPC connection and configuration.'
    return
  }
  if (!signer) {
    action.textContent = 'Connect wallet'
    action.disabled = false
    $('balance').textContent = 'LP tokens to lock'
    $('quote').textContent = 'Connect a BSC wallet to view your LP balance and lock tokens.'
    return
  }
  if (!wallet) {
    action.textContent = 'Refresh balances'
    return
  }
  if (!pair) {
    action.textContent = 'No pool found'
    $('balance').textContent = 'LP tokens to lock'
    $('quote').textContent = `There is no PancakeSwap V2 GOKE/${symbol} pair yet. Add liquidity first.`
    return
  }
  $('balance').textContent = `Available: ${formatEther(wallet.balance)} LP`
  const raw = $('amount').value.trim()
  if (!raw) {
    action.textContent = 'Enter an LP amount'
    $('quote').textContent = 'Enter the amount of LP tokens to lock.'
    return
  }
  let amount
  try {
    amount = parseEther(raw)
  } catch {
    action.textContent = 'Enter a valid LP amount'
    $('quote').textContent = 'Use a decimal amount with up to 18 places.'
    return
  }
  if (amount <= 0n) {
    action.textContent = 'Enter an LP amount'
    $('quote').textContent = 'Enter an amount greater than zero.'
    return
  }
  if (amount > wallet.balance) {
    action.textContent = 'Insufficient LP balance'
    $('quote').textContent = `Your wallet holds ${formatEther(wallet.balance)} LP for this pair.`
    return
  }
  if (amount > (1n << 128n) - 1n) {
    action.textContent = 'Amount too large'
    $('quote').textContent = 'Enter a smaller LP amount.'
    return
  }
  const term = $('term').value
  if (wallet.allowance < amount) {
    action.textContent = `Approve ${formatEther(amount)} LP`
    $('quote').textContent = 'First approve the lock contract to transfer this LP amount. Approval does not lock tokens yet.'
  } else {
    action.textContent = term === 'permanent' ? 'Lock permanently' : 'Lock LP tokens'
    $('quote').textContent = term === 'permanent'
      ? 'Permanent lock: these LP tokens can never be withdrawn by anyone.'
      : 'The unlock timestamp is fixed when your lock transaction confirms. Only you can withdraw after that time.'
  }
  action.disabled = false
  order = { amount, term }
}

async function connect() {
  const eth = window.ethereum
  if (!eth) throw new Error('Open this page in a wallet browser or install MetaMask.')
  await eth.request({ method: 'eth_requestAccounts' })
  if (BigInt(await eth.request({ method: 'eth_chainId' })) !== 56n) {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x38' }] })
  }
  const provider = new BrowserProvider(eth)
  if ((await provider.getNetwork()).chainId !== 56n) throw new Error('Switch to BNB Smart Chain.')
  signer = await provider.getSigner()
  for (const event of ['accountsChanged', 'chainChanged']) eth.on?.(event, () => location.reload())
  await refresh()
}

async function transactLock() {
  if (!lockAddress || !saleAddress || !token) return
  if (!signer) return connect()
  if (!order || !pair) return
  if ((await signer.provider.getNetwork()).chainId !== 56n) throw new Error('Switch to BNB Smart Chain.')
  const { amount, term } = order
  if (amount > wallet.balance) throw new Error('LP balance changed. Refresh and try again.')
  if (wallet.allowance < amount) {
    const lp = new Contract(pair, ercAbi, signer)
    await lp.approve.staticCall(lockAddress, amount)
    const tx = await lp.approve(lockAddress, amount)
    $('tx').href = `https://bscscan.com/tx/${tx.hash}`
    $('tx').hidden = false
    setStatus('Approving LP tokens…')
    await tx.wait()
    haptic(10)
    setStatus('Approval confirmed. Review the amount and term, then lock your LP tokens.')
    await refresh()
    return
  }
  const block = await signer.provider.getBlock('latest')
  const unlockAt = term === 'permanent' ? MAX_UINT64 : BigInt(block.timestamp + Number(term) * 86400)
  const vault = new Contract(lockAddress, lockAbi, signer)
  await vault.lock.staticCall(pair, amount, unlockAt)
  const tx = await vault.lock(pair, amount, unlockAt)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  setStatus('Review the lock transaction in your wallet, then wait for confirmation.')
  const receipt = await tx.wait()
  haptic([16, 35, 24])
  let id = null
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== lockAddress.toLowerCase()) continue
    try {
      const parsed = lockInterface.parseLog(log)
      if (parsed?.name === 'Locked') id = parsed.args.id
    } catch {}
  }
  $('amount').value = ''
  await refresh()
  if (id !== null) {
    switchTab('withdraw', false)
    $('lockId').value = id.toString()
    await lookup(id)
    setStatus(`Locked successfully as lock #${id}. Save this ID to withdraw after the unlock date.`, receipt.hash)
  } else {
    setStatus('Lock confirmed. Save the transaction hash and look up your lock ID.', receipt.hash)
  }
}

async function lookup(arg) {
  const result = $('lockResult')
  result.replaceChildren()
  if (!lockAddress) throw new Error('The lock contract is not configured yet.')
  const raw = String(arg ?? $('lockId').value).trim()
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) throw new Error('Enter a positive lock ID.')
  const id = BigInt(raw)
  const provider = signer?.provider ?? rpc
  const vault = new Contract(lockAddress, lockAbi, provider)
  const [record, block] = await Promise.all([vault.getLock(id), provider.getBlock('latest')])
  if (record.amount === 0n || record.owner.toLowerCase() === ZeroAddress.toLowerCase()) {
    result.append(el('p', { class: 'notice', text: `No active lock exists for ID ${raw}. It may never have existed or may already have been withdrawn.` }))
    return
  }
  const permanent = record.unlockAt === MAX_UINT64
  const unlocked = !permanent && BigInt(block.timestamp) >= record.unlockAt
  const fact = (label, value) => el('div', { class: 'row' }, el('b', { text: label }), el('output', {}, value))
  result.append(fact('Owner', el('code', { text: record.owner })))
  result.append(fact('LP token', el('a', { href: `https://bscscan.com/address/${record.pair}`, target: '_blank', rel: 'noopener noreferrer', text: `${short(record.pair, 8, 6)} ↗` })))
  result.append(fact('Amount locked', `${formatEther(record.amount)} LP`))
  result.append(fact('Unlock', permanent ? 'Permanent — never withdrawable' : utcTime(Number(record.unlockAt) * 1000)))
  result.append(fact('Status', permanent
    ? el('span', { class: 'badge neutral', text: 'Permanent' })
    : unlocked ? el('span', { class: 'badge ok', text: 'Unlocked' }) : el('span', { class: 'badge warn', text: 'Locked' })))
  if (permanent) {
    result.append(el('p', { class: 'small muted', text: 'This lock is permanent. It cannot be withdrawn by the owner or an admin.' }))
    return
  }
  if (!unlocked) {
    result.append(el('p', { class: 'small muted', text: `Withdrawal opens ${utcTime(Number(record.unlockAt) * 1000)}. Only the owner can withdraw then.` }))
    return
  }
  if (!signer) {
    result.append(el('button', {
      class: 'btn gold block', type: 'button', text: 'Connect owner wallet to withdraw',
      onclick: () => run(async () => {
        await connect()
        await lookup(raw)
      })
    }))
    return
  }
  if (record.owner.toLowerCase() !== signer.address.toLowerCase()) {
    result.append(el('p', { class: 'small muted', text: `Connected wallet ${short(signer.address, 6, 4)} is not the lock owner. Switch to the owner wallet to withdraw.` }))
    return
  }
  result.append(el('button', {
    class: 'btn gold block', type: 'button', text: `Withdraw ${formatEther(record.amount)} LP`,
    onclick: () => run(() => withdraw(id))
  }))
}

async function withdraw(id) {
  if (!signer) throw new Error('Connect the owner wallet first.')
  const vault = new Contract(lockAddress, lockAbi, signer)
  await vault.withdraw.staticCall(id)
  const tx = await vault.withdraw(id)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  setStatus('Waiting for withdrawal confirmation…')
  await tx.wait()
  haptic([16, 35, 24])
  await refresh()
  await lookup(id)
  setStatus('LP tokens withdrawn to the owner wallet.', tx.hash)
}

function switchTab(next, clear = true) {
  tab = next
  $('createTab').setAttribute('aria-pressed', String(tab === 'create'))
  $('withdrawTab').setAttribute('aria-pressed', String(tab === 'withdraw'))
  $('createPanel').hidden = tab !== 'create'
  $('withdrawPanel').hidden = tab !== 'withdraw'
  if (clear) {
    $('status').textContent = ''
    $('tx').hidden = true
  }
}

async function run(task) {
  const controls = [...document.querySelectorAll('main button, main input, main select')]
  controls.forEach(node => { node.disabled = true })
  $('status').textContent = ''
  try { await task() }
  catch (error) { setStatus(errorText(error)) }
  finally {
    controls.forEach(node => { if (node.isConnected) node.disabled = false })
    preview()
  }
}

async function initialize() {
  if (lockAddress && /^0x[0-9a-fA-F]{40}$/.test(lockAddress)) {
    $('lockAddress').textContent = short(lockAddress, 8, 6)
    $('lockAddress').title = lockAddress
    $('lockLink').href = `https://bscscan.com/address/${lockAddress}`
    $('lockLinks').hidden = false
  } else {
    $('lockAddress').textContent = 'Not configured'
  }
  $('createTab').onclick = () => switchTab('create')
  $('withdrawTab').onclick = () => switchTab('withdraw')
  $('symbol').onchange = () => {
    symbol = $('symbol').value
    $('amount').value = ''
    $('tx').hidden = true
    run(refresh)
  }
  $('amount').oninput = preview
  $('term').onchange = preview
  $('action').onclick = () => run(transactLock)
  $('lookup').onclick = () => run(() => lookup())
  $('lockId').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      $('lookup').click()
    }
  })
  updateUnlockPreview()
  if (!lockAddress || !saleAddress) {
    preview()
    return
  }
  try {
    token = await new Contract(saleAddress, saleAbi, rpc).token()
  } catch (error) {
    setStatus(errorText(error))
  }
  await run(refresh)
}

initialize().catch(error => setStatus(errorText(error)))
