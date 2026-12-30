import test from 'node:test'
import assert from 'node:assert/strict'
import {quote,launchAmount} from '../quote.mjs'
test('launch at $0.001 for stable and volatile pairs',()=>{
  const unit = 10n**18n
  assert.equal(launchAmount(100n*unit,unit),100000n*unit)
  assert.equal(launchAmount(unit/2n,600n*unit),300000n*unit)
  assert.throws(()=>launchAmount(unit,0n))
})
const pool = {base:10000n,paxi:50000n,supply:20000n}
test('match the pool with 0.5% slippage bounds',()=>{
  assert.deepEqual(quote(pool,1000n,false),{base:1000n,paxi:5000n,minBase:995n,minPaxi:4975n})
})
test('redeem a tenth of supply',()=>{
  assert.deepEqual(quote(pool,2000n,true),quote(pool,1000n,false))
})
test('reject dust and empty pools',()=>{
  assert.throws(()=>quote(pool,1n,true))
  assert.throws(()=>quote({...pool,base:0n},100n,false))
})
test('initial liquidity requires both inputs and cannot be withdrawn before mint',()=>{
  const empty = {base:0n,paxi:0n,supply:0n}
  assert.throws(()=>quote(empty,10000n,false))
  assert.throws(()=>quote(empty,10000n,true,50000n))
  assert.deepEqual(quote(empty,10000n,false,50000n),quote(pool,10000n,false))
})
