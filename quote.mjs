// All supported assets and USD inputs use 18 decimal places.
export function launchAmount(amount, usdPerAsset) {
  if (usdPerAsset <= 0n) throw Error('Enter the current USD price of the pair token.')
  return amount * usdPerAsset * 1000n / 10n**18n
}

export function quote(pool, amount, removing, initial) {
  const empty = !pool.supply && !pool.base && !pool.paxi
  if (empty && (removing || !initial)) throw Error('Enter both starting amounts.')
  if (!empty && (!pool.base || !pool.paxi || !pool.supply)) throw Error('Pool unavailable.')
  const base = removing ? amount * pool.base / pool.supply : amount
  const paxi = empty ? initial : removing ? amount * pool.paxi / pool.supply : amount * pool.paxi / pool.base
  const minPaxi = paxi * 995n / 1000n
  const minBase = base * 995n / 1000n
  if (minPaxi <= 0n || minBase <= 0n || (empty && base*paxi < 1002001n)) throw Error('Increase the amount.')
  return {base,paxi,minBase,minPaxi}
}
