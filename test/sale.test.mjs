import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {ContractFactory, Contract, JsonRpcProvider,keccak256,AbiCoder,toBeHex} from 'ethers'
import {compile} from '../compile.mjs'

test('sellouts trigger 48-hour gaps, immediate delivery and final closure',async t=>{
  const {GokePresale,GokeToken} = compile()
  const node = spawn(`node_modules/@foundry-rs/anvil-${process.platform}-${process.arch}/bin/anvil`,['--port','0','--chain-id','56'])
  t.after(()=>node.kill())
  let output = ''
  while (!output.includes('Listening on')) output += (await once(node.stdout,'data'))[0]
  const rpc = new JsonRpcProvider('http://'+output.match(/Listening on (\S+)/)[1],56,{cacheTimeout:-1})
  t.after(()=>rpc.destroy())
  const buyer = await rpc.getSigner(0), treasury = (await rpc.getSigner(1)).address
  const deploy = async (artifact,...args)=>{
    const instance = await new ContractFactory(artifact.abi,artifact.evm.bytecode.object,buyer).deploy(...args)
    return instance.waitForDeployment()
  }
  const unit = 10n**18n
  const start = (await rpc.getBlock('latest')).timestamp + 100
  const sale = await deploy(GokePresale,treasury,start,[100000,200000,300000])
  assert.equal(await sale.times(1),0n)
  assert.equal(await sale.times(2),0n)
  const token = new Contract(await sale.token(),GokeToken.abi,buyer)
  assert.equal(await token.symbol(),'GOKE')
  assert.equal(await token.totalSupply(),1000000000n*unit)
  assert.equal(await token.balanceOf(sale.target),600000n*unit)
  assert.equal((await sale.USDC()).toLowerCase(),'0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d')
  assert.equal((await sale.USDT()).toLowerCase(),'0x55d398326f99059ff775485246999027b3197955')
  // Local-only payment stand-ins with the same 18 decimals.
  const mock = await deploy(GokeToken)
  const mockCode = await rpc.getCode(mock.target)
  const usdc = new Contract(await sale.USDC(),GokeToken.abi,buyer)
  const usdt = new Contract(await sale.USDT(),GokeToken.abi,buyer)
  await rpc.send('anvil_setCode',[usdc.target,mockCode])
  await rpc.send('anvil_setCode',[usdt.target,mockCode])
  const balanceSlot = keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256'],[buyer.address,0]))
  for (const stable of [usdc,usdt]) await rpc.send('anvil_setStorageAt',[stable.target,balanceSlot,toBeHex(10n*unit,32)])
  await assert.rejects(sale.buy.staticCall(1,unit,usdc.target))
  await assert.rejects(sale.buy.staticCall(1,unit,'0x000000000000000000000000000000000000dEaD'),/Unsupported asset/)
  const advance = async time=>{
    const t = typeof time === 'bigint' ? '0x'+time.toString(16) : time
    await rpc.send('evm_setNextBlockTimestamp',[t])
    await rpc.send('evm_mine',[])
  }
  await advance(start)
  await assert.rejects(sale.buy.staticCall(1,unit,usdc.target),/Eligibility/)
  await assert.rejects(sale.setEligibility.staticCall(buyer.address,start+300),/Treasury/)
  const reviewer = sale.connect(await rpc.getSigner(1))
  await (await reviewer.setEligibility(buyer.address,start+100)).wait()
  await assert.rejects(sale.buy.staticCall(1,unit,usdc.target))
  const approval = await (await usdc.approve(sale.target,6n*unit)).wait()
  const usdtApproval = await (await usdt.approve(sale.target,6n*unit)).wait()
  await assert.rejects(sale.buy.staticCall(1,unit+1n,usdc.target),/Wallet limit/)
  await assert.rejects(sale.buy.staticCall(1,unit+1n,usdt.target),/Wallet limit/)
  await advance(start+100)
  await assert.rejects(sale.buy.staticCall(1,unit,usdt.target),/Eligibility/)
  await (await reviewer.setEligibility(buyer.address,start+1000000)).wait()
  const soldSlot = BigInt(GokePresale.storageLayout.storage.find(v=>v.label==='sold').slot)
  const payments = [usdc,usdt,usdc]
  let usdcTotal = 0n, usdtTotal = 0n
  for (let i=1;i<=3;i++) {
    const pay = payments[i-1]
    await advance((await rpc.getBlock('latest')).timestamp+200000)
    assert.equal(await sale.activeBatch(),BigInt(i))
    if(i<3) assert.equal(await sale.times(i),0n)
    await assert.rejects(sale.buy.staticCall(i+1,unit,pay.target))
    // Simulate prior buyers, leaving 1,000 GOKE for the last real transaction.
    const slot = soldSlot + BigInt(i-1)
    await rpc.send('anvil_setStorageAt',[sale.target,toBeHex(slot,32),toBeHex(await sale.caps(i-1)-1000n*unit,32)])
    const tx = await (await sale.buy(i,unit,pay.target)).wait()
    assert.equal(await sale.activeBatch(),0n)
    const end = (await rpc.getBlock(tx.blockNumber)).timestamp
    if(i<3) {
      const next = end+172800
      assert.equal(await sale.times(i),BigInt(next))
      await advance(next-1)
      await assert.rejects(sale.buy.staticCall(i+1,unit,payments[i].target),/Batch closed/)
      await advance(next)
      assert.equal(await sale.activeBatch(),BigInt(i+1))
    }
    const {purchaseReceipt} = await import('../receipt.mjs')
    const [record] = (await purchaseReceipt(rpc,sale.target,tx.hash)).entries
    assert.equal(record.buyer,buyer.address)
    assert.equal(record.batch,i)
    assert.equal(record.asset,pay.target.toLowerCase())
    assert.equal(record.received,1000n*unit)
    assert.equal(record.paid,unit)
    assert.equal(record.fee,3n*unit/100n)
    assert.equal(record.total,103n*unit/100n)
    await assert.rejects(purchaseReceipt(rpc,sale.target,approval.hash),/No purchase/)
    await assert.rejects(purchaseReceipt(rpc,sale.target,usdtApproval.hash),/No purchase/)
    await assert.rejects(purchaseReceipt(rpc,token.target,tx.hash),/No purchase/)
    assert.equal(await token.balanceOf(buyer.address),BigInt(i)*1000n*unit)
    if (pay === usdc) usdcTotal += 103n*unit/100n
    else usdtTotal += 103n*unit/100n
    assert.equal(await usdc.balanceOf(treasury),usdcTotal)
    assert.equal(await usdt.balanceOf(treasury),usdtTotal)
  }
  await advance(start+1100000)
  await assert.rejects(sale.buy.staticCall(3,unit,usdt.target))
  assert.equal(await sale.activeBatch(),0n)
  await (await token.transfer(treasury,unit)).wait()
  assert.equal(await token.balanceOf(buyer.address),2999n*unit)
})

