/** The MOPAO staking contract on Robinhood Chain (contracts/MopaoStaking.sol). */
import { createPublicClient, erc20Abi, parseAbi, type Address } from "viem";
import { robinhoodChain, robinhoodTransport } from "./wallet";

export const STAKING_ADDRESS: Address = "0x81727C1c23Ab23b4E3CEc6802239C5F69405Dfc5";
export const STAKING_TOKEN: Address = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";

export const stakingAbi = parseAbi([
  "function stake(uint256 amount, uint32 lockDays) returns (uint256)",
  "function unstake(uint256 id, uint256 amount)",
  "function claim(uint256 id)",
  "function earned(uint256 id) view returns (uint256)",
  "function positionsOf(address user) view returns (uint256[])",
  "function positions(uint256 id) view returns (address user, uint32 lockDays, uint64 unlockAt, uint256 amount, uint256 weight, uint256 paidPerWeight, uint256 unclaimed)",
  "function totalStaked() view returns (uint256)",
  "function rewardVault() view returns (uint256)",
  "function rewardPerSecond() view returns (uint256)",
  "function stakingOpen() view returns (bool)",
]);

export const stakingClient = createPublicClient({ chain: robinhoodChain, transport: robinhoodTransport, batch: { multicall: true } });

const pool = { address: STAKING_ADDRESS, abi: stakingAbi } as const;

export async function readPool() {
  const [totalStaked, rewardVault, rewardPerSecond, open] = await Promise.all([
    stakingClient.readContract({ ...pool, functionName: "totalStaked" }),
    stakingClient.readContract({ ...pool, functionName: "rewardVault" }),
    stakingClient.readContract({ ...pool, functionName: "rewardPerSecond" }),
    stakingClient.readContract({ ...pool, functionName: "stakingOpen" }),
  ]);
  return { totalStaked, rewardVault, funded: rewardVault > 0n && rewardPerSecond > 0n, open };
}

export type StakePosition = { id: bigint; lockDays: number; unlockAt: number; amount: bigint; earned: bigint };

export async function readStaker(owner: Address) {
  const [balance, gas, ids] = await Promise.all([
    stakingClient.readContract({ address: STAKING_TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    stakingClient.getBalance({ address: owner }),
    stakingClient.readContract({ ...pool, functionName: "positionsOf", args: [owner] }),
  ]);
  const positions = await Promise.all(ids.map(async (id): Promise<StakePosition> => {
    const [position, earned] = await Promise.all([
      stakingClient.readContract({ ...pool, functionName: "positions", args: [id] }),
      stakingClient.readContract({ ...pool, functionName: "earned", args: [id] }),
    ]);
    return { id, lockDays: position[1], unlockAt: Number(position[2]) * 1000, amount: position[3], earned };
  }));
  return { balance, gas, positions: positions.filter((item) => item.amount > 0n).reverse() };
}
