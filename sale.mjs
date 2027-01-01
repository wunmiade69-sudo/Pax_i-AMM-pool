import {BrowserProvider,Contract,JsonRpcProvider,formatEther,parseEther} from 'ethers'
import {saleAddress,saleAbi,USDC,USDT,stableSymbol} from './sale-config.mjs'
import {purchaseFee,purchaseReceipt} from './receipt.mjs'
import {errorText,haptic} from './ui.mjs'

const $ = id=>document.getElementById(id)
const payTokens = {USDC,USDT}
const paymentAbi = ['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)']
const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true})
const assetButtons = document.querySelectorAll('#payAssets button')
let signer, batch, remaining, allowance, order, eligible, walletRoom, payAsset = 'USDC', vesting
const payToken = () => payTokens[payAsset]
const presets = document.querySelectorAll('#presets button')
for (const button of presets) button.onclick = ()=>{
  $('amount').value = button.textContent
  preview()
}
for (const button of assetButtons) button.onclick = ()=>switchAsset(button.dataset.asset)

function syncAsset() {
  for (const button of assetButtons) button.setAttribute('aria-pressed',String(button.dataset.asset === payAsset))
  const badge = $('paySymbol')
  if (badge) { badge.textContent = payAsset; badge.className = payAsset.toLowerCase() }
}

async function switchAsset(next) {
  if (!payTokens[next] || next === payAsset) return
  payAsset = next
  syncAsset()
  if (saleAddress) await run(refresh)
  else preview()
}

function preview() {
  order = undefined
  $('action').disabled = true
  $('receive').value = ''
  $('fee').textContent = $('total').textContent = '—'
  for (const button of presets) button.setAttribute('aria-pressed',button.textContent === $('amount').value)
  $('action').textContent = batch || !saleAddress ? 'Enter an amount' : 'Not open yet'
  try {
    const payment = parseEther($('amount').value)
    if (payment <= 0n) return
    const fee = purchaseFee(payment)
    const total = payment+fee
    $('fee').textContent = `${formatEther(fee)} ${payAsset}`
    $('total').textContent = `${formatEther(total)} ${payAsset}`
    const [whole,fraction] = formatEther(payment*1000n).split('.')
    $('receive').value = BigInt(whole).toLocaleString('en-US') + (fraction==='0' ? '' : `.${fraction}`)
    if (!saleAddress) {
      $('action').disabled = false
      $('action').textContent = 'Review estimate'
      return
    }
    if (!batch) return
    if (signer && !eligible) {
      $('action').textContent = 'Wallet approval required'
      return
    }
    if (payment*1000n > walletRoom) {
      $('action').textContent = 'Above wallet limit'
      return
    }
    if (payment*1000n > remaining) {
      $('action').textContent = 'Above remaining batch amount'
      return
    }
    const approve = signer && allowance < total
    $('action').textContent = !signer ? 'Connect wallet' : approve ? `Approve ${formatEther(total)} ${payAsset}` : `Buy for ${formatEther(total)} ${payAsset}`
    order = {payment,total,approve,batch,asset:payAsset}
    $('action').disabled = false
  } catch { $('action').textContent = 'Enter a valid amount' }
}

