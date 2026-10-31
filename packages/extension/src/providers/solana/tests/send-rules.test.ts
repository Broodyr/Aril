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
  ACCOUNT_SIZE,
  AccountLayout,
  createApproveInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  AuthorityType,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  breaksRent,
  changesControl,
  hasComputeUnitLimit,
} from '../libs/send-rules';
import decodeTransaction from '../ui/libs/decode-tx';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/market-data', () => ({ default: class {} }));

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

describe('Solana dApp popup: balance changes', () => {
  const tokenAccount = (owner: PublicKey, amount: bigint) => {
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode(
      {
        mint,
        owner,
        amount,
        delegateOption: 0,
        delegate: PublicKey.default,
        state: 1,
        isNativeOption: 0,
        isNative: 0n,
        delegatedAmount: 0n,
        closeAuthorityOption: 0,
        closeAuthority: PublicKey.default,
      },
      data,
    );
    return {
      lamports: 2039280,
      owner: TOKEN_PROGRAM_ID.toBase58(),
      data: [data.toString('base64'), 'base64'],
    };
  };
  const plain = (lamports: number) => ({
    lamports,
    owner: SystemProgram.programId.toBase58(),
    data: ['', 'base64'],
  });
  const decode = (
    tx: Transaction,
    accountsAfter: (addresses: string[]) => any[],
    tokenBalance = '5000',
  ) => {
    const network = {
      decimals: 9,
      icon: '',
      currencyName: 'SOL',
      currencyNameLong: 'Solana',
      node: 'https://rpc.test',
      getAllTokenInfo: async () => [
        { contract: NATIVE_TOKEN_ADDRESS, balance: '1000000000', value: '100' },
        { contract: mint.toBase58(), balance: tokenBalance, value: '1' },
      ],
      api: async () => ({
        api: {
          getTokenInfo: async () => ({
            name: 'Token',
            symbol: 'TKN',
            decimals: 6,
          }),
          web3: {
            simulateTransaction: async () => ({
              value: {
                err: null,
                accounts: accountsAfter(
                  tx
                    .compileMessage()
                    .nonProgramIds()
                    .map(k => k.toBase58()),
                ),
              },
            }),
          },
        },
      }),
    };
    return decodeTransaction(tx, wallet, network as any, 'legacy');
  };
  const transfer = SystemProgram.transfer({
    fromPubkey: wallet,
    toPubkey: other,
    lamports: 400000000,
  });

  it("reads the SOL change from the wallet's own account", async () => {
    const rows = await decode(legacyTx(transfer), addresses =>
      addresses.map(a =>
        a === wallet.toBase58() ? plain(600000000) : plain(999999999999),
      ),
    );
    const sol = rows!.find(r => r.contract === NATIVE_TOKEN_ADDRESS)!;
    expect(sol.change).toBe('400000000');
    expect(sol.isNegative).toBe(true);
  });

  it('handles token amounts above 2^53', async () => {
    const ata = getAssociatedTokenAddressSync(mint, wallet);
    const rows = await decode(
      legacyTx(createApproveInstruction(ata, other, wallet, 1n)),
      addresses =>
        addresses.map(a =>
          a === ata.toBase58()
            ? tokenAccount(wallet, 20000000000000000n)
            : plain(1000000000),
        ),
      '30000000000000000',
    );
    const token = rows!.find(r => r.contract === mint.toBase58())!;
    expect(token.change).toBe('10000000000000000');
    expect(token.isNegative).toBe(true);
  });

  it('shows the whole balance leaving when the token account closes', async () => {
    const ata = getAssociatedTokenAddressSync(mint, wallet);
    const rows = await decode(
      legacyTx(createApproveInstruction(ata, other, wallet, 1n)),
      addresses =>
        addresses.map(a =>
          a === ata.toBase58() ? plain(0) : plain(1000000000),
        ),
    );
    const token = rows!.find(r => r.contract === mint.toBase58())!;
    expect(token.change).toBe('5000');
    expect(token.isNegative).toBe(true);
  });

  it('shows the whole balance leaving when the owner changes', async () => {
    const ata = getAssociatedTokenAddressSync(mint, wallet);
    const rows = await decode(
      legacyTx(createApproveInstruction(ata, other, wallet, 1n)),
      addresses =>
        addresses.map(a =>
          a === ata.toBase58() ? tokenAccount(other, 5000n) : plain(1000000000),
        ),
    );
    const token = rows!.find(r => r.contract === mint.toBase58())!;
    expect(token.change).toBe('5000');
    expect(token.isNegative).toBe(true);
  });
});
