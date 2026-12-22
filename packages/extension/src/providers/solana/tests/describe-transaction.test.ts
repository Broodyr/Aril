// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  AddressLookupTableAccount,
  AddressLookupTableProgram,
  Keypair,
  PublicKey,
  StakeAuthorizationLayout,
  StakeProgram,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
} from '@solana/web3.js';
import {
  ACCOUNT_SIZE,
  AccountLayout,
  createApproveInstruction,
  createTransferInstruction,
  MINT_SIZE,
  MintLayout,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { describeTransaction } from '../libs/describe-transaction';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const key = () => Keypair.generate().publicKey;
const [me, thief, mint, mine, theirs, program] = Array.from({ length: 6 }, key);
const BLOCKHASH = key().toBase58();
const SOL = 1_000_000_000;

interface Account {
  lamports: number;
  owner: PublicKey;
  data: Buffer;
}
type Chain = [PublicKey, Account | null][];

const wallet = (lamports: number, owner = SystemProgram.programId) => ({
  lamports,
  owner,
  data: Buffer.alloc(0),
});
const tokens = (
  owner: PublicKey,
  amount: bigint,
  {
    delegate,
    delegatedAmount = 0n,
    closeAuthority,
  }: {
    delegate?: PublicKey;
    delegatedAmount?: bigint;
    closeAuthority?: PublicKey;
  } = {},
): Account => {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode(
    {
      mint,
      owner,
      amount,
      delegateOption: delegate ? 1 : 0,
      delegate: delegate ?? PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount,
      closeAuthorityOption: closeAuthority ? 1 : 0,
      closeAuthority: closeAuthority ?? PublicKey.default,
    },
    data,
  );
  return { lamports: 2_039_280, owner: TOKEN_PROGRAM_ID, data };
};
const mintAccount = (): Account => {
  const data = Buffer.alloc(MINT_SIZE);
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 1n,
      decimals: 6,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    data,
  );
  return { lamports: 1, owner: TOKEN_PROGRAM_ID, data };
};

/** Something only the program itself knows the meaning of. */
const opaque = (...writable: PublicKey[]) =>
  new TransactionInstruction({
    programId: program,
    keys: writable.map(pubkey => ({
      pubkey,
      isSigner: false,
      isWritable: true,
    })),
    data: Buffer.of(1, 2),
  });

const read = async (
  instructions: TransactionInstruction[],
  before: Chain,
  after: Chain,
  {
    tables = [] as AddressLookupTableAccount[],
    payer = me,
    connection = {} as Record<string, unknown>,
  } = {},
) => {
  const onChain = new Map(
    ([[mint, mintAccount()], ...before] as Chain).map(([k, v]) => [
      k.toBase58(),
      v,
    ]),
  );
  const later = new Map(after.map(([k, v]) => [k.toBase58(), v]));
  const getMultipleAccountsInfo = vi.fn(async (keys: PublicKey[]) =>
    keys.map(k => onChain.get(k.toBase58()) ?? null),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const described = await describeTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: BLOCKHASH,
      instructions,
    })
      .compileToV0Message(tables)
      .serialize(),
    {
      account: me,
      getTokenInfo: async () => ({
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 0,
      }),
      connection: {
        getMultipleAccountsInfo,
        getFeeForMessage: async () => ({ value: 5000 }),
        simulateTransaction: async (_tx: unknown, config: any) => ({
          value: {
            err: null,
            accounts: config.accounts.addresses.map((address: string) => {
              const account = later.has(address)
                ? later.get(address)
                : onChain.get(address);
              return account
                ? {
                    lamports: account.lamports,
                    owner: account.owner.toBase58(),
                    data: [account.data.toString('base64'), 'base64'],
                  }
                : null;
            }),
          },
        }),
        ...connection,
      } as any,
    },
  );
  return {
    ...described,
    getMultipleAccountsInfo,
    shown: described.changes?.map(
      ({ change, amount, symbol }) =>
        `${change < 0n ? '-' : '+'}${amount} ${symbol}`,
    ),
  };
};

const BEFORE: Chain = [
  [me, wallet(SOL)],
  [mine, tokens(me, 1_000_000_000n)],
  [theirs, tokens(thief, 0n)],
];
const send = createTransferInstruction(mine, theirs, me, 999_000_000n);

