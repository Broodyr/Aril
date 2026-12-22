// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  FeeMarketEIP1559Transaction,
  FeeMarketEIP1559TxData,
} from '@ethereumjs/tx';
import { decodeCall, isUnlimited } from '../libs/transaction/calls';
import { readTransaction } from '../libs/transaction/call-data';
import { describeTransaction } from '../libs/transaction/describe';
import { TokenInfo } from '../libs/transaction/token-info';
import { ACCOUNT, MAX, network, SPENDER, token, TOKEN, words } from './helpers';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const read = (
  fields: FeeMarketEIP1559TxData,
  info: Partial<TokenInfo> = {},
  { nextNonce = 7n, isNonceFromSite = false } = {},
) =>
  describeTransaction(
    FeeMarketEIP1559Transaction.fromTxData({
      nonce: 7,
      gasLimit: 21000,
      maxFeePerGas: 1,
      ...fields,
    }),
    {
      network,
      from: ACCOUNT,
      lookUpToken: async contract => token({ contract, ...info }),
      nextNonce,
      isNonceFromSite,
    },
  );
const call = (selector: string, ...args: (string | bigint)[]) =>
  `${selector}${words(...args)}` as `0x${string}`;
const APPROVE = '0x095ea7b3';
const TRANSFER = '0xa9059cbb';
const sentence = ({ before, amount, after }: any) =>
  `${before} ${amount} ${after}`;

describe('strict decoding', () => {
  it('reads each known call', () => {
    expect(decodeCall(call(TRANSFER, SPENDER, 5n))).toMatchObject({
      kind: 'transfer',
      to: SPENDER,
      amount: 5n,
    });
    expect(decodeCall(call('0x23b872dd', ACCOUNT, SPENDER, 5n))).toMatchObject({
      kind: 'transferFrom',
      from: ACCOUNT,
      to: SPENDER,
      amount: 5n,
    });
    expect(decodeCall(call('0xa22cb465', SPENDER, 1n))).toMatchObject({
      kind: 'setApprovalForAll',
      spender: SPENDER,
      isApproved: true,
    });
    expect(
      decodeCall(call('0x87517c45', TOKEN, SPENDER, 9n, 10n)),
    ).toMatchObject({ kind: 'permit2Approve', token: TOKEN, expiration: 10n });
  });

  it('keeps leading zero bytes of an address', () => {
    const to = '0x0000ab12cd34ef56ab12cd34ef56ab12cd34ef56';
    expect(decodeCall(call(TRANSFER, to, 1n))).toMatchObject({ to });
  });

  it.each([
    ['cut short', `${APPROVE}${words(SPENDER)}ff`],
    ['without arguments', APPROVE],
    [
      'with dirty address padding',
      `${APPROVE}${'ff'.repeat(12)}${SPENDER.slice(2)}${words(MAX)}`,
    ],
    ['with a bool of 2', call('0xa22cb465', SPENDER, 2n)],
    [
      'with an amount over 160 bits',
      call('0x87517c45', TOKEN, SPENDER, 2n ** 160n, 1n),
    ],
  ])('does not guess at a known call %s', (_name, data) => {
    expect(decodeCall(data).kind).toBe('malformed');
  });

  it.each(['00', '80218021', words(MAX)])(
    'reads a known call with %s after it, and says so',
    extra => {
      const plain = call(APPROVE, SPENDER, 5n);
      expect(decodeCall(`${plain}${extra}`)).toEqual({
        ...decodeCall(plain),
        extra: `0x${extra}`,
      });
    },
  );

  it('tells unknown calls from plain sends', () => {
    expect(decodeCall('0x')).toEqual({ kind: 'none' });
    expect(decodeCall('0xd0e30db0')).toEqual({
      kind: 'unknown',
      selector: '0xd0e30db0',
    });
    expect(decodeCall('0x12').kind).toBe('unknown');
  });

  it('knows an unlimited allowance', () => {
    expect([MAX, MAX - 1n, 2n ** 160n - 1n].every(isUnlimited)).toBe(true);
    // 100 trillion tokens of 18 decimals is an amount some coins really have
    expect(isUnlimited(10n ** 32n)).toBe(false);
  });
});

