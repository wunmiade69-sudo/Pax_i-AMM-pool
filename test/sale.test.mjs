import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {ContractFactory, Contract, JsonRpcProvider,keccak256,AbiCoder,toBeHex} from 'ethers'
import {compile} from '../compile.mjs'

test('three timed batches deliver immediately and settle to treasury',async t=>{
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
  const sale = await deploy(GokePresale,treasury,[start,start+100,start+200,start+300],[100000,200000,300000])
  const token = new Contract(await sale.token(),GokeToken.abi,buyer)
  assert.equal(await token.symbol(),'GOKE')
  assert.equal(await token.totalSupply(),1000000000n*unit)
  assert.equal(await token.balanceOf(sale.target),600000n*unit)
  // Local-only payment stand-in with the same 18 decimals.
  const mock = await deploy(GokeToken)
  const usdc = new Contract(await sale.USDC(),GokeToken.abi,buyer)
  await rpc.send('anvil_setCode',[usdc.target,await rpc.getCode(mock.target)])
  const balanceSlot = keccak256(AbiCoder.defaultAbiCoder().encode(['address','uint256'],[buyer.address,0]))
  await rpc.send('anvil_setStorageAt',[usdc.target,balanceSlot,toBeHex(10n*unit,32)])
  await assert.rejects(sale.buy.staticCall(1,unit))
  const advance = async time=>{
    await rpc.send('evm_setNextBlockTimestamp',[time])
    await rpc.send('evm_mine',[])
  }
  await advance(start)
  await assert.rejects(sale.buy.staticCall(1,unit),/Eligibility/)
  await assert.rejects(sale.setEligibility.staticCall(buyer.address,start+300),/Treasury/)
  const reviewer = sale.connect(await rpc.getSigner(1))
  await (await reviewer.setEligibility(buyer.address,start+100)).wait()
  await assert.rejects(sale.buy.staticCall(1,unit))
  const approval = await (await usdc.approve(sale.target,6n*unit)).wait()
  await assert.rejects(sale.releaseUnsold.staticCall())
  await assert.rejects(sale.buy.staticCall(1,unit+1n))
  for (let i=1;i<=3;i++) {
    if(i>1) {
      await advance(start+100*(i-1))
      await assert.rejects(sale.buy.staticCall(i,unit),/Eligibility/)
      await (await reviewer.setEligibility(buyer.address,start+100*i)).wait()
    }
    await assert.rejects(sale.buy.staticCall(i+1,unit))
    const tx = await (await sale.buy(i,unit)).wait()
    await assert.rejects(sale.buy.staticCall(i,BigInt(i-1)*unit+1n),/Wallet limit/)
    const {purchaseReceipt} = await import('../receipt.mjs')
    const [record] = (await purchaseReceipt(rpc,sale.target,tx.hash)).entries
    assert.equal(record.buyer,buyer.address)
    assert.equal(record.batch,i)
    assert.equal(record.received,1000n*unit)
    assert.equal(record.paid,unit)
    assert.equal(record.fee,3n*unit/100n)
    assert.equal(record.total,103n*unit/100n)
    await assert.rejects(purchaseReceipt(rpc,sale.target,approval.hash),/No purchase/)
    await assert.rejects(purchaseReceipt(rpc,token.target,tx.hash),/No purchase/)
    assert.equal(await token.balanceOf(buyer.address),BigInt(i)*1000n*unit)
    assert.equal(await usdc.balanceOf(treasury),BigInt(i)*103n*unit/100n)
  }
  await advance(start+300)
  await assert.rejects(sale.buy.staticCall(3,unit))
  await (await sale.releaseUnsold()).wait()
  assert.equal(await token.balanceOf(treasury),999997000n*unit)
  await (await token.transfer(treasury,unit)).wait()
  assert.equal(await token.balanceOf(buyer.address),2999n*unit)
})
