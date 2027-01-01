import {BrowserProvider, JsonRpcProvider, Contract, formatEther as fmt, parseEther} from 'ethers'
import {quote,launchAmount} from './quote.mjs'
import {saleAddress,saleAbi} from './sale-config.mjs'
import {errorText,haptic} from './ui.mjs'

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
const router = '0x10ed43c718714eb63d5aa57b78b54704e256024e'
let symbol = 'USDC', pair, mode = 'add', side = 'buy'
const erc = ['function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)']
const lpAbi = [...erc,'function totalSupply() view returns(uint256)',
  'function getReserves() view returns(uint112,uint112,uint32)']
const routerAbi = [
  'function addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256) returns(uint256,uint256,uint256)',
  'function removeLiquidity(address,address,uint256,uint256,uint256,address,uint256) returns(uint256,uint256)',
  'function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) payable returns(uint256,uint256,uint256)',
  'function removeLiquidityETH(address,uint256,uint256,uint256,address,uint256) returns(uint256,uint256)',
  'function getAmountsOut(uint256,address[]) view returns(uint256[])',
  'function swapExactTokensForTokens(uint256,uint256,address[],address,uint256) returns(uint256[])',
  'function swapExactETHForTokens(uint256,address[],address,uint256) payable returns(uint256[])',
  'function swapExactTokensForETH(uint256,uint256,address[],address,uint256) returns(uint256[])']
const rpc = new JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true})
const $ = id => document.getElementById(id)
const text = (id,value) => $(id).textContent = value
let signer, pool, wallet, order, previewSeq = 0

const assetClass = name => name === 'USDC' ? 'usdc' : name === 'USDT' ? 'usdt' : ''
const syncQuick = () => $('buyUsdt')?.setAttribute('aria-pressed', String(symbol === 'USDT'))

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
  syncQuick()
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

