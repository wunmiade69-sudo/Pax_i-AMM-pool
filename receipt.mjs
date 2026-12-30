import {Interface,isHexString} from 'ethers'
import {saleAbi} from './sale-config.mjs'

const abi = new Interface(saleAbi)
export const purchaseFee = payment => (payment*3n+99n)/100n

export async function purchaseReceipt(provider,address,hash) {
  if (!isHexString(hash,32)) throw Error('Enter a full transaction hash beginning with 0x.')
  if ((await provider.getNetwork()).chainId !== 56n) throw Error('Select BNB Smart Chain.')
  const tx = await provider.getTransactionReceipt(hash)
  if (!tx || tx.status !== 1) throw Error('No successful transaction found. If pending, try again later.')
  const logs = tx.logs.filter(log=>log.address.toLowerCase()===address.toLowerCase() && log.topics[0]===abi.getEvent('Purchased').topicHash)
  if (!logs.length) throw Error('No purchase in this transaction. Use the purchase hash, not the approval.')
  const block = await provider.getBlock(tx.blockHash)
  if (!block) throw Error('Block unavailable. Retry shortly.')
  const entries = logs.map(log=>{
    const {buyer,batch,paid,fee,received} = abi.parseLog(log).args
    if (fee!==purchaseFee(paid) || received!==paid*1000n) throw Error('Unexpected sale terms.')
    return {buyer,batch:Number(batch),paid,fee,received,total:paid+fee,index:log.index}
  })
  return {hash:tx.hash,address,height:tx.blockNumber,date:new Date(block.timestamp*1000).toISOString(),entries}
}
