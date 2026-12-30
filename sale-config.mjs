export const saleAddress = import.meta.env.VITE_GOKE_PRESALE
export const saleAbi = [
  'function token() view returns(address)', 'function USDC() view returns(address)',
  'function activeBatch() view returns(uint256)', 'function buy(uint256,uint256)',
  ...['caps','times','sold'].map(name=>`function ${name}(uint256) view returns(uint256)`)
]
