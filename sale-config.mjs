export const saleAddress = import.meta.env?.VITE_GOKE_PRESALE
export const lockAddress = import.meta.env?.VITE_GOKE_LOCK
export const USDC = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'
export const USDT = '0x55d398326f99059ff775485246999027b3197955'
export const stableSymbol = asset => {
  const value = String(asset || '').toLowerCase()
  return value === USDC ? 'USDC' : value === USDT ? 'USDT' : ''
}
export const saleAbi = [
  'event Purchased(address indexed buyer,uint256 indexed batch,address indexed asset,uint256 paid,uint256 fee,uint256 received)',
  'event Vested(address indexed buyer,uint256 indexed batch,uint256 amount)',
  'event Claimed(address indexed buyer,uint256 amount)',
  'event VestingConfigured(uint256 indexed dexLaunchAt,uint256 cliff,uint256 interval,uint256 unlocks)',
  'function eligibleUntil(address) view returns(uint256)',
  'function purchased(uint256,address) view returns(uint256)',
  'function token() view returns(address)', 'function USDC() view returns(address)', 'function USDT() view returns(address)',
  'function activeBatch() view returns(uint256)', 'function buy(uint256,uint256,address)',
  ...['caps','times','sold'].map(name=>`function ${name}(uint256) view returns(uint256)`),
  'function dexLaunchAt() view returns(uint256)',
  'function vestingCliff() view returns(uint256)',
  'function vestingInterval() view returns(uint256)',
  'function vestingUnlocks() view returns(uint256)',
  'function vested(address) view returns(uint256)',
  'function claimed(address) view returns(uint256)',
  'function unlockableAmount(address) view returns(uint256)',
  'function claimVesting()',
  'function setVesting(uint256,uint256,uint256,uint256)'
]