describe('Ethereum transaction description', () => {
  it('shows an approval whatever value comes with it', async () => {
    const data = call(APPROVE, SPENDER, MAX);
    const shown = await read({ to: TOKEN, data, value: 0 });
    expect(shown.target).toEqual({ label: 'SPENDER', address: SPENDER });
    expect(sentence(shown.allowance)).toBe(
      'let the spender below spend unlimited WETH',
    );
    expect(shown.sends).toEqual([]);
    expect(shown.rows[0]).toMatchObject({ value: TOKEN });

    const paid = await read({ to: TOKEN, data, value: 10n ** 18n });
    expect(paid.allowance).toEqual(shown.allowance);
    expect(paid.sends).toMatchObject([{ value: '1', unit: 'ETH' }]);
  });

  it('calls a nearly unlimited approval unlimited', async () => {
    const shown = await read({
      to: TOKEN,
      data: call(APPROVE, SPENDER, MAX - 1n),
    });
    expect(shown.allowance!.amount).toBe('unlimited');
  });

  it.each([
    [
      'increaseAllowance',
      call('0x39509351', SPENDER, 5n * 10n ** 18n),
      'let the spender below spend another 5 WETH',
    ],
    [
      'approve for nothing',
      call(APPROVE, SPENDER, 0n),
      'take back what the spender below may spend, leaving 0 WETH',
    ],
    [
      'setApprovalForAll',
      call('0xa22cb465', SPENDER, 1n),
      'let the spender below move everything you have, now or later, in the collection below',
    ],
    [
      'Permit2 approve',
      call('0x87517c45', TOKEN, SPENDER, 2n ** 160n - 1n, 2n ** 48n - 1n),
      'let the spender below spend unlimited WETH through Permit2',
    ],
  ])('describes %s', async (_name, data, expected) => {
    const shown = await read({ to: TOKEN, data });
    expect(sentence(shown.allowance)).toBe(expected);
    expect(shown.target.address).toBe(SPENDER);
  });

  it('gives the token, end and contract of a Permit2 approval', async () => {
    const permit2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
    const shown = await read({
      to: permit2,
      data: call('0x87517c45', TOKEN, SPENDER, 1n, 2n ** 48n - 1n),
    });
    expect(shown.rows).toMatchObject([
      { label: 'Token contract', value: TOKEN },
      { label: 'Allowed until', value: 'Never' },
      { label: 'Called contract', value: permit2 },
    ]);
  });

  it('refuses a known call it cannot read exactly', async () => {
    const shown = await read({
      to: TOKEN,
      data: `${APPROVE}${words(SPENDER)}ff`,
    });
    expect(shown.refusal).toContain('approve(address,uint256)');
    expect(shown.isDataOpen).toBe(true);
  });

  it('shows what a site adds after a call, and lets it be sent', async () => {
    const tag = '62635f7461678021';
    const data = `${call(APPROVE, SPENDER, MAX)}${tag}` as const;
    const shown = await read({ to: TOKEN, data });
    expect(sentence(shown.allowance)).toBe(
      'let the spender below spend unlimited WETH',
    );
    expect(shown.refusal).toBeUndefined();
    expect(shown.data).toBe(data);
    expect(shown.rows).toContainEqual(
      expect.objectContaining({ label: 'Extra data', value: `0x${tag}` }),
    );
    const long = await read({
      to: TOKEN,
      data: `${call(TRANSFER, SPENDER, 1n)}${'ab'.repeat(5000)}`,
    });
    const row = long.rows.find(({ label }) => label === 'Extra data')!;
    expect(row.value.length).toBeLessThan(200);
    expect(row.note).toContain('5,000 bytes');
  });

  it.each([
    ['has no decimals', { decimals: undefined, symbol: '' }],
    ['says it has 0', { decimals: 0, symbol: 'NFT' }],
  ])(
    'says that approving 0 may hand over an NFT when a contract %s',
    async (_name, info) => {
      const data = call(APPROVE, SPENDER, 0n);
      const shown = await read(
        { to: TOKEN, data },
        { ...info, isListed: false },
      );
      expect(sentence(shown.allowance)).toContain('take NFT number 0');
      expect(shown.notices[0]).toMatchObject({ level: 'warning' });
      const listed = await read({ to: TOKEN, data }, { ...info, decimals: 0 });
      expect(sentence(listed.allowance)).toContain('take back');
      expect(listed.notices).toEqual([]);
    },
  );

  it('keeps the decimals of a token that has none', async () => {
    const data = call(TRANSFER, SPENDER, 100n);
    const zero = await read(
      { to: TOKEN, data },
      { decimals: 0, symbol: 'ZERO' },
    );
    expect(zero.sends).toMatchObject([{ value: '100', unit: 'ZERO' }]);
    const unknown = await read({ to: TOKEN, data }, { decimals: undefined });
    expect(unknown.sends[0].value).toBe('100');
    expect(unknown.sends[0].unit).toContain('raw units of an unknown token');
    expect(zero.target).toEqual({ label: 'TO', address: SPENDER });
  });

  it('says when tokens come from another account', async () => {
    const shown = await read({
      to: TOKEN,
      data: call('0x23b872dd', SPENDER, ACCOUNT, 1n),
    });
    expect(shown.sendsLabel).toContain('another account');
    expect(shown.rows[0]).toMatchObject({
      label: 'Taken from',
      value: SPENDER,
    });
  });

  it('shows a contract creation as one', async () => {
    const shown = await read({ data: '0x60806040', value: 9n * 10n ** 18n });
    expect(shown.title).toBe('Contract creation');
    expect(shown.sends).toMatchObject([{ value: '9', unit: 'ETH' }]);
    expect(shown).toMatchObject({ isDataOpen: true, data: '0x60806040' });
    expect(shown.refusal).toBeUndefined();
  });

  it('labels a call it does not know, and opens its data', async () => {
    const shown = await read({ to: TOKEN, data: '0xd0e30db0', value: 1 });
    expect(shown).toMatchObject({
      title: 'Unknown contract call',
      isDataOpen: true,
      data: '0xd0e30db0',
      target: { label: 'CONTRACT', address: TOKEN },
      sends: [{ value: '0.000000000000000001' }],
    });
    expect(shown.refusal).toBeUndefined();
  });

  it('shows a nonce the site chose', async () => {
    const mine = await read({ to: SPENDER, value: 1 });
    expect(mine.rows).toEqual([]);
    const theirs = await read(
      { to: SPENDER, value: 1, nonce: 100 },
      {},
      {
        isNonceFromSite: true,
      },
    );
    expect(theirs.rows).toMatchObject([{ value: '100' }]);
    expect(theirs.notices[0].text).toContain('your next one is 7');
    const same = await read(
      { to: SPENDER, value: 1 },
      {},
      {
        isNonceFromSite: true,
      },
    );
    expect(same.rows).toHaveLength(1);
    expect(same.notices).toEqual([]);
  });
});

