import { fileURLToPath } from "node:url";
import { defineConfig, configVariable } from "hardhat/config";
import hardhatViem from "@nomicfoundation/hardhat-viem";

export default defineConfig({
  plugins: [hardhatViem],
  solidity: {
    version: "0.8.28",
    // Use the solc build from npm (node_modules/solc), so no compiler download is needed.
    path: fileURLToPath(new URL("./node_modules/solc/soljson.js", import.meta.url)),
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" },
  },
  // Foundry-style layout, so `forge build` / `forge test` also work.
  paths: { sources: "./src", tests: { solidity: "./test" } },
  networks: {
    localhost: { type: "http", url: "http://127.0.0.1:8545" },
    aevum: {
      type: "http",
      chainType: "l1",
      chainId: 44005,
      // Defaults to the public Aevum RPC; override with AEVUM_RPC_URL.
      url: process.env.AEVUM_RPC_URL ?? "https://rpc-test.qday.info",
      accounts: [configVariable("DEPLOYER_PRIVATE_KEY")],
    },
  },
});
