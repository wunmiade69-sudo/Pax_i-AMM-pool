# Goke — BNB Smart Chain

**Goke means “to rise.”** Project Goke is the main product; Goke Token (GOKE) is the project’s own currency. The mark carries that meaning. The brand also draws on the biblical Hebrew word קוּם (_qûm_), “to rise” or “stand up.”

`contracts/Goke.sol` contains a fixed-supply OpenZeppelin ERC20, a three-batch presale and an independent LP-token lock contract. The presale creates its own GOKE token. It has no connection to PAXI.

## Local preview

With Node 22.12+ on Linux, run `npm ci`, `npm test`, `npm run dev`. `node compile.mjs` writes ABI and bytecode to `contracts.json`. `npm run build` produces the static site in `dist/`, and `npm start` serves the built site plus the rewards API. The tests use local Anvil with stand-ins for BSC USDC and USDT. Without a configured sale, the site previews amounts and disables transactions.

The pages are:

- `/` — presale calculator, purchase flow and printable receipts.
- `/liquidity.html` — add/remove PancakeSwap V2 liquidity and buy or sell GOKE through USDC, USDT and other listed pairs, including a USDT quick-buy control.
- `/task.html` — daily check-in, streak bonus and social tasks for verified presale buyers.
- `/lock.html` — lock PancakeSwap V2 LP tokens until a fixed date or permanently, then withdraw after unlock.
- `/admin.html` — operator page for campaign links, task point values, conversion rate, submission review, wallet freeze controls and payout CSV export. It is not linked anywhere on the public site; open `/admin.html` directly. The page sends `noindex,nofollow` metadata and Vercel adds an `X-Robots-Tag: noindex, nofollow` header.
- `/terms.html` — plain-language terms for the presale, tasks, liquidity and lock pages.
- `/privacy.html` — privacy policy covering wallet sign-in, buyer verification, task records, hashed-IP abuse signals, browser storage, retention and admin auth.
- `/whitepaper.html` — project overview, token facts, presale, liquidity, lock, tasks, security and deployment status. Every page’s header navigation has Presale, Liquidity, Tasks, Lock and Whitepaper. Terms and Privacy links live in the footer, except each legal page’s own link. Below 920px the header collapses to a hamburger menu containing the same links.

## Environment and startup

Create an ignored `.env.local` for local settings (never commit secrets):

```dotenv
# Public contract addresses (build-time variables, rebuild after changing)
VITE_GOKE_PRESALE=0x...
VITE_GOKE_LOCK=0x...

# Server-side verification and admin access
# GOKE_PRESALE defaults to VITE_GOKE_PRESALE; override here if needed.
ADMIN_PASSWORD=at-least-12-characters-long
# Optional Supabase admin sign-in (server-side only)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-public-anon-key
SUPABASE_ADMIN_ROLE=admin
# Optional: REWARD_SECRET, REWARD_DATA_DIR, BSC_RPC, TRUST_PROXY=1, PORT, HOST
```

- `npm run dev` starts Vite and embeds the rewards API middleware. `npm run build && npm start` runs the production server (`server/start.mjs`).
- Admin access stays disabled until either Supabase admin auth is configured or `ADMIN_PASSWORD` has at least 12 characters. There is no default password or admin role.
- `REWARD_DATA_DIR` defaults to `data/` (ignored by git). The local SQLite database and a generated `.session-secret` live there.
- Buyer verification needs a configured presale address. The API reads confirmed `Purchased` events from the presale contract over BSC RPC and matches the signed-in wallet. Without a configured sale address, `/api/buyer/verify` returns `503` and tasks remain locked.

