import test from 'node:test'
import assert from 'node:assert/strict'
import {compile} from '../compile.mjs'
import {ContractFactory,JsonRpcProvider} from 'ethers'
import {spawn} from 'node:child_process'
import {once} from 'node:events'

test('LP tokens cannot be withdrawn early and only the depositor can redeem',async t=>{
  const {GokeLiquidityLock,GokeToken}=compile()
  assert.ok(GokeLiquidityLock)
  // The vault accepts any ERC-20 LP token; use GOKE locally as a stand-in for a pair token.
  const node=spawn(`node_modules/@foundry-rs/anvil-${process.platform}-${process.arch}/bin/anvil`,['--port','0','--chain-id','56'])
  t.after(()=>node.kill())
  let output=''
  while(!output.includes('Listening on'))output+=(await once(node.stdout,'data'))[0]
  const rpc=new JsonRpcProvider('http://'+output.match(/Listening on (\S+)/)[1],56,{cacheTimeout:-1})
  t.after(()=>rpc.destroy())
  const owner=await rpc.getSigner(0),stranger=await rpc.getSigner(1)
  const deploy=async(artifact,...args)=>new ContractFactory(artifact.abi,artifact.evm.bytecode.object,owner).deploy(...args).then(c=>c.waitForDeployment())
  const lp=await deploy(GokeToken)
  const vault=await deploy(GokeLiquidityLock)
  const now=(await rpc.getBlock('latest')).timestamp
  const amount=1000n
  await (await lp.approve(vault.target,amount*3n)).wait()
  await assert.rejects(vault.lock.staticCall(lp.target,amount,now+10))
  const unlockAt=now+30*86400+30
  await (await vault.lock(lp.target,amount,unlockAt)).wait()
  const id=1n
  const record=await vault.getLock(id)
  assert.equal(record.owner,owner.address)
  assert.equal(record.amount,amount)
  assert.equal(record.unlockAt,BigInt(unlockAt))
  await assert.rejects(vault.connect(stranger).withdraw.staticCall(id),/Not lock owner/)
  await assert.rejects(vault.withdraw.staticCall(id),/Lock active/)
  await rpc.send('evm_setNextBlockTimestamp',[unlockAt]);await rpc.send('evm_mine',[])
  await (await vault.withdraw(id)).wait()
  assert.equal(await lp.balanceOf(owner.address),10n**27n)
  assert.equal(await lp.balanceOf(vault.target),0n)
  assert.equal((await vault.getLock(id)).amount,0n)
})
