import {Interface,isHexString} from 'ethers'
import {saleAbi,stableSymbol} from './sale-config.mjs'

const abi = new Interface(saleAbi)
export const purchaseFee = payment => (payment*3n+99n)/100n

export async function purchaseReceipt(provider,address,hash) {
  if (!isHexString(hash,32)) throw Error('Enter a full transaction hash beginning with 0x.')
  let chainId
  try { chainId = (await provider.getNetwork()).chainId } catch { throw Error('The blockchain data could not be loaded. Please try again.') }
  if (chainId !== 56n) throw Error('Switch to BNB Smart Chain and try again.')
  let tx
  try { tx = await provider.getTransactionReceipt(hash) } catch { throw Error('The blockchain data could not be loaded. Please try again.') }
  if (!tx || tx.status !== 1) throw Error('No confirmed transaction was found yet. If it is still pending, try again shortly.')
  const logs = tx.logs.filter(log=>log.address.toLowerCase()===address.toLowerCase() && log.topics[0]===abi.getEvent('Purchased').topicHash)
  if (!logs.length) throw Error('No purchase was found in this transaction. Use the purchase transaction hash, not a token approval.')
  let block
  try { block = await provider.getBlock(tx.blockHash) } catch { throw Error('The blockchain data could not be loaded. Please try again.') }
  if (!block) throw Error('The block details are not available yet. Please try again shortly.')
  let entries
  try {
    entries = logs.map(log=>{
      const {buyer,batch,asset,paid,fee,received} = abi.parseLog(log).args
      if (!stableSymbol(asset)) throw Error('This transaction used a payment token that is not supported.')
      if (fee!==purchaseFee(paid) || received!==paid*1000n) throw Error('The sale terms in this transaction could not be verified.')
      return {buyer,batch:Number(batch),asset:asset.toLowerCase(),paid,fee,received,total:paid+fee,index:log.index}
    })
  } catch (error) {
    if (error?.message?.includes('could not be verified') || error?.message?.includes('not supported')) throw error
    throw Error('The sale details in this transaction could not be read.')
  }
  return {hash:tx.hash,address,height:tx.blockNumber,date:new Date(block.timestamp*1000).toISOString(),entries}
}
