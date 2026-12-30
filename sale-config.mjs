export const saleAddress = import.meta.env?.VITE_GOKE_PRESALE
export const lockAddress = import.meta.env?.VITE_GOKE_LOCK
export const saleAbi = [
  'event Purchased(address indexed buyer,uint256 indexed batch,uint256 paid,uint256 fee,uint256 received)',
  'function eligibleUntil(address) view returns(uint256)',
  'function purchased(uint256,address) view returns(uint256)',
  'function token() view returns(address)', 'function USDC() view returns(address)',
  'function activeBatch() view returns(uint256)', 'function buy(uint256,uint256)',
  ...['caps','times','sold'].map(name=>`function ${name}(uint256) view returns(uint256)`)
]