describe('reading a site’s transaction', () => {
  const tx = { from: ACCOUNT, to: SPENDER } as any;

  it('takes the call data from either field', () => {
    expect(readTransaction({ ...tx, input: '0xD0e30db0' }).data).toBe(
      '0xD0e30db0',
    );
    expect(
      readTransaction({ ...tx, data: '0xd0e30db0', input: '0xD0E30DB0' }).data,
    ).toBe('0xd0e30db0');
    expect(readTransaction(tx).data).toBe('0x');
  });

  it.each([
    ['two that differ', { data: '0x01', input: '0x02' }, 'differ'],
    ['an empty and a filled one', { data: '0x', input: '0x02' }, 'differ'],
    ['half a byte', { data: '0x1' }, 'data'],
    ['a malformed recipient', { to: '0x12' }, 'to'],
    ['neither recipient nor data', { to: null }, 'neither'],
    ['a malformed value', { value: 'lots' }, 'value'],
    ['a malformed nonce', { nonce: -1 }, 'nonce'],
  ])('refuses %s', (_name, fields, reason) => {
    expect(() => readTransaction({ ...tx, ...fields })).toThrow(reason);
  });

  it('keeps the numbers a site sent, whatever their form', () => {
    expect(
      readTransaction({ ...tx, value: '0x00', nonce: 0, gas: '0x' }),
    ).toMatchObject({ value: '0x0', nonce: '0x0', gas: '0x0' });
    expect(readTransaction(tx).nonce).toBeUndefined();
  });
});
