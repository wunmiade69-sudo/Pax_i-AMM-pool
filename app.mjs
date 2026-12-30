import {BrowserProvider, JsonRpcProvider, Contract, formatEther as fmt, parseEther} from 'ethers'
import {quote,launchAmount} from './quote.mjs'

import {saleAddress,saleAbi} from './sale-config.mjs'
let token
const addresses = {
  CAKE:'0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82',
  ETH:'0x2170ed0880ac9a755fd29b2688956bd959f933f8',
  BTCB:'0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c',
  USDC:'0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
  USDT:'0x55d398326f99059ff775485246999027b3197955',
  BNB:'0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'
}
const factory = '0xca143ce32fe78f1f7019d7d551a6402fc5350c73'
let symbol = 'USDC', pair
const router = '0x10ed43c718714eb63d5aa57b78b54704e256024e'
const erc = ['function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)']
const lpAbi = [...erc,'function totalSupply() view returns(uint256)',
  'function getReserves() view returns(uint112,uint112,uint32)']
const routerAbi = [
  'function addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256) returns(uint256,uint256,uint256)',
  'function removeLiquidity(address,address,uint256,uint256,uint256,address,uint256) returns(uint256,uint256)',
  'function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) payable returns(uint256,uint256,uint256)',
  'function removeLiquidityETH(address,uint256,uint256,uint256,address,uint256) returns(uint256,uint256)']
const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true})
const $ = id => document.getElementById(id)
const text = (id,value) => $(id).textContent = value
let signer, pool, wallet, removing = false, order

async function refresh() {
  pool = wallet = undefined
  const provider = signer?.provider ?? rpc
  const baseAddress = addresses[symbol]
  text('heading',`GOKE / ${symbol}`)
  text('asset',`${symbol === 'BNB' ? 'WBNB' : symbol} ↗`)
  $('asset').href = `https://bscscan.com/token/${baseAddress}`
  $('pair').hidden = true
  for (const id of ['lp','base','paxi','rate']) text(id,'—')
  const registry = new Contract(factory,['function getPair(address,address) view returns(address)'],provider)
  pair = await registry.getPair(token,baseAddress)
  const lp = BigInt(pair) ? new Contract(pair,lpAbi,provider) : null
  const asset = new Contract(token,erc,provider)
  const owner = signer?.address
  const [[r0,r1],supply] = lp ? await Promise.all([lp.getReserves(),lp.totalSupply()]) : [[0n,0n],0n]
  const [base,paxi] = BigInt(baseAddress)<BigInt(token) ? [r0,r1] : [r1,r0]
  if (lp) {
    $('pair').href = `https://bscscan.com/address/${pair}`
    $('pair').hidden = false
  }
  pool = {base,paxi,supply}
  text('base',fmt(base))
  text('paxi',fmt(paxi))
  text('rate',supply ? `1 GOKE ≈ ${+(Number(base)/Number(paxi)).toPrecision(8)} ${symbol}` : 'Target starting price: $0.001 per GOKE')
  if (!owner) return
  const stable = symbol === 'BNB' ? null : new Contract(baseAddress,erc,provider)
  const [native,tokens,shares,approved,lpApproved,balance,allowed] = await Promise.all([
    provider.getBalance(owner),asset.balanceOf(owner),lp?.balanceOf(owner) ?? 0n,
    asset.allowance(owner,router),lp?.allowance(owner,router) ?? 0n,
    stable?.balanceOf(owner),stable?.allowance(owner,router)])
  wallet = {balance:balance ?? native,native,tokens,shares,approved,lpApproved,allowed}
  text('wallet',`${owner.slice(0,6)}…${owner.slice(-4)}`)
  text('lp',fmt(shares))
}

function preview() {
  order = undefined
  const first = pool && !pool.supply && !removing
  const stable = symbol === 'USDC' || symbol === 'USDT'
  $('conversion').hidden = !first || stable
  text('usdLabel',`Enter the current USD price of 1 ${symbol}`)
  $('match').value = ''
  text('unit',removing ? 'LP' : symbol)
  text('quote','')
  text('action',!signer ? 'Connect wallet' : !wallet ? 'Refresh balances' : removing ? 'Remove liquidity' : first ? 'Create pool & add liquidity' : 'Add liquidity')
  $('action').disabled = !saleAddress || !!wallet
  if (!saleAddress) text('action','Awaiting deployment')
  text('balance',wallet ? `Available: ${fmt(removing ? wallet.shares : wallet.balance)}` : removing ? 'Redeem' : 'Deposit')
  text('other',removing ? 'Estimated withdrawal' : wallet ? `Available: ${fmt(wallet.tokens)} GOKE` : 'Matching deposit')
  if (first) text('quote',stable ? `1 ${symbol} = 1,000 GOKE, assuming a $1 peg.` : 'Enter the pair token price and deposit to target $0.001 per GOKE.')
  if (!pool || !$('amount').value) return
  try {
    const amount = parseEther($('amount').value)
    const initial = first ? launchAmount(amount,stable ? parseEther('1') : parseEther($('usd').value || '0')) : undefined
    const q = quote(pool,amount,removing,initial)
    $('match').value = fmt(q.paxi)
    const price = first ? `Starting price: 1 GOKE ≈ ${+(Number(q.base)/Number(q.paxi)).toPrecision(9)} ${symbol}. ` : ''
    text('quote',`${price}${removing ? `Receive ≈ ${fmt(q.base)} ${symbol} plus GOKE. ` : ''}Minimums: ${fmt(q.minBase)} ${symbol} and ${fmt(q.minPaxi)} GOKE`)
    if (!wallet) return
    if (removing && amount > wallet.shares) throw Error('Insufficient LP balance.')
    if (!wallet.native || (!removing && (q.base > wallet.balance || (symbol==='BNB' && q.base===wallet.native) || q.paxi > wallet.tokens))) throw Error('Check balances and leave BNB for gas.')
    let approve, spend
    if (removing && amount > wallet.lpApproved) [approve,spend] = [pair,amount]
    else if (!removing && q.paxi > wallet.approved) [approve,spend] = [token,q.paxi]
    else if (!removing && symbol !== 'BNB' && q.base > wallet.allowed) [approve,spend] = [addresses[symbol],q.base]
    if (approve) text('action',`Approve ${fmt(spend)} ${removing ? 'LP' : approve===token ? 'GOKE' : symbol}`)
    order = {...q,amount,spend,approve}
    $('action').disabled = false
  } catch (e) { text('quote',e.code ? 'Enter a decimal amount with up to 18 places.' : e.message) }
}