## Supabase admin role

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` on the Node rewards host to enable Supabase admin sign-in. Use only the public anon key; never put the service role key in the website or in server environment variables used by the app.

1. Create an admin user in Supabase Authentication.
2. Set that user's **app metadata** role, not user metadata:
   ```json
   { "role": "admin" }
   ```
   In the dashboard this is the user's raw app metadata; via the Supabase Admin API it is `app_metadata`. An `app_metadata.roles` array containing the role is also accepted.
3. Set `SUPABASE_ADMIN_ROLE` if you want a role name other than `admin`, then restart the Node host.
4. The admin page asks for the Supabase email and password. The server signs in through Supabase and checks the role before issuing access. Every admin API request validates the Supabase access token with `/auth/v1/user` and re-checks `app_metadata.role`. `user_metadata` and Supabase's default `user.role` (`authenticated`) are ignored.
5. Supabase access tokens expire on the project's token lifetime; sign in again when prompted. If `ADMIN_PASSWORD` is also set, the admin page keeps a collapsed password fallback. Remove `ADMIN_PASSWORD` to force Supabase-only admin access.

If Supabase is not configured, the existing `ADMIN_PASSWORD` sign-in still works. The admin page reads the available methods from `GET /api/admin/config`.

## Vercel

Import this directory as a Vite project on Vercel (Node 22.12+). Use the assigned `vercel.app` address. `vercel.json` builds `dist/` and routes `/api/*` through `api/rewards.mjs`. Set `VITE_GOKE_PRESALE` and `VITE_GOKE_LOCK` on Vercel once deployed, then rebuild.

Run `npm ci`, `npm run build`, then `npm start` on a persistent Node host behind HTTPS. Keep `REWARD_DATA_DIR` on a durable volume. Set `SITE_ORIGIN` to the exact Vercel site origin, `GOKE_PRESALE` to the same sale address, and configure Supabase admin auth or `ADMIN_PASSWORD`, plus a stable random `REWARD_SECRET` (32+ characters) there. Enable `TRUST_PROXY=1` only behind a trusted proxy that validates forwarded IPs.

Set `REWARDS_ORIGIN` in Vercel to that separate HTTPS Node origin, without `/api`, and redeploy. Without it the API returns 503. Supabase admin environment variables belong on the Node host, not in the Vercel static project. Never use ephemeral Vercel function storage for the database. Keep previews separate from live rewards data.

## Deployment parameters

Deploy **GokePresale** once on chain 56, not GokeToken separately. Confirm these immutable constructor arguments before signing:

- `recipient`: public treasury address for proceeds and non-sale supply.
- `firstStart`: one future UTC Unix timestamp in seconds for the January 15, 2027 opening. Confirm the exact time before deploying.
- `allocations`: three positive whole GOKE amounts totaling at most 1 billion. Batch allocations: **50,000,000 / 100,000,000 / 150,000,000 GOKE** (300,000,000 total), with the remaining 700,000,000 GOKE sent to `recipient` at deployment. At 0.001 USDC or USDT per GOKE the maximum subtotals are $50,000 / $100,000 / $150,000 ($300,000 total) before the 3% fee, which is added on top. Each batch stays open indefinitely until fully sold. The final purchase schedules the next opening exactly 172,800 seconds later, with no admin action. Batch 3 sellout ends the sale. There is no early release of unsold tokens. This version's `buy(batch, payment, asset)` and `Purchased` event add the payment asset; use it with the matching UI, receipt parser and buyer verification backend.

Deploy **GokeLiquidityLock** separately and set `VITE_GOKE_LOCK` to its address. The lock contract is independent of GOKE and accepts any ERC-20 LP token. Minimum lock term is 30 days. Passing `type(uint64).max` as `unlockAt` makes a permanent lock. There is no admin early-withdraw path; only the original owner can withdraw after the unlock time.

Verify the contracts and treasury before setting `VITE_GOKE_PRESALE` and `VITE_GOKE_LOCK` in `.env.local` and rebuilding. The liquidity, lock and task pages resolve GOKE from `token()` on the presale.

## Presale terms

The presale accepts [BSC USDC](https://bscscan.com/token/0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d) or [BSC USDT](https://bscscan.com/token/0x55d398326f99059ff775485246999027b3197955). Call `buy(batch, payment, asset)` with the chosen token address. All three batches charge a 3% purchase fee on top of the subtotal, rounded up to the smallest unit of the payment token. For 1,000 GOKE, approve 1.03 USDC or 1.03 USDT and buy with a 1 USDC or 1 USDT subtotal. The treasury receives the full 1.03 in whichever token you pay. Gas is separate. Receipts record the payment token and can be printed or retrieved using the purchase transaction hash.

Batch allocations are First 50 million GOKE (maximum $50,000 subtotal), Second 100 million GOKE (maximum $100,000 subtotal) and Third 150 million GOKE (maximum $150,000 subtotal) — 300 million GOKE and $300,000 subtotal in total. With the 3% fee added, the maximum total paid across all three batches is $309,000. The Presale page shows these allocations until the contract is configured, then shows the on-chain allocations and sold amounts. GOKE purchases are recorded to a presale vesting schedule that starts at the DEX launch; tokens unlock gradually (3-month cliff, then monthly unlocks) and are claimed by the buyer. Until vesting is configured, purchases are delivered immediately.

Each wallet is limited to 1% of each batch. The treasury records off-chain eligibility decisions using `setEligibility(wallet, expiry)` with Unix seconds or zero to revoke. This does not screen buyers automatically or establish compliance in any country. Until vesting is configured, purchases are delivered immediately. Once vesting is configured, purchases are recorded to the vesting schedule and claimed gradually. All purchases are final without automatic refunds or liquidity provision. The contracts have not been independently audited.

## Task and reward rules

- **Only verified buyers participate.** A wallet needs a confirmed `Purchased` event from the configured presale contract, matched to the signed-in wallet. Check-in and task endpoints reject all other wallets with HTTP 403, and the task UI locks those controls.
- Wallet sign-in uses a free EIP-191 signature of a server nonce. The API issues an HMAC-signed Bearer token; there is no cookie, no private key and no gas cost.
- Daily check-in: 10 points by default once per UTC day. Every seventh consecutive day adds a 100-point bonus by default (170 points total on day seven). Missed days reset the streak. The Task admin can change the values within fixed limits.
- Social tasks: 50 points by default each. The catalog covers X follow, like, repost, comment and publish-a-post, plus Telegram join and share. Submissions stay pending until an admin approves them; approval credits points once. The current social task value is editable in the Task admin within fixed limits.
- The Tasks page reads the current check-in, streak and social point values from the API and shows them dynamically. Changing a value affects future check-ins and approvals only; already credited points are unchanged.
- Duplicate controls: one submission per task per wallet, one consistent handle per platform per wallet, handle and URL uniqueness across wallets, a short submission cooldown, manual review, admin wallet freeze, hashed-IP shared-network flags after more than five wallets in 24 hours. These flags are risk signals, not proof of abuse.
- Campaign links (official X profile, latest X post, Telegram group and optional hashtag) are configured in `/admin.html`. Do not use placeholder or unowned accounts. Social checks are manual review, not automated X/Telegram verification.
- Points conversion defaults to **0 GOKE per 1,000 points**. The admin can change it later. Changing it only updates displayed estimates and the CSV payout file; the app never transfers tokens automatically.

## Payout workflow

1. Admin reviews pending social submissions and approves or rejects with a reason.
2. Set the conversion rate in `/admin.html` (0 keeps all payouts at 0).
3. Use **Export payout CSV** for the latest wallet points, estimated GOKE reward, buyer verification status, risk flags and frozen status. The CSV protects against spreadsheet formula injection.
4. Freeze wallets with suspected abuse before exporting; review risk flags manually. There is no automatic proof-of-abuse decision.
5. Pay out manually outside the app after your own compliance and tax review.

## Liquidity and lock usage

- Add liquidity on `/liquidity.html` (first deposit sets the pool price; keep the $0.001-per-GOKE target in mind) or swap GOKE directly through the pool with 0.5% slippage.
- Lock LP tokens on `/lock.html`: choose the pair, enter an LP amount, pick a term (90 days, 180 days, 1 year or permanent), approve the lock contract, then confirm the lock.
- Save the lock ID. The Withdraw tab shows the owner, amount and unlock date, and enables withdrawal only for the owner after unlock. Permanent locks can never be withdrawn.
- LP locking does not protect against impermanent loss, price changes or underlying pool issues.

## PinkLock liquidity lock wrapper (`contracts/GokeLiquidityLock.sol`)

**The custodian of the locked LP tokens is PinkLock V2, not this contract.**

`GokeLiquidityLock` is a thin owner-only wrapper around PinkLock V2 (the recognized
third-party on-chain locker) on BNB Smart Chain. The wrapper initiates the lock and
can reclaim it after expiry, but custody of the LP tokens rests with PinkLock V2 once
locked.

### Deployment and usage

1. Deploy `GokeLiquidityLock` with the PancakeSwap V2 pair (LP token) address as the
   constructor argument. The deployer becomes the owner and beneficiary.
2. The owner **approves the wrapper** to spend their LP tokens (no manual pre-transfer
   needed — the wrapper pulls the LP into itself via `transferFrom` inside `lock()`).
3. The owner calls `lock(duration)` on the wrapper. The wrapper pulls ALL LP tokens
   held by the owner into itself, approves PinkLock V2, then calls PinkLock's
   `lock(owner(), lpToken, true, amt, block.timestamp + duration, "Goke DEX LP lock")`.
   The owner is the beneficiary recorded by PinkLock and can withdraw directly from
   PinkLock after expiry.
4. `lock(duration)` can only be called once. `duration` must be at least 30 days.
   Default duration is `63072000` seconds (2 years), matching the site's
   "Liquidity Locked 2Y" badge.
5. After the lock expires, the owner calls `unlock()` on the wrapper, which calls
   PinkLock's `unlock(lockId)` to reclaim the LP back to the owner (planned for
   migration to the project's own chain in Phase 3).

### Safety

- PinkLock V2 BSC address used:
  `0x407993575c91ce7643a4d4cCACc9A98c36eE1BBE` (verified on BscScan write ABI).
  Confirm against PinkLock's official docs before mainnet deployment.
- `lock()` is one-time only and gated by `onlyOwner`.
- `getLockDetails()` returns `(lpToken, pinkLock, beneficiary, unlockTime, lockId, isLocked)`.
- Custody rests with PinkLock V2 once locked; the wrapper never holds the LP long-term.

## Tests

`npm test` runs the presale, quote, LP lock, rewards, Supabase admin, HTTP API and Vercel forwarding suites. The lock test deploys the compiled contracts to local Anvil and verifies minimum-term enforcement, owner-only withdrawal and redemption after unlock. `node --test test/rewards.test.mjs test/api.test.mjs test/supabase.test.mjs` is a faster subset that uses the experimental `node:sqlite` module.
