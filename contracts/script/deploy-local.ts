// Local end-to-end setup: a mock tUSD8 plus BiloPay on `npx hardhat node`.
// Uses Hardhat's well-known test accounts — never use these keys anywhere real.
//
//   npm run node          # terminal 1
//   npm run deploy:local  # terminal 2
import { network } from "hardhat";
import { writeFileSync } from "node:fs";
import { parseUnits } from "viem";

const DECIMALS = Number(process.env.TUSD8_DECIMALS ?? 6);

const { viem } = await network.create();
const [deployer, signer, agent, treasury, user] = await viem.getWalletClients();

const token = await viem.deployContract("MockTUSD8", [DECIMALS]);
const bilo = await viem.deployContract("BiloPay", [
  token.address,
  treasury.account.address,
  signer.account.address,
  agent.account.address,
  deployer.account.address,
]);

// Give the demo user some tUSD8 to spend.
await token.write.mint([user.account.address, parseUnits("1000", DECIMALS)]);

const out = {
  chainId: 31337,
  tusd8: token.address,
  biloPay: bilo.address,
  treasury: treasury.account.address,
  quoteSigner: signer.account.address,
  agent: agent.account.address,
  demoUser: user.account.address,
};
writeFileSync(new URL("../deployments/local.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(out);