async function connect() {
  const eth = window.ethereum
  if (!eth) throw Error('Open in a wallet browser or install MetaMask.')
  await eth.request({method:'eth_requestAccounts'})
  if (BigInt(await eth.request({method:'eth_chainId'})) !== 56n) {
    await eth.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x38'}]})
  }
  const provider = new BrowserProvider(eth)
  if ((await provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain.')
  signer = await provider.getSigner()
  for (const event of ['accountsChanged','chainChanged']) eth.on?.(event,()=>location.reload())
  await refresh()
}

async function transact() {
  if (!signer) return connect()
  if (!wallet) return refresh()
  const q = order
  if (!q) return
  if ((await signer.provider.getNetwork()).chainId !== 56n) throw Error('Switch to BSC.')
  const dex = new Contract(router,routerAbi,signer)
  const tail = [q.minPaxi,q.minBase,signer.address,Math.floor(Date.now()/1000)+600]
  let method,args
  if (q.approve) {
    method = new Contract(q.approve,erc,signer).approve
    args = [router,q.spend]
  } else if (symbol === 'BNB') {
    method = removing ? dex.removeLiquidityETH : dex.addLiquidityETH
    args = removing ? [token,q.amount,...tail] : [token,q.paxi,...tail,{value:q.base}]
  } else {
    method = removing ? dex.removeLiquidity : dex.addLiquidity
    args = [token,addresses[symbol],...(removing ? [q.amount] : [q.paxi,q.base]),...tail]
  }
  const result = await method.staticCall(...args)
  if (result === false) throw Error('Approval declined by token.')
  text('status','Review the transaction in your wallet.')
  const tx = await method(...args)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  text('status','Waiting for confirmation…')
  await tx.wait()
  if (!q.approve) $('amount').value = ''
  text('status',q.approve ? 'Approval confirmed. Review amounts before continuing.' : 'Liquidity updated.')
  await refresh()
}

async function run(task) {
  const controls = document.querySelectorAll('button,input,select')
  controls.forEach(el => el.disabled = true)
  text('status','')
  try { await task() }
  catch (e) { text('status', e.shortMessage || e.message || 'Request failed. Refresh and retry.') }
  finally { controls.forEach(el => el.disabled = false); preview() }
}
async function initialize() {
  document.querySelectorAll('button,input,select').forEach(el=>el.disabled = true)
  $('pair').hidden = true
  if (!saleAddress) {
    $('refresh').parentElement.hidden = true
    $('remove').disabled = true
    for (const id of ['symbol','usd','amount','match']) $(id).disabled = false
    $('symbol').onchange = ()=>{
      symbol = $('symbol').value
      $('usd').value = ''
      text('heading',`GOKE / ${symbol}`)
      text('asset',symbol)
      preview()
    }
    pool = {base:0n,paxi:0n,supply:0n}
    text('hint','Initial liquidity calculator · Preview')
    text('rate','Target starting price: $0.001 per GOKE')
    $('amount').value = '10'
    preview()
    return text('status','GOKE is not deployed. This is a free estimate.')
  }
  token = await new Contract(saleAddress,saleAbi,rpc).token()
  $('token').href = `https://bscscan.com/token/${token}`
  await run(refresh)
}
for (const tab of ['add','remove']) $(tab).onclick = () => {
  removing = tab === 'remove'
  $('amount').value = ''
  text('status','')
  $('add').setAttribute('aria-pressed',!removing)
  $('remove').setAttribute('aria-pressed',removing)
  preview()
}
$('refresh').onclick = () => run(refresh)
$('action').onclick = () => run(transact)
$('amount').oninput = preview
$('usd').oninput = preview
$('symbol').onchange = () => {
  symbol = $('symbol').value
  $('amount').value = $('match').value = $('usd').value = ''
  $('tx').hidden = true
  run(refresh)
}
initialize().catch(()=>text('status','Cannot load GOKE. Reload to retry.'))
