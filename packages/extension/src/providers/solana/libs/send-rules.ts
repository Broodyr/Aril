import {
  ComputeBudgetInstruction,
  ComputeBudgetProgram,
  PublicKey,
  StakeProgram,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';

// Fork: Solana's rules that upstream's send screen and dApp popup didn't know.

/**
 * Compute limit of a plain SOL transfer (its 3 instructions cost 150 each). With
 * the limit in the transaction, the fee estimate is the fee paid, and Max can
 * empty the account: Solana refuses to leave a sliver below the rent minimum.
 */
export const NATIVE_TRANSFER_COMPUTE_LIMIT = 1000;

/** An account can hold nothing or at least the rent minimum, not in between. */
export const breaksRent = (lamportsAfter: bigint, rentMinimum: bigint) =>
  lamportsAfter > 0n && lamportsAfter < rentMinimum;

export const hasComputeUnitLimit = (
  instructions: TransactionInstruction[],
): boolean =>
  instructions.some(
    i =>
      i.programId.equals(ComputeBudgetProgram.programId) &&
      ComputeBudgetInstruction.decodeInstructionType(i) ===
        'SetComputeUnitLimit',
  );

// The instruction numbers that hand over control. SPL token: one byte.
const TOKEN_CONTROL = [
  4, // Approve
  6, // SetAuthority
  13, // ApproveChecked
];
// System program: four bytes.
const SYSTEM_CONTROL = [
  1, // Assign
  10, // AssignWithSeed
];
// Stake program: four bytes.
const STAKE_CONTROL = [
  1, // Authorize
  6, // SetLockup
  8, // AuthorizeWithSeed
  10, // AuthorizeChecked
  11, // AuthorizeCheckedWithSeed
  12, // SetLockupChecked
];

const toInstructions = (
  tx: Transaction | VersionedTransaction,
): { programId: PublicKey; data: Buffer }[] => {
  if (tx instanceof Transaction) return tx.instructions;
  const keys = tx.message.staticAccountKeys;
  return tx.message.compiledInstructions.map(i => ({
    programId: keys[i.programIdIndex],
    data: Buffer.from(i.data),
  }));
};

/**
 * Whether the transaction hands control of tokens, stake or an account to someone
 * else. Nothing moves when it's simulated, so a list of balance changes looks
 * harmless; this is how wallet drainers work.
 */
export const changesControl = (
  tx: Transaction | VersionedTransaction,
): boolean =>
  toInstructions(tx).some(({ programId, data }) => {
    if (
      programId.equals(TOKEN_PROGRAM_ID) ||
      programId.equals(TOKEN_2022_PROGRAM_ID)
    )
      return TOKEN_CONTROL.includes(data[0]);
    if (data.length < 4) return false;
    const number = data.readUInt32LE(0);
    return (
      (programId.equals(SystemProgram.programId) &&
        SYSTEM_CONTROL.includes(number)) ||
      (programId.equals(StakeProgram.programId) &&
        STAKE_CONTROL.includes(number))
    );
  });
