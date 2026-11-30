// Deploy BiloPay to Aevum (QDay testnet).
//
//   DEPLOYER_PRIVATE_KEY=0x...  TREASURY=0x...  QUOTE_SIGNER=0x...  AGENT=0x...  [OWNER=0x...] \
//   npm run deploy:aevum
//
// QUOTE_SIGNER and AGENT are the *addresses* of the keys Bilo's server holds
// (BILO_QUOTE_SIGNER_KEY and BILO_AGENT_KEY in the app's .env). OWNER defaults to the deployer.
import { network } from "hardhat";
import { getAddress, isAddress } from "viem";

function addr(name: string, fallback?: string): `0x${string}` {
  const v = process.env[name] ?? fallback;
  if (!v || !isAddress(v)) throw new Error(`${name} must be set to a valid address`);
  return getAddress(v);
}

const { viem } = await network.create();
const [deployer] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();

// tUSD8 on Aevum Testnet (6 decimals), per qday.io/builder-challenge
const token = addr("TUSD8_ADDRESS", "0x456569838f1d43009A91ebA4263147Afd7233483");
const treasury = addr("TREASURY");
const signer = addr("QUOTE_SIGNER");
const agent = addr("AGENT");
const owner = addr("OWNER", deployer.account.address);

const chainId = await publicClient.getChainId();
console.log(`Deploying BiloPay to chain ${chainId} from ${deployer.account.address}`);

const bilo = await viem.deployContract("BiloPay", [token, treasury, signer, agent, owner]);

console.log(`\nBiloPay deployed at ${bilo.address}`);
console.log(`\nAdd to the app's .env.local:\n  NEXT_PUBLIC_BILO_PAY_ADDRESS=${bilo.address}`);
console.log(`\nVerify the source (Blockscout-style explorer):`);
console.log(
  `  forge verify-contract ${bilo.address} src/BiloPay.sol:BiloPay --chain-id ${chainId} --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ \\\n` +
    `    --constructor-args $(cast abi-encode "c(address,address,address,address,address)" ${token} ${treasury} ${signer} ${agent} ${owner})`,
);