async function refresh() {
  batch = 0
  const sale = new Contract(saleAddress,saleAbi,signer || rpc)
  const [asset,usdtAsset,token,active,dates,caps,sold] = await Promise.all([
    sale.USDC(),sale.USDT(),sale.token(),sale.activeBatch(),
    Promise.all([0,1,2].map(i=>sale.times(i))),
    Promise.all([0,1,2].map(i=>sale.caps(i))),
    Promise.all([0,1,2].map(i=>sale.sold(i)))])
  if (asset.toLowerCase() !== USDC || usdtAsset.toLowerCase() !== USDT) throw Error('The payment tokens for this sale could not be verified. Please refresh.')
  walletRoom = active ? caps[Number(active)-1]/100n : 0n
  if (signer && active) {
    const [approved,expiry,used,block] = await Promise.all([
      new Contract(payToken(),paymentAbi,signer).allowance(signer.address,saleAddress),
      sale.eligibleUntil(signer.address),sale.purchased(active,signer.address),signer.provider.getBlock('latest')])
    allowance = approved
    eligible = expiry > BigInt(block.timestamp)
    walletRoom -= used
  }
  const next = sold.findIndex((value,i)=>value<caps[i])
  const utc = time=>new Date(Number(time)*1000).toISOString().slice(0,19).replace('T',' ')+' UTC'
  $('quote').textContent = active ? `Wallet limit remaining: ${formatEther(walletRoom)} GOKE. Review the rules before confirming.` : next<0 ? 'All three batches sold out.' : `Batch ${next+1} opens ${utc(dates[next])}.`
  $('contract').href = `https://bscscan.com/address/${saleAddress}`
  $('token').href = `https://bscscan.com/token/${token}`
  for (let i=0;i<3;i++) {
    const scheduled = dates[i] ? utc(dates[i]) : i === 0 ? 'Start date to be confirmed' : `48h after Batch ${i} sells out`
    const status = sold[i]===caps[i] ? 'Sold out' : Number(active)===i+1 ? 'Open' : scheduled
    $(`batch${i}`).textContent = `${status}\n${formatEther(sold[i])} / ${formatEther(caps[i])} GOKE sold`
  }
  batch = Number(active)
  remaining = batch ? caps[batch-1]-sold[batch-1] : 0n
  $('title').textContent = batch ? `Batch ${batch} · Open` : next<0 ? 'Sold out' : next===0 ? 'Upcoming' : '48-hour break'
  $('hint').textContent = signer ? `BSC · ${signer.address}` : 'BNB Smart Chain · USDC / USDT'
  await loadVesting()
}

async function loadVesting() {
  const el = $('vesting')
  if (!saleAddress) { vesting = undefined; el.hidden = true; return }
  const sale = new Contract(saleAddress, saleAbi, signer || rpc)
  let launch = 0n, cliff = 0n, interval = 0n, unlocks = 0n
  try {
    const [l, c, i, u] = await Promise.all([
      sale.dexLaunchAt(), sale.vestingCliff(), sale.vestingInterval(), sale.vestingUnlocks()
    ])
    launch = BigInt(l); cliff = BigInt(c); interval = BigInt(i); unlocks = BigInt(u)
  } catch { vesting = undefined; el.hidden = true; return }
  const active = launch > 0n
  let vested = 0n, claimed = 0n, unlockable = 0n
  if (active && signer) {
    try { [vested, claimed, unlockable] = await Promise.all([
      sale.vested(signer.address), sale.claimed(signer.address), sale.unlockableAmount(signer.address)
    ]) } catch {}
  }
  vesting = { launch, cliff, interval, unlocks, vested, claimed, unlockable }
  renderVesting()
}

function renderVesting() {
  const el = $('vesting')
  if (!vesting) { el.hidden = true; return }
  const {vested, claimed, unlockable, launch, unlocks} = vesting
  const active = launch > 0n
  const claimable = unlockable - claimed
  el.hidden = false
  if (active) {
    $('vestingMode').textContent = 'Vesting active'
    $('vestingSummary').textContent = `${formatEther(vested)} GOKE vested · ${formatEther(claimed)} claimed · ${formatEther(claimable)} claimable now`
  } else {
    $('vestingMode').textContent = 'Vesting not configured'
    $('vestingSummary').textContent = `${formatEther(vested)} GOKE claimable immediately`
  }
  $('vestingAmounts').textContent = `Total vested: ${formatEther(vested)} GOKE · unlocks: ${unlocks}`
  const btn = $('claimVesting')
  btn.hidden = !(signer && claimable > 0n)
  btn.textContent = `Claim ${formatEther(claimable)} GOKE`
}