describe('Solana transaction description', () => {
  it('compares the same accounts before and after', async () => {
    const { shown, fee, notices, unknownBecause } = await read([send], BEFORE, [
      [me, wallet(SOL - 5000)],
      [mine, tokens(me, 1_000_000n)],
      [theirs, tokens(thief, 999_000_000n)],
    ]);
    expect(shown).toEqual(['-0.000005 SOL', '-999 USDC']);
    expect(fee).toBe(5000n);
    expect(notices).toEqual([]);
    expect(unknownBecause).toBeUndefined();
  });

  it.each([
    ['is closed', null],
    ['gets another owner', tokens(thief, 1_000_000_000n)],
  ])('shows all of it leaving when the account %s', async (_name, after) => {
    const { shown } = await read([send], BEFORE, [[mine, after]]);
    expect(shown).toEqual(['-1,000 USDC']);
  });

  it('counts tokens moved between the account’s own as staying', async () => {
    const second = key();
    const { shown } = await read(
      [opaque(mine, second)],
      [...BEFORE, [second, null]],
      [
        [mine, tokens(me, 400_000_000n)],
        [second, tokens(me, 600_000_000n)],
      ],
    );
    expect(shown).toEqual([]);
  });

  it('is exact above 2^53', async () => {
    const { shown } = await read(
      [send],
      [...BEFORE, [mine, tokens(me, 30_000_000_000_000_001n)]],
      [[mine, tokens(me, 0n)]],
    );
    expect(shown).toEqual(['-30,000,000,000.000001 USDC']);
  });

  it.each([
    [
      'a delegate',
      tokens(me, 1_000_000_000n, {
        delegate: thief,
        delegatedAmount: 2n ** 64n - 1n,
      }),
      'May spend your tokens',
      'any amount of USDC',
    ],
    [
      'an owner',
      tokens(thief, 1_000_000_000n),
      'New owner of your tokens',
      '1,000 USDC',
    ],
    [
      'a close authority',
      tokens(me, 1_000_000_000n, { closeAuthority: thief }),
      'May close your token account',
      '1,000 USDC',
    ],
  ])(
    'warns when another program sets %s',
    async (_name, after, label, note) => {
      const { rows, notices } = await read([opaque(mine)], BEFORE, [
        [mine, after],
      ]);
      expect(rows).toEqual([
        { label, value: thief.toBase58(), note, isCode: true },
      ]);
      expect(notices).toMatchObject([{ level: 'danger' }]);
    },
  );

  it('stays quiet about a delegate that was already there', async () => {
    const delegated = tokens(me, 5n, { delegate: thief, delegatedAmount: 5n });
    const { rows, notices } = await read(
      [opaque(mine)],
      [...BEFORE, [mine, delegated]],
      [[mine, tokens(me, 4n, { delegate: thief, delegatedAmount: 4n })]],
    );
    expect([...rows, ...notices]).toEqual([]);
  });

  it('warns when the account itself is handed over', async () => {
    const { rows, notices } = await read([opaque(me)], BEFORE, [
      [me, wallet(SOL, program)],
    ]);
    expect(rows[0].value).toBe(program.toBase58());
    expect(notices[0].text).toContain('whole account');
  });

  describe('stake accounts', () => {
    const stake = key();
    const staked = (
      lamports: number,
      { withdrawer = me, staker = me, lockedUntil = 0n, custodian = me } = {},
    ): Account => {
      const data = Buffer.alloc(200);
      data.writeUInt32LE(2, 0);
      staker.toBuffer().copy(data, 12);
      withdrawer.toBuffer().copy(data, 44);
      data.writeBigInt64LE(lockedUntil, 76);
      custodian.toBuffer().copy(data, 92);
      return { lamports, owner: StakeProgram.programId, data };
    };
    const HAS: Chain = [...BEFORE, [stake, staked(500 * SOL)]];

    it('shows staked SOL that goes to someone else', async () => {
      const { instructions } = StakeProgram.withdraw({
        stakePubkey: stake,
        authorizedPubkey: me,
        toPubkey: thief,
        lamports: 500 * SOL,
      });
      const { shown, instructions: listed } = await read(instructions, HAS, [
        [stake, null],
        [thief, wallet(500 * SOL)],
      ]);
      expect(shown).toEqual(['-500 SOL staked']);
      expect(listed[0].label).toBe('1. Stake');
    });

    it('shows staked SOL that comes back', async () => {
      const { shown, notices } = await read([opaque(stake, me)], HAS, [
        [stake, staked(400 * SOL)],
        [me, wallet(101 * SOL)],
      ]);
      expect(shown).toEqual(['-100 SOL staked', '+100 SOL']);
      expect(notices).toEqual([]);
    });

    it('counts a split as staying', async () => {
      const second = key();
      const { shown } = await read(
        [opaque(stake, second)],
        [...HAS, [second, null]],
        [
          [stake, staked(200 * SOL)],
          [second, staked(300 * SOL)],
        ],
      );
      expect(shown).toEqual([]);
    });

    it.each([
      [
        'withdraw it',
        { withdrawer: thief, staker: thief },
        ['-500 SOL staked'],
        'New owner of your staked SOL',
      ],
      ['manage it', { staker: thief }, [], 'May manage your staked SOL'],
      [
        'unlock it',
        { lockedUntil: 4_000_000_000n, custodian: thief },
        [],
        'May unlock your staked SOL',
      ],
    ])(
      'warns when someone else may %s',
      async (_name, control, changes, label) => {
        const { shown, rows, notices } = await read([opaque(stake)], HAS, [
          [stake, staked(500 * SOL, control)],
        ]);
        expect(shown).toEqual(changes);
        expect(rows).toMatchObject([{ label, value: thief.toBase58() }]);
        expect(notices).toMatchObject([
          { level: 'danger', text: expect.stringContaining('500 SOL') },
        ]);
      },
    );

    it('stays quiet about someone who could already', async () => {
      const managed = staked(500 * SOL, { staker: thief });
      const { rows, shown } = await read(
        [opaque(stake)],
        [...HAS, [stake, managed]],
        [[stake, managed]],
      );
      expect([...rows, ...shown!]).toEqual([]);
    });

    it('still notices a plain handover when the effect is unknown', async () => {
      const { instructions } = StakeProgram.authorize({
        stakePubkey: stake,
        authorizedPubkey: me,
        newAuthorizedPubkey: thief,
        stakeAuthorizationType: StakeAuthorizationLayout.Withdrawer,
      });
      const { notices } = await read(instructions, HAS, [], {
        connection: {
          simulateTransaction: () => Promise.reject(new Error()),
        },
      });
      expect(notices).toMatchObject([{ level: 'danger' }]);
    });
  });

  it('says what it can’t see when an unknown program seems to do nothing', async () => {
    const fee: Chain = [[me, wallet(SOL - 5000)]];
    const quiet = await read([opaque(theirs)], BEFORE, fee);
    expect(quiet.shown).toEqual(['-0.000005 SOL']);
    expect(quiet.notices).toMatchObject([
      { level: 'warning', text: expect.stringContaining("doesn't know") },
    ]);
    // it does something, or runs nothing unknown
    const swap = await read([opaque(mine)], BEFORE, [
      ...fee,
      [mine, tokens(me, 1n)],
    ]);
    const plain = await read(
      [createTransferInstruction(mine, mine, me, 1n)],
      BEFORE,
      fee,
    );
    expect([...swap.notices, ...plain.notices]).toEqual([]);
  });

  describe('lookup tables', () => {
    const tableKey = key();
    const table = new AddressLookupTableAccount({
      key: tableKey,
      state: {
        deactivationSlot: 2n ** 64n - 1n,
        lastExtendedSlot: 0,
        lastExtendedSlotStartIndex: 0,
        authority: undefined,
        addresses: [key(), mine, theirs],
      },
    });
    const HEADER = Buffer.concat([
      Buffer.from([1, 0, 0, 0]),
      Buffer.alloc(8, 0xff),
      Buffer.alloc(44),
    ]);
    const tableAccount = (addresses = table.state.addresses): Account => ({
      lamports: 1,
      owner: AddressLookupTableProgram.programId,
      data: Buffer.concat([HEADER, ...addresses.map(a => a.toBuffer())]),
    });

    it('takes one request for all tables', async () => {
      const { shown, getMultipleAccountsInfo } = await read(
        [send],
        [...BEFORE, [tableKey, tableAccount()]],
        [[mine, tokens(me, 1_000_000n)]],
        { tables: [table] },
      );
      expect(shown).toEqual(['-999 USDC']);
      // the tables, the accounts, the token
      expect(getMultipleAccountsInfo).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['missing', null],
      ['too short', tableAccount([table.state.addresses[0]])],
    ])('is unknown when a table is %s', async (_name, account) => {
      const { changes, unknownBecause } = await read(
        [send],
        [...BEFORE, [tableKey, account]],
        [],
        { tables: [table] },
      );
      expect(changes).toBeUndefined();
      expect(unknownBecause).toContain('lookup table');
    });
  });

  it.each([
    [
      'the trial run fails',
      {
        simulateTransaction: async () => ({
          value: { err: { InstructionError: [0, 'Custom'] }, accounts: null },
        }),
      },
      'InstructionError',
    ],
    [
      'the node is busy',
      {
        getMultipleAccountsInfo: async () => {
          throw new Error('429 Too Many Requests');
        },
      },
      '429',
    ],
    [
      'the node leaves accounts out',
      {
        simulateTransaction: async () => ({
          value: { err: null, accounts: [] },
        }),
      },
      'Incomplete',
    ],
  ])('is unknown when %s', async (_name, connection, reason) => {
    const { changes, unknownBecause, instructions } = await read(
      [createApproveInstruction(mine, thief, me, 1n), opaque(mine)],
      BEFORE,
      [],
      { connection },
    );
    expect(changes).toBeUndefined();
    expect(unknownBecause).toContain(reason);
    // what can be read without the node still is
    expect(instructions).toMatchObject([
      { label: '1. Token' },
      { label: '2. Unknown program', value: '0x0102' },
    ]);
  });

  it('still notices a plain approval when the effect is unknown', async () => {
    const { notices } = await read(
      [createApproveInstruction(mine, thief, me, 1n)],
      BEFORE,
      [],
      {
        connection: { simulateTransaction: () => Promise.reject(new Error()) },
      },
    );
    expect(notices).toMatchObject([{ level: 'danger' }]);
  });

  it('says who pays the fee when it is someone else', async () => {
    const { rows } = await read([opaque(mine)], BEFORE, [], { payer: thief });
    expect(rows).toMatchObject([
      { label: 'Fee paid by', value: thief.toBase58() },
    ]);
  });
});
