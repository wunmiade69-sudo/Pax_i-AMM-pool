import {BrowserProvider,Contract,JsonRpcProvider,formatEther,parseEther} from 'ethers'
import {saleAbi,saleAddress} from './sale-config.mjs'

const $ = id=>document.getElementById(id)
const usdc = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'
const paymentAbi = ['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)']
const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true})
let signer, batch, remaining, allowance, order
const presets = document.querySelectorAll('#presets button')
for (const button of presets) button.onclick = ()=>{
  $('amount').value = button.textContent
  preview()
}

function preview() {
  order = undefined
  $('action').disabled = true
  $('receive').value = ''
  for (const button of presets) button.setAttribute('aria-pressed',button.textContent === $('amount').value)
  $('action').textContent = batch || !saleAddress ? 'Enter an amount' : 'Presale not open'
  try {
    const payment = parseEther($('amount').value)
    if (payment <= 0n) return
    const [whole,fraction] = formatEther(payment*1000n).split('.')
    $('receive').value = BigInt(whole).toLocaleString('en-US') + (fraction==='0' ? '' : `.${fraction}`)
    if (!saleAddress) {
      $('action').disabled = false
      $('action').textContent = 'Review estimate'
      return
    }
    if (!batch) return
    if (payment*1000n > remaining) {
      $('action').textContent = 'Exceeds remaining allocation'
      return
    }
    const approve = signer && allowance < payment
    $('action').textContent = !signer ? 'Connect wallet' : approve ? `Approve ${formatEther(payment)} USDC` : `Buy ${$('receive').value} GOKE`
    order = {payment,approve,batch}
    $('action').disabled = false
  } catch { $('action').textContent = 'Enter a valid decimal amount' }
}

async function refresh() {
  batch = 0
  const sale = new Contract(saleAddress,saleAbi,signer || rpc)
  const [asset,token,active,dates,caps,sold] = await Promise.all([
    sale.USDC(),sale.token(),sale.activeBatch(),
    Promise.all([0,1,2,3].map(i=>sale.times(i))),
    Promise.all([0,1,2].map(i=>sale.caps(i))),
    Promise.all([0,1,2].map(i=>sale.sold(i)))])
  if (asset.toLowerCase() !== usdc) throw Error('Unexpected payment asset.')
  if (signer) allowance = await new Contract(usdc,paymentAbi,signer).allowance(signer.address,saleAddress)
  $('contract').href = `https://bscscan.com/address/${saleAddress}`
  $('token').href = `https://bscscan.com/token/${token}`
  const utc = time=>new Date(Number(time)*1000).toISOString().slice(0,16).replace('T',' ')
  for (let i=0;i<3;i++) {
    $(`batch${i}`).textContent = `${utc(dates[i])} – ${utc(dates[i+1])} UTC\n${formatEther(sold[i])} / ${formatEther(caps[i])} GOKE sold`
  }
  batch = Number(active)
  remaining = batch ? caps[batch-1]-sold[batch-1] : 0n
  $('title').textContent = batch ? `Batch ${batch} · ${remaining ? 'Open' : 'Sold out'}` : 'Presale closed'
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
  const {payment,approve,batch:expected} = order
  const sale = new Contract(saleAddress,saleAbi,signer)
  if ((await signer.provider.getNetwork()).chainId !== 56n || await sale.activeBatch() !== BigInt(expected)) {
    throw Error('Network or batch changed. Refresh before continuing.')
  }
  const method = approve ? new Contract(usdc,paymentAbi,signer).approve : sale.buy
  const args = [approve ? saleAddress : expected,payment]
  if (await method.staticCall(...args) === false) throw Error('Approval failed.')
  const tx = await method(...args)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  $('status').textContent = 'Awaiting confirmation…'
  await tx.wait()
  if (!approve) $('amount').value = ''
  $('status').textContent = approve ? 'Approved. Confirm your purchase separately.' : 'Purchase confirmed. GOKE delivered.'
  await refresh()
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
  $('mode').hidden = true
  $('quote').hidden = false
  $('links').hidden = false
  $('refresh').onclick = ()=>run(refresh)
  $('action').onclick = ()=>run(submit)
  run(refresh)
} else {
  $('action').onclick = ()=>{
    $('estimate').textContent = `${$('amount').value} USDC = ${$('receive').value} GOKE`
    document.querySelector('dialog').showModal()
  }
}
