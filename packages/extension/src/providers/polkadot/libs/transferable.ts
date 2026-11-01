import { BNType } from '@/providers/common/types';
import { toBN } from 'web3-utils';

// Fork: what pallet_balances lets an account move. `free` (what upstream
// used) still includes frozen funds (staking and governance locks, which
// live on Asset Hub since the migration), and an account that other pallets
// depend on (consumers, e.g. it holds assets) can't be reaped, so it keeps
// the existential deposit even on a send-all.
export interface SubstrateAccountInfo {
  consumers: number;
  providers: number;
  free: BNType;
  reserved: BNType;
  frozen: BNType;
}

const max = (a: BNType, b: BNType) => (a.gt(b) ? a : b);

/** The part of `free` that no lock holds: frozen minus reserved. */
const lockedInFree = (info: SubstrateAccountInfo): BNType =>
  max(info.frozen.sub(info.reserved), toBN(0));

/** Free balance minus locks: the most any send can move before fees and ED. */
export const getSpendable = (info: SubstrateAccountInfo): BNType =>
  max(info.free.sub(lockedInFree(info)), toBN(0));

/** Whether a send may take the account below the ED (reap it). */
export const canReap = (info: SubstrateAccountInfo): boolean =>
  info.consumers === 0 || info.providers > 1;

/**
 * What `balances.transferAll(to, false)` moves after paying `fee`: the fee
 * is taken first, then everything reducible goes, which keeps the locked
 * part, and keeps the ED when the account can't be reaped.
 */
export const getSendAllAmount = (
  info: SubstrateAccountInfo,
  ed: BNType,
  fee: BNType,
): BNType => {
  let untouchable = lockedInFree(info);
  if (!canReap(info)) untouchable = max(untouchable, ed);
  return max(info.free.sub(fee).sub(untouchable), toBN(0));
};

/**
 * Whether the account can pay `fee`: fees are withdrawn keeping the account
 * alive, so locks and the ED must stay.
 */
export const canPayFee = (
  info: SubstrateAccountInfo,
  ed: BNType,
  fee: BNType,
): boolean =>
  info.free.sub(fee).gte(max(lockedInFree(info), ed)) && info.free.gte(fee);

/**
 * What an ORML token account can send (`tokens.accounts`): free minus its
 * locks. ORML's frozen, unlike pallet_balances', doesn't overlap reserved.
 */
export const getOrmlSpendable = (data: {
  free: { toString(): string };
  frozen?: { toString(): string };
}): string =>
  max(
    toBN(data.free.toString()).sub(toBN(data.frozen?.toString() ?? '0')),
    toBN(0),
  ).toString();

/** The chain's own existential deposit; the network's value is only a fallback. */
export const getChainExistentialDeposit = (
  api: any,
  fallback: BNType,
): BNType => {
  const live = api?.consts?.balances?.existentialDeposit;
  return live ? toBN(live.toString()) : fallback;
};

/** Reads the account fields above from `system.account` (any runtime). */
export const parseAccountInfo = (raw: any): SubstrateAccountInfo => {
  const data = raw.data;
  const frozen =
    data.frozen !== undefined
      ? toBN(data.frozen.toString())
      : max(
          toBN(data.miscFrozen?.toString() ?? '0'),
          toBN(data.feeFrozen?.toString() ?? '0'),
        );
  return {
    consumers: Number(raw.consumers?.toString() ?? '0'),
    providers: Number(raw.providers?.toString() ?? '0'),
    free: toBN(data.free.toString()),
    reserved: toBN(data.reserved?.toString() ?? '0'),
    frozen,
  };
};
