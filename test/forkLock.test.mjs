// @ts-check
/**
 * @file BSC mainnet fork test for GokeLiquidityLock.
 *
 * Runs against the REAL PinkLock V2 contract (0x407993575c91ce7643a4d4cCACc9A98c36eE1BBE)
 * on a local anvil fork of BSC mainnet. Does NOT use a mocked PinkLock.
 *
 * Prerequisites:
 *   - Set BSC_RPC_URL env var to a BSC RPC endpoint, e.g.:
 *     export BSC_RPC_URL=https://bsc-rpc.publicnode.com
 *   - Run: node --test test/forkLock.test.mjs
 *
 * Flow:
 *   1. Spin up an anvil node forking BSC mainnet.
 *   2. Deploy a stand-in ERC20 LP token (MockERC20) and mint to owner.
 *   3. Owner approves the GokeLiquidityLock wrapper to spend the LP (needed for
 *      the wrapper's transferFrom pull into itself).
 *   4. Deploy GokeLiquidityLock with the stand-in LP token.
 *   5. Call wrapper.lock(2 years) — pulls LP from owner into wrapper, approves
 *      PinkLock, deposits into PinkLock. Owner is beneficiary.
 *   6. Assert PinkLock lock was created (lockId > 0, isLocked = true).
 *   7. Time-travel past unlockDate.
 *   8. Call wrapper.unlock() — reclaims LP from PinkLock back to owner.
 *   9. Assert owner has LP back.
 */

import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { ethers, ContractFactory, Contract, JsonRpcProvider } from "ethers"

const PINKLOCK = "0x407993575c91ce7643a4d4cCACc9A98c36eE1BBE"
const TWO_YEARS = 63072000 // 63,072,000 seconds = 2 years

test("GokeLiquidityLock locks LP into real PinkLock V2 on BSC fork and unlocks after expiry", async (t) => {
  if (!process.env.BSC_RPC_URL) {
    t.skip("requires BSC_RPC_URL env var to fork BSC mainnet")
    return
  }
  // --- Compile MockERC20 and GokeLiquidityLock ---
  const solcInput = {
    language: "Solidity",
    sources: {
      "MockERC20.sol": { content: readFileSync("contracts/test/MockERC20.sol", "utf8") },
      "GokeLiquidityLock.sol": { content: readFileSync("contracts/GokeLiquidityLock.sol", "utf8") },
    },
    settings: {
      evmVersion: "paris",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  }

  const solc = (await import("solc")).default
  const output = JSON.parse(
    solc.compile(JSON.stringify(solcInput), {
      import: (file) => ({ contents: readFileSync(`node_modules/${file}`, "utf8") }),
    })
  )
  assert.ok(!output.errors?.some((e) => e.severity === "error"), `compilation failed: ${output.errors?.map((e) => e.message).join(" | ")}`)

  const MockERC20 = output.contracts["MockERC20.sol"]["MockERC20"]
  const GokeLiquidityLock = output.contracts["GokeLiquidityLock.sol"]["GokeLiquidityLock"]

  // --- Spin up anvil fork of BSC mainnet ---
  const bscRpc = process.env.BSC_RPC_URL || "https://bsc-rpc.publicnode.com"
  const node = spawn(
    `node_modules/@foundry-rs/anvil-${process.platform}-${process.arch}/bin/anvil`,
    ["--port", "0", "--chain-id", "56", "--fork-url", bscRpc]
  )
  t.after(() => node.kill())
  let outputStr = ""
  while (!outputStr.includes("Listening on")) outputStr += (await once(node.stdout, "data"))[0]
  const rpc = new JsonRpcProvider(
    `http://${outputStr.match(/Listening on (\S+)/)[1]}`,
    56,
    { cacheTimeout: -1 }
  )
  t.after(() => rpc.destroy())

  const owner = await rpc.getSigner(0)

  // --- Deploy MockERC20 stand-in LP token and mint to owner ---
  const mockFactory = new ContractFactory(MockERC20.abi, MockERC20.evm.bytecode.object, owner)
  const lpToken = await mockFactory.deploy()
  await lpToken.waitForDeployment()
  const lpAddress = await lpToken.getAddress()
  await (await lpToken.mint(await owner.getAddress(), ethers.parseEther("1000"))).wait()

  // --- Deploy GokeLiquidityLock ---
  const lockFactory = new ContractFactory(GokeLiquidityLock.abi, GokeLiquidityLock.evm.bytecode.object, owner)
  const wrapper = await lockFactory.deploy(lpAddress)
  await wrapper.waitForDeployment()
  const wrapperAddress = await wrapper.getAddress()

  const lp = new Contract(lpAddress, MockERC20.abi, owner)
  const amount = ethers.parseEther("1000")

  // Owner approves the wrapper to pull LP (needed for transferFrom in lock())
  await (await lp.approve(wrapperAddress, amount)).wait()

  // --- Lock 2 years ---
  const lockTx = await wrapper.lock(TWO_YEARS)
  await lockTx.wait()

  // Wrapper holds zero LP after lock (all deposited into PinkLock)
  assert.equal(await lp.balanceOf(wrapperAddress), 0n, "wrapper should hold no LP after lock")

  // --- Assert lock details recorded on wrapper ---
  const [lpTok, pink, benef, unlock, lid, locked] = await wrapper.getLockDetails()
  assert.equal(lpTok, lpAddress, "lpToken mismatch")
  assert.equal(pink, PINKLOCK, "pinkLock mismatch")
  assert.equal(benef, await owner.getAddress(), "beneficiary should be owner")
  assert.ok(lid > 0n, "PinkLock should return a lock ID")
  assert.ok(unlock > 0n, "unlockTime should be set")
  assert.equal(locked, true, "isLocked should be true")

  // Assert PinkLock emitted a Lock event in the wrapper's lock transaction
  const pinkLockAddress = PINKLOCK.toLowerCase()
  const receipt = await rpc.getTransactionReceipt(lockTx.hash)
  const pinkLockLogs = receipt.logs.filter((l) => l.address.toLowerCase() === pinkLockAddress)
  assert.ok(pinkLockLogs.length > 0, "PinkLock should emit logs from the lock call")

  // --- Time travel past unlockDate ---
  const unlockTime = await wrapper.unlockTime()
  const latest = await rpc.getBlock("latest")
  const currentTs = latest.timestamp
  const increase = Number(unlockTime) - currentTs + 1
  await rpc.send("evm_setNextBlockTimestamp", [currentTs + increase])
  await rpc.send("evm_mine", [])

  // --- Unlock: wrapper calls PinkLock.unlock(lockId) to reclaim LP ---
  await (await wrapper.unlock()).wait()

  // Wrapper no longer locked
  const [, , , , lidAfter, lockedAfter] = await wrapper.getLockDetails()
  assert.equal(lockedAfter, false, "isLocked should be false after unlock")
  assert.equal(lidAfter, lid, "lockId should persist")

  // Owner should have LP tokens back (PinkLock transfers to beneficiary=owner)
  const ownerBalAfter = await lp.balanceOf(await owner.getAddress())
  const ownerBalBefore = ethers.parseEther("1000")
  assert.equal(ownerBalAfter, ownerBalBefore, "owner should have LP back after unlock")
})
