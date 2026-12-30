# Goke Token — BNB Smart Chain

`contracts/Goke.sol` contains a fixed-supply OpenZeppelin ERC20 and a three-batch presale. The presale creates its own GOKE token. It has no connection to PAXI.

## Local preview

With Node 22.12+ on Linux, run `npm ci`, `npm test`, `npm run dev`. `node compile.mjs` writes ABI and bytecode to `contracts.json`. `npm run build` produces the static site in `dist/`. The tests use local Anvil with a stand-in for BSC USDC. Without a configured sale, the site previews amounts and disables transactions.

## Deployment parameters

Deploy **GokePresale** once on chain 56, not GokeToken separately. Confirm these immutable constructor arguments before signing:

- `recipient`: public treasury address for proceeds and non-sale supply.
- `boundaries`: four increasing UTC Unix timestamps (seconds): three batch starts and the exclusive end of batch 3. The first must be in the future.
- `allocations`: three positive whole GOKE amounts totaling at most 1 billion. No carryover. After batch 3 anyone may call `releaseUnsold()` to send leftovers to the treasury.

Verify both contracts and the treasury before setting `VITE_GOKE_PRESALE` in `.env.local` to the public presale address and rebuilding. The liquidity page resolves GOKE from `token()` on this presale.

## Terms

All three batches charge a 3% purchase fee on top of the subtotal, rounded up to the smallest [BSC USDC](https://bscscan.com/token/0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d) unit. For 1,000 GOKE, approve 1.03 USDC and buy with a 1 USDC subtotal. The treasury receives the full 1.03 USDC. Gas is separate. The receipt can be printed or retrieved using the purchase transaction hash.

Each wallet is limited to 1% of each batch. The treasury records off-chain eligibility decisions using `setEligibility(wallet, expiry)` with Unix seconds or zero to revoke. This does not screen buyers automatically or establish compliance in any country. The sale delivers GOKE immediately without automatic refunds, vesting or liquidity provision. The contracts have not been independently audited.