async function preview() {
  const seq = ++previewSeq
  order = undefined
  const action = $('action')
  action.disabled = true
  const first = mode === 'add' && !!pool && !pool.supply
  const stable = symbol === 'USDC' || symbol === 'USDT'
  const showConversion = mode === 'add' && first && !stable
  $('conversion').hidden = !showConversion
  if (!showConversion) $('usd').value = ''
  text('usdLabel',`Enter the current USD price of 1 ${symbol}`)

  let unit = symbol, unitClass = assetClass(symbol), out = 'GOKE', outClass = 'goke', balanceLabel = 'Deposit', otherLabel = 'Matching GOKE deposit'
  if (mode === 'remove') {
    unit = 'LP'; unitClass = ''; balanceLabel = wallet ? `Available: ${fmt(wallet.shares)} LP` : 'Redeem LP'; otherLabel = `Estimated ${symbol} received`; out = symbol; outClass = assetClass(symbol)
  } else if (mode === 'swap') {
    if (side === 'buy') {
      unit = symbol; unitClass = assetClass(symbol); balanceLabel = wallet ? `Available: ${fmt(wallet.balance)} ${symbol}` : `Spend ${symbol}`; otherLabel = 'You receive (estimated)'; out = 'GOKE'; outClass = 'goke'
    } else {
      unit = 'GOKE'; unitClass = 'goke'; balanceLabel = wallet ? `Available: ${fmt(wallet.tokens)} GOKE` : 'Sell GOKE'; otherLabel = 'You receive (estimated)'; out = symbol; outClass = assetClass(symbol)
    }
  } else {
    balanceLabel = wallet ? `Available: ${fmt(wallet.balance)} ${symbol}` : 'Deposit'
  }
  text('unit',unit); $('unit').className = unitClass
  text('outUnit',out); $('outUnit').className = outClass
  text('balance',balanceLabel); text('other',otherLabel)
  $('match').value = ''
  text('quote','')

  if (!saleAddress) {
    action.textContent = 'Available at launch'
    const raw = $('amount').value.trim()
    if (mode === 'swap') {
      if (!stable) { text('quote','Estimates are available for USDC and USDT.'); return }
      if (!raw) { text('quote',`Target rate: 1 ${symbol} = 1,000 GOKE.`); return }
      try {
        const amount = parseEther(raw)
        if (amount <= 0n) throw Error('Enter an amount above zero.')
        const out = side === 'buy' ? amount * 1000n : amount / 1000n
        if (out <= 0n) throw Error('Enter a larger amount.')
        $('match').value = fmt(out)
        const rate = side === 'buy' ? `1 ${symbol} = 1,000 GOKE` : `1 GOKE = 0.001 ${symbol}`
        const received = out * 995n / 1000n
        text('quote',`${rate}. Estimated receive: ${fmt(received)} ${side === 'buy' ? 'GOKE' : symbol} after 0.5% slippage.`)
      } catch (e) { text('quote', e.code ? 'Enter an amount with up to 18 decimal places.' : e.message) }
      return
    }
    if (!raw) {
      text('quote', stable ? `1 ${symbol} = 1,000 GOKE, assuming a $1 peg.` : 'Enter the pair token price and deposit to target $0.001 per GOKE.')
      return
    }
    try {
      const amount = parseEther(raw)
      const initial = launchAmount(amount, stable ? parseEther('1') : parseEther($('usd').value || '0'))
      const q = quote(pool, amount, false, initial)
      $('match').value = fmt(q.paxi)
      text('quote', `Starting price: 1 GOKE ≈ ${+(Number(q.base)/Number(q.paxi)).toPrecision(9)} ${symbol}. Minimums: ${fmt(q.minBase)} ${symbol} and ${fmt(q.minPaxi)} GOKE`)
    } catch (e) { text('quote', e.code ? 'Enter an amount with up to 18 decimal places.' : e.message) }
    return
  }

  if (!signer) { action.textContent = 'Connect wallet'; action.disabled = false }
  else if (!wallet) action.textContent = 'Refresh balances'
  else action.textContent = mode === 'remove' ? 'Remove liquidity' : mode === 'add' ? (first ? 'Create pool & add liquidity' : 'Add liquidity') : side === 'buy' ? 'Buy GOKE' : 'Sell GOKE'

  const raw = $('amount').value.trim()
  if (!raw) {
    if (first) text('quote', stable ? `1 ${symbol} = 1,000 GOKE, assuming a $1 peg.` : 'Enter the pair token price and deposit to target $0.001 per GOKE.')
    else if (mode === 'swap' && (!pool || !pool.supply)) text('quote', 'This pool does not have liquidity yet. Add liquidity to begin.')
    return
  }

  if (mode === 'swap') {
    if (!pool || !pool.supply) { text('quote', 'This pool does not have liquidity yet. Add liquidity to begin.'); return }
    let amount
    try { amount = parseEther(raw) } catch { text('quote', 'Enter an amount with up to 18 decimal places.'); return }
    if (amount <= 0n) { text('quote', 'Enter an amount above zero.'); return }
    const path = side === 'buy' ? [addresses[symbol], token] : [token, addresses[symbol]]
    let amounts
    try {
      amounts = await new Contract(router,routerAbi,signer?.provider ?? rpc).getAmountsOut(amount,path)
    } catch {
      if (seq !== previewSeq) return
      text('quote', 'A quote is not available for this swap. Try a smaller amount or check the pool liquidity.')
      return
    }
    if (seq !== previewSeq) return
    const q = amounts[1]
    const minOut = q * 995n / 1000n
    if (minOut <= 0n) { text('quote', 'Enter a larger amount.'); return }
    $('match').value = fmt(q)
    const rateText = side === 'buy'
      ? `1 GOKE ≈ ${+(Number(amount)/Number(q)).toPrecision(8)} ${symbol}`
      : `1 GOKE ≈ ${+(Number(q)/Number(amount)).toPrecision(8)} ${symbol}`
    text('quote', `${rateText}. Minimum received: ${fmt(minOut)} ${side === 'buy' ? 'GOKE' : symbol} (0.5% slippage).`)
    if (!wallet) return
    if (side === 'buy') {
      if (amount > wallet.balance) { text('quote', `Not enough ${symbol} in this wallet. Available: ${fmt(wallet.balance)} ${symbol}.`); return }
      if (!wallet.native || (symbol === 'BNB' && amount >= wallet.native)) { text('quote', 'Keep a little BNB for network fees.'); return }
    } else {
      if (amount > wallet.tokens) { text('quote', `Not enough GOKE in this wallet. Available: ${fmt(wallet.tokens)} GOKE.`); return }
      if (!wallet.native) { text('quote', 'Keep a little BNB for network fees.'); return }
    }
    let approve, spend
    if (side === 'buy' && symbol !== 'BNB' && amount > wallet.allowed) { approve = addresses[symbol]; spend = amount }
    if (side === 'sell' && amount > wallet.approved) { approve = token; spend = amount }
    if (approve) {
      action.textContent = `Approve ${fmt(spend)} ${approve === token ? 'GOKE' : symbol}`
      order = {kind:'swap', side, amount, out:q, minOut, path, approve, spend}
    } else {
      action.textContent = side === 'buy' ? `Buy GOKE with ${symbol}` : `Sell GOKE for ${symbol}`
      order = {kind:'swap', side, amount, out:q, minOut, path}
    }
    action.disabled = false
    return
  }

  if (mode === 'remove' && (!pool || !pool.supply)) { text('quote', 'This pair has no liquidity yet.'); return }
  try {
    const amount = parseEther(raw)
    if (amount <= 0n) { text('quote', 'Enter an amount above zero.'); return }
    const initial = first ? launchAmount(amount, stable ? parseEther('1') : parseEther($('usd').value || '0')) : undefined
    const q = quote(pool, amount, mode === 'remove', initial)
    $('match').value = fmt(mode === 'remove' ? q.base : q.paxi)
    if (mode === 'remove') {
      text('quote', `Receive ≈ ${fmt(q.base)} ${symbol} plus GOKE. Minimums: ${fmt(q.minBase)} ${symbol} and ${fmt(q.minPaxi)} GOKE.`)
    } else {
      const price = first ? `Starting price: 1 GOKE ≈ ${+(Number(q.base)/Number(q.paxi)).toPrecision(9)} ${symbol}. ` : ''
      text('quote', `${price}Minimums: ${fmt(q.minBase)} ${symbol} and ${fmt(q.minPaxi)} GOKE.`)
    }
    if (!wallet) return
    if (mode === 'remove' && amount > wallet.shares) throw Error('Not enough LP tokens in this wallet.')
    if (mode === 'add' && (!wallet.native || q.base > wallet.balance || (symbol === 'BNB' && q.base === wallet.native) || q.paxi > wallet.tokens)) throw Error('Check your balances and keep some BNB for network fees.')
    if (mode === 'remove' && !wallet.native) throw Error('Keep a little BNB for network fees.')
    let approve, spend
    if (mode === 'remove' && amount > wallet.lpApproved) [approve,spend] = [pair,amount]
    else if (mode === 'add' && q.paxi > wallet.approved) [approve,spend] = [token,q.paxi]
    else if (mode === 'add' && symbol !== 'BNB' && q.base > wallet.allowed) [approve,spend] = [addresses[symbol],q.base]
    if (approve) action.textContent = `Approve ${fmt(spend)} ${mode === 'remove' ? 'LP' : approve === token ? 'GOKE' : symbol}`
    order = {kind: mode === 'remove' ? 'remove' : 'add', ...q, amount, spend, approve}
    action.disabled = false
  } catch (e) {
    text('quote', e.code ? 'Enter an amount with up to 18 decimal places.' : e.message)
  }
}

