// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  createApproveInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  AuthorityType,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  breaksRent,
  changesControl,
  hasComputeUnitLimit,
} from '../libs/send-rules';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const wallet = Keypair.generate().publicKey;
const other = Keypair.generate().publicKey;
const mint = Keypair.generate().publicKey;
const blockhash = PublicKey.default.toBase58();

const legacyTx = (...instructions: Parameters<Transaction['add']>) => {
  const tx = new Transaction({ feePayer: wallet, recentBlockhash: blockhash });
  tx.add(...instructions);
  return tx;
};
const versionedTx = (instructions: any[]) =>
  new VersionedTransaction(
    new TransactionMessage({
      payerKey: wallet,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message([]),
  );

describe('Solana rent rule', () => {
  it('allows empty or at least the minimum, nothing in between', () => {
    expect(breaksRent(0n, 890880n)).toBe(false);
    expect(breaksRent(890880n, 890880n)).toBe(false);
    expect(breaksRent(1n, 890880n)).toBe(true);
    expect(breaksRent(890879n, 890880n)).toBe(true);
  });
});

describe('Solana compute limit', () => {
  it('finds a limit that is already there, and not a price', () => {
    const limit = ComputeBudgetProgram.setComputeUnitLimit({ units: 1000 });
    const price = ComputeBudgetProgram.setComputeUnitPrice({
      microLamports: 5,
    });
    const transfer = SystemProgram.transfer({
      fromPubkey: wallet,
      toPubkey: other,
      lamports: 1,
    });
    expect(hasComputeUnitLimit([price, limit, transfer])).toBe(true);
    expect(hasComputeUnitLimit([price, transfer])).toBe(false);
  });
});

describe('Solana dApp popup: changes of control', () => {
  const ata = getAssociatedTokenAddressSync(mint, wallet);
  const approve = createApproveInstruction(ata, other, wallet, 5n);
  const setOwner = createSetAuthorityInstruction(
    ata,
    wallet,
    AuthorityType.AccountOwner,
    other,
  );
  const assign = SystemProgram.assign({
    accountPubkey: wallet,
    programId: other,
  });
  const transfer = SystemProgram.transfer({
    fromPubkey: wallet,
    toPubkey: other,
    lamports: 1,
  });
  const tokenTransfer = createTransferCheckedInstruction(
    ata,
    mint,
    ata,
    wallet,
    5n,
    6,
  );

  it.each([
    ['approve', approve],
    ['a new token owner', setOwner],
    ['a new account owner', assign],
  ])('notices %s, legacy or versioned', (_name, instruction) => {
    expect(changesControl(legacyTx(instruction))).toBe(true);
    expect(changesControl(versionedTx([instruction]))).toBe(true);
  });

  it('stays quiet about plain transfers', () => {
    expect(changesControl(legacyTx(transfer, tokenTransfer))).toBe(false);
    expect(changesControl(versionedTx([transfer, tokenTransfer]))).toBe(false);
  });
});
