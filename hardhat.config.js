import hardhatEthers from "@nomicfoundation/hardhat-ethers"

const BSC_RPC_URL = process.env.BSC_RPC_URL || "https://bsc-rpc.publicnode.com"

/**
 * Hardhat config forking BSC mainnet so tests interact with the real
 * PinkLock V2 contract (0x407993575c91ce7643a4d4cCACc9A98c36eE1BBE)
 * on a local fork.
 */
export default {
  solidity: "0.8.20",
  plugins: [hardhatEthers],
  networks: {
    hardhat: {
      type: "edr-simulated",
      chainId: 56,
      forking: {
        url: BSC_RPC_URL,
      },
    },
    localhost: {
      type: "http",
      url: "http://127.0.0.1:8545",
      chainId: 56,
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
}