async function connect() {
  const eth = window.ethereum
  if (!eth) throw Error('Open this page in a wallet-enabled browser or install MetaMask.')
  await eth.request({method:'eth_requestAccounts'})
  if (BigInt(await eth.request({method:'eth_chainId'})) !== 56n) {
    await eth.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x38'}]})
  }
  const provider = new BrowserProvider(eth)
  if ((await provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain to continue.')
  signer = await provider.getSigner()
  for (const event of ['accountsChanged','chainChanged']) eth.on?.(event,()=>location.reload())
  await refresh()
}

async function transact() {
  if (!signer) return connect()
  if (!wallet) return refresh()
  const q = order
  if (!q) return
  if ((await signer.provider.getNetwork()).chainId !== 56n) throw Error('Switch to BNB Smart Chain to continue.')
  const dex = new Contract(router,routerAbi,signer)
  const deadline = Math.floor(Date.now()/1000)+600
  $('tx').hidden = true
  if (q.kind === 'swap') {
    let method, args
    if (q.approve) {
      method = new Contract(q.approve,erc,signer).approve
      args = [router,q.spend]
    } else if (q.side === 'buy' && symbol === 'BNB') {
      method = dex.swapExactETHForTokens
      args = [q.minOut,q.path,signer.address,deadline,{value:q.amount}]
    } else if (q.side === 'buy') {
      method = dex.swapExactTokensForTokens
      args = [q.amount,q.minOut,q.path,signer.address,deadline]
    } else if (symbol === 'BNB') {
      method = dex.swapExactTokensForETH
      args = [q.amount,q.minOut,q.path,signer.address,deadline]
    } else {
      method = dex.swapExactTokensForTokens
      args = [q.amount,q.minOut,q.path,signer.address,deadline]
    }
    const result = await method.staticCall(...args)
    if (result === false) throw Error('The token approval was not completed.')
    text('status','Review the transaction in your wallet.')
    const tx = await method(...args)
    $('tx').href = `https://bscscan.com/tx/${tx.hash}`
    $('tx').hidden = false
    text('status','Waiting for confirmation…')
    await tx.wait()
    haptic(q.approve ? 10 : [14, 30, 20])
    if (q.approve) {
      text('status','Approval confirmed. Review the quote before continuing.')
    } else {
      $('amount').value = ''
      text('status', q.side === 'buy' ? 'GOKE purchase complete.' : 'GOKE sale complete.')
    }
    await refresh()
    return
  }
  const tail = [signer.address,deadline]
  let method, args
  if (q.approve) {
    method = new Contract(q.approve,erc,signer).approve
    args = [router,q.spend]
  } else if (symbol === 'BNB') {
    method = q.kind === 'remove' ? dex.removeLiquidityETH : dex.addLiquidityETH
    args = q.kind === 'remove'
      ? [token,q.amount,q.minPaxi,q.minBase,...tail]
      : [token,q.paxi,q.minPaxi,q.minBase,...tail,{value:q.base}]
  } else {
    method = q.kind === 'remove' ? dex.removeLiquidity : dex.addLiquidity
    const minPaxi = q.minPaxi, minBase = q.minBase
    args = q.kind === 'remove'
      ? [token,addresses[symbol],q.amount,minPaxi,minBase,...tail]
      : [token,addresses[symbol],q.paxi,q.base,minPaxi,minBase,...tail]
  }
  const result = await method.staticCall(...args)
  if (result === false) throw Error('The token approval was not completed.')
  text('status','Review the transaction in your wallet.')
  const tx = await method(...args)
  $('tx').href = `https://bscscan.com/tx/${tx.hash}`
  $('tx').hidden = false
  text('status','Waiting for confirmation…')
  await tx.wait()
  haptic(q.approve ? 10 : [14, 30, 20])
  if (!q.approve) $('amount').value = ''
  text('status',q.approve ? 'Approval confirmed. Review amounts before continuing.' : 'Liquidity updated.')
  await refresh()
}

async function run(task) {
  const controls = document.querySelectorAll('main button, main input, main select')
  controls.forEach(el => { el.disabled = true })
  text('status','')
  try { await task() }
  catch (e) { text('status', errorText(e)) }
  finally {
    controls.forEach(el => { if (el.isConnected) el.disabled = false })
    await preview()
  }
}

function setMode(next) {
  mode = next
  syncModes()
  $('amount').value = ''
  $('tx').hidden = true
  text('status','')
  preview()
}

function setSide(next) {
  side = next
  syncModes()
  $('amount').value = ''
  $('tx').hidden = true
  text('status','')
  preview()
}

function syncModes() {
  $('add').setAttribute('aria-pressed', String(mode === 'add'))
  $('remove').setAttribute('aria-pressed', String(mode === 'remove'))
  $('swap').setAttribute('aria-pressed', String(mode === 'swap'))
  $('swapDir').hidden = mode !== 'swap'
  $('buy').setAttribute('aria-pressed', String(side === 'buy'))
  $('sell').setAttribute('aria-pressed', String(side === 'sell'))
}

async function setPair(next) {
  symbol = next
  $('symbol').value = next
  $('amount').value = $('match').value = $('usd').value = ''
  $('tx').hidden = true
  text('status','')
  syncQuick()
  if (saleAddress) return run(refresh)
  text('heading',`GOKE / ${next}`)
  text('asset',`${next === 'BNB' ? 'WBNB' : next} ↗`)
  $('asset').href = `https://bscscan.com/token/${addresses[next]}`
  text('rate','Target starting price: $0.001 per GOKE')
  await preview()
}

document.querySelectorAll('main button, main input, main select').forEach(el => { el.disabled = true })
$('pair').hidden = true
$('add').onclick = () => setMode('add')
$('remove').onclick = () => setMode('remove')
$('swap').onclick = () => setMode('swap')
$('buy').onclick = () => setSide('buy')
$('sell').onclick = () => setSide('sell')
$('refresh').onclick = () => run(refresh)
$('action').onclick = () => run(transact)
$('amount').oninput = preview
$('usd').oninput = preview
$('symbol').onchange = () => setPair($('symbol').value)
$('buyUsdt').onclick = async () => {
  mode = 'swap'
  side = 'buy'
  syncModes()
  await setPair('USDT')
  if (!saleAddress) {
    $('amount').value = '10'
    await preview()
  }
}

async function initialize() {
  if (!saleAddress) {
    $('refresh').parentElement.hidden = true
    for (const id of ['add','swap','buy','sell','buyUsdt','symbol','usd','amount','match']) $(id).disabled = false
    pool = {base:0n,paxi:0n,supply:0n}
    text('hint','Liquidity calculator · Estimate')
    text('rate','Target starting price: $0.001 per GOKE')
    $('amount').value = '10'
    await preview()
    text('status','GOKE opens at launch. This is a free estimate, and nothing is signed or sent.')
    return
  }
  token = await new Contract(saleAddress,saleAbi,rpc).token()
  $('token').href = `https://bscscan.com/token/${token}`
  await run(refresh)
}
initialize().catch(()=>text('status','GOKE could not be loaded. Please reload to try again.'))
