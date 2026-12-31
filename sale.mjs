import {BrowserProvider,Contract,JsonRpcProvider,formatEther,parseEther} from 'ethers'
import {saleAbi,saleAddress} from './sale-config.mjs'
import {purchaseFee,purchaseReceipt} from './receipt.mjs'
import {haptic} from './ui.mjs'

const $ = id=>document.getElementById(id)
const usdc = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'
const paymentAbi = ['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)']
const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true})
let signer, batch, remaining, allowance, order, eligible, walletRoom
const presets = document.querySelectorAll('#presets button')
for (const button of presets) button.onclick = ()=>{
  $('amount').value = button.textContent
  preview()
}

function preview() {
  order = undefined
  $('action').disabled = true
  $('receive').value = ''
  $('fee').textContent = $('total').textContent = '—'
  for (const button of presets) button.setAttribute('aria-pressed',button.textContent === $('amount').value)
  $('action').textContent = batch || !saleAddress ? 'Enter an amount' : 'Presale not open'
  try {
    const payment = parseEther($('amount').value)
    if (payment <= 0n) return
    const fee = purchaseFee(payment)
    const total = payment+fee
    $('fee').textContent = `${formatEther(fee)} USDC`
    $('total').textContent = `${formatEther(total)} USDC`
    const [whole,fraction] = formatEther(payment*1000n).split('.')
    $('receive').value = BigInt(whole).toLocaleString('en-US') + (fraction==='0' ? '' : `.${fraction}`)
    if (!saleAddress) {
      $('action').disabled = false
      $('action').textContent = 'Review estimate'
      return
    }
    if (!batch) return
    if (signer && !eligible) {
      $('action').textContent = 'Wallet eligibility required'
      return
    }
    if (payment*1000n > walletRoom) {
      $('action').textContent = 'Exceeds wallet limit'
      return
    }
    if (payment*1000n > remaining) {
      $('action').textContent = 'Exceeds remaining allocation'
      return
    }
    const approve = signer && allowance < total
    $('action').textContent = !signer ? 'Connect wallet' : approve ? `Approve ${formatEther(total)} USDC` : `Buy for ${formatEther(total)} USDC`
    order = {payment,total,approve,batch}
    $('action').disabled = false
  } catch { $('action').textContent = 'Enter a valid decimal amount' }
}

async function refresh() {
  batch = 0
  const sale = new Contract(saleAddress,saleAbi,signer || rpc)
  const [asset,token,active,dates,caps,sold] = await Promise.all([
    sale.USDC(),sale.token(),sale.activeBatch(),
    Promise.all([0,1,2].map(i=>sale.times(i))),
    Promise.all([0,1,2].map(i=>sale.caps(i))),
    Promise.all([0,1,2].map(i=>sale.sold(i)))])
  if (asset.toLowerCase() !== usdc) throw Error('Unexpected payment asset.')
  walletRoom = active ? caps[Number(active)-1]/100n : 0n
  if (signer && active) {
    const [approved,expiry,used,block] = await Promise.all([
      new Contract(usdc,paymentAbi,signer).allowance(signer.address,saleAddress),
      sale.eligibleUntil(signer.address),sale.purchased(active,signer.address),signer.provider.getBlock('latest')])
    allowance = approved
    eligible = expiry > BigInt(block.timestamp)
    walletRoom -= used
  }
  const next = sold.findIndex((value,i)=>value<caps[i])
  const utc = time=>new Date(Number(time)*1000).toISOString().slice(0,19).replace('T',' ')+' UTC'
  $('quote').textContent = active ? `Wallet limit remaining: ${formatEther(walletRoom)} GOKE. See presale rules and risks before signing.` : next<0 ? 'All three batches sold out.' : `Batch ${next+1} opens ${utc(dates[next])}.`
  $('contract').href = `https://bscscan.com/address/${saleAddress}`
  $('token').href = `https://bscscan.com/token/${token}`
  for (let i=0;i<3;i++) {
    const status = sold[i]===caps[i] ? 'Sold out' : Number(active)===i+1 ? 'Open' : dates[i] ? utc(dates[i]) : `48 hours after Batch ${i} sells out`
    $(`batch${i}`).textContent = `${status}\n${formatEther(sold[i])} / ${formatEther(caps[i])} GOKE sold`
  }
  batch = Number(active)
  remaining = batch ? caps[batch-1]-sold[batch-1] : 0n
  $('title').textContent = batch ? `Batch ${batch} · Open` : next<0 ? 'Sold out' : next===0 ? 'Upcoming' : '48-hour break'
  $('hint').textContent = signer ? `BSC · ${signer.address}` : 'BNB Smart Chain · USDC'
}

async function submit() {
  if (!signer) {
    const eth = window.ethereum
    if (!eth) throw Error('Open this page in a wallet browser.')
    await eth.request({method:'eth_requestAccounts'})
    const provider = new BrowserProvider(eth)
    if ((await provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain and reconnect.')
    signer = await provider.getSigner()
    for (const event of ['accountsChanged','chainChanged']) eth.on?.(event,()=>location.reload())
    return refresh()
  }
  const {payment,total,approve,batch:expected} = order
  const sale = new Contract(saleAddress,saleAbi,signer)
  if ((await signer.provider.getNetwork()).chainId !== 56n || await sale.activeBatch() !== BigInt(expected)) {
    throw Error('Network or batch changed. Refresh before continuing.')
  }
  const method = approve ? new Contract(usdc,paymentAbi,signer).approve : sale.buy
  const args = approve ? [saleAddress,total] : [expected,payment]
  if (await method.staticCall(...args) === false) throw Error('Approval failed.')
  const tx = await method(...args)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  $('status').textContent = 'Awaiting confirmation…'
  const confirmed = await tx.wait()
  if (!approve) {
    $('amount').value = ''
    $('hash').value = confirmed.hash
    await showReceipt(confirmed.hash)
  }
  haptic(approve ? 10 : [16, 35, 24])
  $('status').textContent = approve ? 'Approved. Confirm your purchase separately.' : 'Purchase confirmed. GOKE delivered.'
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
      add(`Batch ${entry.batch} · Buyer`,entry.buyer)
      add('Subtotal',`${formatEther(entry.paid)} USDC`)
      add('Fee (3%)',`${formatEther(entry.fee)} USDC`)
      add('Total before gas',`${formatEther(entry.total)} USDC`)
      add('Received',`${formatEther(entry.received)} GOKE`)
    }
    $('lookupStatus').textContent = ''
    $('verify').href = `https://bscscan.com/tx/${record.hash}`
    $('receipt').hidden = false
    $('receipt').focus()
  } catch (error) {
    $('receipts').open = true
    $('lookupStatus').textContent = error.shortMessage || error.message
  } finally { $('lookup').querySelector('button').disabled = false }
}

async function run(task) {
  for (const button of presets) button.disabled = true
  $('action').disabled = $('amount').disabled = $('refresh').disabled = true
  $('status').textContent = ''
  try { await task() }
  catch (e) { $('status').textContent = e.shortMessage || e.message || 'Please refresh.' }
  finally {
    for (const button of presets) button.disabled = false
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
  $('batchAllocations').hidden = true
  $('refresh').onclick = ()=>run(refresh)
  $('action').onclick = ()=>run(submit)
  run(refresh)
} else {
  $('action').onclick = ()=>{
    $('estimate').textContent = `${$('amount').value} USDC + ${$('fee').textContent} fee = ${$('total').textContent} before gas for ${$('receive').value} GOKE.`
    document.querySelector('dialog').showModal()
  }
}