test('vesting records purchases and releases them after the cliff',async t=>{
  const {GokePresale,GokeToken} = compile()
  const node = spawn(`node_modules/@foundry-rs/anvil-${process.platform}-${process.arch}/bin/anvil`,['--port','0','--chain-id','56'])
  t.after(()=>node.kill())
  let output = ''
  while (!output.includes('Listening on')) output += (await once(node.stdout,'data'))[0]
  const rpc = new JsonRpcProvider('http://'+output.match(/Listening on (\S+)/)[1],56,{cacheTimeout:-1})
  t.after(()=>rpc.destroy())
  const buyer = await rpc.getSigner(0), treasury = (await rpc.getSigner(1)).address
  const deploy = async (artifact,...args)=>{
    const instance = await new ContractFactory(artifact.abi,artifact.evm.bytecode.object,buyer).deploy(...args)
    return instance.waitForDeployment()
  }
  const unit = 10n**18n
  const start = (await rpc.getBlock('latest')).timestamp + 100
  const cliff = 90n * 86400n
  const interval = 30n * 86400n
  const unlocks = 12n
  const sale = await deploy(GokePresale,treasury,start,[100000,200000,300000])
  const token = new Contract(await sale.token(),GokeToken.abi,buyer)
  const mock = await deploy(GokeToken)
  const mockCode = await rpc.getCode(mock.target)
  const usdc = new Contract(await sale.USDC(),GokeToken.abi,buyer)
  const usdt = new Contract(await sale.USDT(),GokeToken.abi,buyer)
  await rpc.send('anvil_setCode',[usdc.target,mockCode])
  await rpc.send('anvil_setCode',[usdt.target,mockCode])
  const balanceSlot = keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256'],[buyer.address,0]))
  for (const stable of [usdc,usdt]) await rpc.send('anvil_setStorageAt',[stable.target,balanceSlot,toBeHex(10n*unit,32)])
  const advance = async time=>{
    const t = typeof time === 'bigint' ? '0x'+time.toString(16) : time
    await rpc.send('evm_setNextBlockTimestamp',[t])
    await rpc.send('evm_mine',[])
  }
  await advance(start)
  await assert.rejects(sale.buy.staticCall(1,unit,usdc.target),/Eligibility/)
  const reviewer = sale.connect(await rpc.getSigner(1))
  await (await reviewer.setEligibility(buyer.address,start+1000000)).wait()
  await (await reviewer.setVesting(start,cliff,interval,unlocks)).wait()
  assert.equal(await sale.dexLaunchAt(),BigInt(start))
  assert.equal(await sale.vestingCliff(),cliff)
  await (await usdc.approve(sale.target,6n*unit)).wait()
  await advance(start+100)
  await (await sale.buy(1,unit,usdc.target)).wait()
  // Nothing is delivered immediately while vesting is active.
  assert.equal(await token.balanceOf(buyer.address),0n)
  assert.equal(await sale.vested(buyer.address),1000n*unit)
  assert.equal(await sale.claimed(buyer.address),0n)
  // Before the cliff ends nothing is claimable.
  assert.equal(await sale.unlockableAmount(buyer.address),0n)
  await assert.rejects(sale.claimVesting.staticCall(),/Nothing to claim/)
  // Just after the cliff: the first unlock period is available.
  await advance(BigInt(start) + cliff + 1n)
  let unlockable = await sale.unlockableAmount(buyer.address)
  assert.equal(unlockable,1000n*unit/unlocks)
  await (await sale.claimVesting()).wait()
  assert.equal(await token.balanceOf(buyer.address),unlockable)
  assert.equal(await sale.claimed(buyer.address),unlockable)
  // One full interval later: the second unlock is available.
  await advance(BigInt((await rpc.getBlock('latest')).timestamp) + interval + 1n)
  unlockable = await sale.unlockableAmount(buyer.address)
  assert.equal(unlockable,1000n*unit * 2n / unlocks)
  await (await sale.claimVesting()).wait()
  assert.equal(await token.balanceOf(buyer.address),1000n*unit * 2n / unlocks)
  // Advance past all remaining unlocks: the full amount is claimable.
  await advance(BigInt((await rpc.getBlock('latest')).timestamp) + (unlocks - 2n) * interval + 1n)
  unlockable = await sale.unlockableAmount(buyer.address)
  assert.equal(unlockable,1000n*unit)
  await (await sale.claimVesting()).wait()
  assert.equal(await token.balanceOf(buyer.address),1000n*unit)
  // Nothing left to claim.
  await assert.rejects(sale.claimVesting.staticCall(),/Nothing to claim/)
})