async function claimVesting() {
  if (!signer) {
    const eth = window.ethereum
    if (!eth) throw Error('Open this page in a wallet-enabled browser.')
    await eth.request({method:'eth_requestAccounts'})
    const provider = new BrowserProvider(eth)
    if ((await provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain to continue.')
    signer = await provider.getSigner()
    for (const event of ['accountsChanged','chainChanged']) eth.on?.(event,()=>location.reload())
    await run(refresh)
    return
  }
  const sale = new Contract(saleAddress, saleAbi, signer)
  const tx = await sale.claimVesting()
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  $('status').textContent = 'Waiting for confirmation…'
  await tx.wait()
  await run(refresh)
  $('status').textContent = 'Vesting claimed.'
  haptic([16, 35, 24])
}

async function submit() {
  if (!signer) {
    const eth = window.ethereum
    if (!eth) throw Error('Open this page in a wallet-enabled browser.')
    await eth.request({method:'eth_requestAccounts'})
    const provider = new BrowserProvider(eth)
    if ((await provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain to continue.')
    signer = await provider.getSigner()
    for (const event of ['accountsChanged','chainChanged']) eth.on?.(event,()=>location.reload())
    return refresh()
  }
  const {payment,total,approve,batch:expected,asset} = order
  const sale = new Contract(saleAddress,saleAbi,signer)
  if ((await signer.provider.getNetwork()).chainId !== 56n || await sale.activeBatch() !== BigInt(expected)) {
    throw Error('The network or sale batch changed. Refresh before continuing.')
  }
  const method = approve ? new Contract(payTokens[asset],paymentAbi,signer).approve : sale.buy
  const args = approve ? [saleAddress,total] : [expected,payment,payTokens[asset]]
  if (await method.staticCall(...args) === false) throw Error('The approval was not completed.')
  const tx = await method(...args)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  $('status').textContent = 'Waiting for confirmation…'
  const confirmed = await tx.wait()
  if (!approve) {
    $('amount').value = ''
    $('hash').value = confirmed.hash
    await showReceipt(confirmed.hash)
  }
  haptic(approve ? 10 : [16, 35, 24])
  const delivered = vesting && vesting.launch > 0n ? 'GOKE recorded to vesting.' : 'GOKE delivered to your wallet.'
  $('status').textContent = approve ? 'Approval confirmed. You can now complete your purchase.' : `Purchase confirmed. ${delivered}`
  await refresh()
}

async function showReceipt(hash) {
  $('receipt').hidden = true
  $('lookupStatus').textContent = 'Checking transaction…'
  $('lookup').querySelector('button').disabled = true
  try {
    const record = await purchaseReceipt(signer?.provider || rpc,saleAddress,hash)
    $('record').replaceChildren()
    const add = (label,value)=>{
      const row = document.createElement('div')
      row.className = 'row'
      const field = document.createElement('output')
      field.textContent = value
      row.append(label,field)
      $('record').append(row)
    }
    add('Transaction',record.hash)
    add('Presale',record.address)
    add('Block',record.height)
    add('Time (UTC)',record.date)
    for (const entry of record.entries) {
      const paidWith = stableSymbol(entry.asset)
      add(`Batch ${entry.batch} · Buyer`,entry.buyer)
      add('Paid with',paidWith)
      add('Subtotal',`${formatEther(entry.paid)} ${paidWith}`)
      add('Fee (3%)',`${formatEther(entry.fee)} ${paidWith}`)
      add('Total before gas',`${formatEther(entry.total)} ${paidWith}`)
      add('Received',`${formatEther(entry.received)} GOKE`)
    }
    if (vesting && vesting.launch > 0n) {
      add('Vesting', `Recorded to vesting · ${formatEther(vesting.unlockable)} claimable now`)
    }
    $('lookupStatus').textContent = ''
    $('verify').href = `https://bscscan.com/tx/${record.hash}`
    $('receipt').hidden = false
    $('receipt').focus()
  } catch (error) {
    $('receipts').open = true
    $('lookupStatus').textContent = errorText(error)
  } finally { $('lookup').querySelector('button').disabled = false }
}

async function run(task) {
  for (const button of [...presets,...assetButtons]) button.disabled = true
  $('action').disabled = $('amount').disabled = $('refresh').disabled = true
  $('status').textContent = ''
  try { await task() }
  catch (e) { $('status').textContent = errorText(e) }
  finally {
    for (const button of [...presets,...assetButtons]) button.disabled = false
    $('amount').disabled = $('refresh').disabled = false
    preview()
  }
}
$('amount').oninput = preview
preview()
if (saleAddress) {
  $('lookup').hidden = false
  $('lookup').onsubmit = event=>{
    event.preventDefault()
    showReceipt($('hash').value.trim())
  }
  $('print').onclick = ()=>window.print()
  $('mode').hidden = true
  $('quote').hidden = false
  $('links').hidden = false
  $('refresh').onclick = ()=>run(refresh)
  $('action').onclick = ()=>run(submit)
  $('claimVesting').onclick = ()=>run(claimVesting)
  run(refresh)
} else {
  syncAsset()
  $('hint').textContent = 'BNB Smart Chain · USDC / USDT'
  $('action').onclick = ()=>{
    $('estimate').textContent = `${$('amount').value} ${payAsset} + ${$('fee').textContent} fee = ${$('total').textContent} before gas for ${$('receive').value} GOKE.`
    document.querySelector('dialog').showModal()
  }
}
