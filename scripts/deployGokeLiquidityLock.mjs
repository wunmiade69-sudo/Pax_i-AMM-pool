import { ContractFactory, JsonRpcProvider, Wallet } from 'ethers'
import { readFileSync } from 'node:fs'

// ---------------------------------------------------------------------------
// GokeLiquidityLock deployment script
// ---------------------------------------------------------------------------
// Usage:
//   PRIVATE_KEY=0x... RPC_URL=https://bsc-rpc.publicnode.com LP_TOKEN=0x... \
//     LOCK_DURATION=7776000 node scripts/deployGokeLiquidityLock.mjs
//
// LOCK_DURATION is in seconds. Minimum is 30 days (2592000 seconds).
// Example: 90 days = 7776000, 180 days = 15552000, 1 year = 31536000
//
// Steps after deployment:
// 1. The owner transfers 100% of the PancakeSwap V2 LP tokens to the deployed
//    wrapper address.
// 2. The owner calls lock(duration) on the wrapper.
// 3. After the lock expires, the owner calls PinkLock's withdraw to reclaim the LP.
// ---------------------------------------------------------------------------

const PRIVATE_KEY = process.env.PRIVATE_KEY
const RPC_URL = process.env.RPC_URL || 'https://bsc-rpc.publicnode.com'
const LP_TOKEN = process.env.LP_TOKEN // PancakeSwap V2 pair (LP token) address
const LOCK_DURATION = process.env.LOCK_DURATION // seconds, e.g. 7776000 for 90 days

if (!PRIVATE_KEY) {
  console.error('Missing PRIVATE_KEY env var')
  process.exit(1)
}
if (!LP_TOKEN) {
  console.error('Missing LP_TOKEN env var (PancakeSwap V2 pair / LP token address)')
  process.exit(1)
}
if (!LOCK_DURATION) {
  console.error('Missing LOCK_DURATION env var (seconds)')
  process.exit(1)
}

const duration = BigInt(LOCK_DURATION)
const MIN_DURATION = 30n * 24n * 60n * 60n // 30 days

if (duration < MIN_DURATION) {
  console.error('LOCK_DURATION must be at least 30 days (2592000 seconds)')
  process.exit(1)
}

async function main() {
  const provider = new JsonRpcProvider(RPC_URL)
  const wallet = new Wallet(PRIVATE_KEY, provider)
  const owner = wallet.address
  console.log('Deploying GokeLiquidityLock from:', owner)

  const solcInput = readFileSync('contracts/GokeLiquidityLock.sol', 'utf8')

  // Compile on the fly with solc (matches the project's compile.mjs approach)
  const solc = (await import('solc')).default
  const input = {
    language: 'Solidity',
    sources: { 'GokeLiquidityLock.sol': { content: solcInput } },
    settings: {
      evmVersion: 'paris',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } }
    }
  }

  // Resolve OpenZeppelin imports from node_modules
  const output = JSON.parse(
    solc.compile(JSON.stringify(input), {
      import: (file) => ({
        contents: readFileSync(`node_modules/${file}`, 'utf8')
      })
    })
  )

  if (output.errors?.some((e) => e.severity === 'error')) {
    console.error(output.errors.map((e) => e.formattedMessage).join('\n'))
    process.exit(1)
  }

  const contract = output.contracts['GokeLiquidityLock.sol']['GokeLiquidityLock']
  const factory = new ContractFactory(contract.abi, contract.evm.bytecode.object, wallet)

  const lock = await factory.deploy(LP_TOKEN)
  await lock.waitForDeployment()

  const address = await lock.getAddress()
  console.log('GokeLiquidityLock deployed to:', address)
  console.log('LP token:', LP_TOKEN)
  console.log('Lock duration (seconds):', duration.toString())
  console.log('Unlock time (approx):', (Math.floor(Date.now() / 1000) + Number(duration)).toString())
  console.log('')
  console.log('Next steps:')
  console.log('  1. Transfer 100% of the PancakeSwap V2 LP tokens to:', address)
  console.log('  2. Call lock(duration) as the owner')
  console.log('  3. After expiry, call PinkLock withdraw to reclaim the LP')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
