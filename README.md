# Goke Token liquidity on BSC

Goke Token is the app brand. The linked contract reports PAXI as both its name and symbol. For empty pools the app targets $0.001 per PAXI, assuming USDC and USDT are $1 each. For BNB, CAKE, ETH and BTCB enter the current USD price manually. This calculation sets an initial ratio, not a price floor.

PancakeSwap V2 on BNB Smart Chain (56). [PAXI](https://bscscan.com/token/0xeda04581461bc308e60052fe489e20c3f78d6e4e) · [WBNB pair](https://bscscan.com/address/0x149b138053d80d8d082409c8eec4702b14f9ad08) · [Router](https://bscscan.com/address/0x10ed43c718714eb63d5aa57b78b54704e256024e)

Use Node 22.12+ and run `npm ci`, then `npm run dev`. Run `npm test` for quote tests and `npm run build` for static hosting of `dist/` over HTTPS.

Each PancakeSwap V2 pair holds separate reserves. Connect a browser wallet, select the pairing asset and enter its deposit. Check the calculated PAXI amount, approve each required asset and confirm the liquidity transaction. The router creates the pair if missing and sends LP tokens to your wallet. Use Remove to redeem LP tokens for a share of both assets.

For funded pools the app calculates matching PAXI from reserves. Verify the ratio before signing. The router wraps and unwraps BNB. Leave BNB for gas. Quotes use the last refresh and assume standard token transfers without taxes. Router minimums allow 0.5% slippage with a ten-minute deadline.
