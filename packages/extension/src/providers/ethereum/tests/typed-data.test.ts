// @vitest-environment node
import { get } from 'lodash';
import { describe, expect, it, vi } from 'vitest';
import { typedDataHash } from '../libs/typed-data/canonical';
import { describeTypedData } from '../libs/typed-data/describe';
import { TokenInfo } from '../libs/transaction/token-info';
import { ACCOUNT, MAX, network, SPENDER, token, TOKEN } from './helpers';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const fields = (list: string) =>
  list.split(',').map(field => {
    const [type, name] = field.split(' ');
    return { type, name };
  });
const make = (
  types: Record<string, string>,
  primaryType: string,
  message: any,
  domain: any = { name: 'Token', chainId: 1, verifyingContract: TOKEN },
) => ({
  types: {
    EIP712Domain: DOMAIN,
    ...Object.fromEntries(
      Object.entries(types).map(([name, list]) => [name, fields(list)]),
    ),
  },
  primaryType,
  domain,
  message,
});

const eip2612 = (extra = {}, domain?: any) =>
  make(
    {
      Permit:
        'address owner,address spender,uint256 value,uint256 nonce,uint256 deadline',
    },
    'Permit',
    {
      owner: ACCOUNT,
      spender: SPENDER,
      value: '1000000',
      nonce: 0,
      deadline: '4102444800',
      ...extra,
    },
    domain,
  );
const dai = (extra = {}) =>
  make(
    {
      Permit:
        'address holder,address spender,uint256 nonce,uint256 expiry,bool allowed',
    },
    'Permit',
    {
      holder: ACCOUNT,
      spender: SPENDER,
      nonce: 0,
      expiry: 0,
      allowed: true,
      ...extra,
    },
  );
const DETAILS = {
  PermitDetails: 'address token,uint160 amount,uint48 expiration,uint48 nonce',
};
const permit2Domain = {
  name: 'Permit2',
  chainId: 1,
  verifyingContract: PERMIT2,
};
const single = (extra = {}, details = {}) =>
  make(
    {
      ...DETAILS,
      PermitSingle: 'PermitDetails details,address spender,uint256 sigDeadline',
    },
    'PermitSingle',
    {
      details: {
        token: TOKEN,
        amount: (2n ** 160n - 1n).toString(),
        expiration: '4102444800',
        nonce: 0,
        ...details,
      },
      spender: SPENDER,
      sigDeadline: '4102444800',
      ...extra,
    },
    permit2Domain,
  );

const read = (data: any, info: Partial<TokenInfo> = {}, version = 'V4') =>
  describeTypedData(data, version, {
    network,
    from: ACCOUNT,
    lookUpToken: async contract =>
      token({ contract, symbol: 'USDC', decimals: 6, ...info }),
  });

describe('Ethereum typed data', () => {
  it('reads an EIP-2612 permit in the token’s units', async () => {
    const { permit, notices } = await read(eip2612());
    expect(permit).toMatchObject({
      title: 'Token approval',
      spender: SPENDER,
      tokens: [{ name: 'USDC', contract: TOKEN, amount: '1 USDC' }],
    });
    expect(notices).toEqual([]);
    const all = await read(eip2612({ value: (MAX - 5n).toString() }));
    expect(all.permit!.tokens[0].amount).toBe('Unlimited');
    const unknown = await read(eip2612(), { decimals: undefined });
    expect(unknown.permit!.tokens[0].amount).toContain('1,000,000 raw units');
  });

  it('reads a DAI permit, which has no amount', async () => {
    const { permit } = await read(dai());
    expect(permit!.tokens[0]).toMatchObject({
      amount: 'Unlimited',
      isUnlimited: true,
    });
    expect(permit!.rows).toContainEqual({
      label: 'Allowed until',
      value: 'Never ends',
    });
    const ended = await read(dai({ allowed: false }));
    expect(ended.permit!.tokens[0].amount).toBe('None');
    expect(ended.permit!.text).toContain('ends');
  });

  it('reads the Permit2 types', async () => {
    const one = await read(single());
    expect(one.permit!.tokens).toMatchObject([
      { contract: TOKEN, amount: 'Unlimited' },
    ]);
    expect(one.permit!.rows[0]).toMatchObject({
      value: PERMIT2,
      note: 'Permit2',
    });

    const batch = make(
      {
        ...DETAILS,
        PermitBatch:
          'PermitDetails[] details,address spender,uint256 sigDeadline',
      },
      'PermitBatch',
      {
        ...single().message,
        details: [1, 2].map(n => ({
          token: TOKEN,
          amount: n * 1e6,
          expiration: 0,
          nonce: 0,
        })),
      },
      permit2Domain,
    );
    expect(
      (await read(batch)).permit!.tokens.map(({ amount }) => amount),
    ).toEqual(['1 USDC', '2 USDC']);

    const once = make(
      {
        TokenPermissions: 'address token,uint256 amount',
        Order: 'address swapper,uint256 id',
        PermitWitnessTransferFrom:
          'TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline,Order witness',
      },
      'PermitWitnessTransferFrom',
      {
        permitted: { token: TOKEN, amount: '2500000' },
        spender: SPENDER,
        nonce: 1,
        deadline: 4102444800,
        witness: { swapper: ACCOUNT, id: 5 },
      },
      permit2Domain,
    );
    expect((await read(once)).permit).toMatchObject({
      title: 'Token transfer',
      tokens: [{ amount: '2.5 USDC' }],
    });
  });

  it.each([
    ['DAI with an amount', dai({ value: '0.01' }), 'message.value'],
    ['Permit2 with an amount', single({ amount: '1' }), 'message.amount'],
    [
      'Permit2 with a second detail',
      single({}, { value: '1' }),
      'message.details.value',
    ],
  ])('leaves out what is not signed: %s', async (_name, data, path) => {
    const { permit, fields: json, notices, data: signed } = await read(data);
    expect(permit!.tokens[0].amount).toBe('Unlimited');
    expect(notices[0].text).toContain(path);
    expect(get(JSON.parse(json), path)).toBeUndefined();
    expect(typedDataHash(signed, 'V4')).toBe(typedDataHash(data, 'V4'));
  });

  it('does not take the token’s name from the site', async () => {
    const data = eip2612(
      {},
      { name: 'Free NFT', chainId: 1, verifyingContract: TOKEN },
    );
    expect((await read(data)).permit!.tokens[0].name).toBe('USDC');
  });

  it('makes no card when the token contract is not signed', async () => {
    const data = eip2612();
    data.types.EIP712Domain = DOMAIN.slice(0, 2);
    const { permit, notices } = await read(data);
    expect(permit).toBeUndefined();
    expect(notices[0].level).toBe('warning');
  });

  it('warns about a permit it does not know, and lists all of it', async () => {
    const data = make(
      { Permit: 'address spender,Limits limits', Limits: 'uint256[] each' },
      'Permit',
      { spender: SPENDER, limits: { each: ['0x10', 5], total: 9 } },
    );
    const { permit, fields: json, notices } = await read(data);
    expect(permit).toBeUndefined();
    expect(notices[0].text).toContain("doesn't know");
    expect(JSON.parse(json).message).toEqual({
      spender: SPENDER,
      limits: { each: ['16', '5'] },
    });
  });

  it('shows values as they are hashed, and signs those', async () => {
    const data = make(
      { Odd: 'bool yes,bytes raw,string text,bytes4 id,int8 low,address who' },
      'Odd',
      {
        yes: 'false',
        raw: 'hello',
        text: 'a\u202Eb',
        id: '0x01020304',
        low: '-5',
        who: ACCOUNT.toUpperCase().replace('0X', '0x'),
      },
    );
    const { fields: json, data: signed } = await read(data);
    expect(JSON.parse(json).message).toEqual({
      yes: false,
      raw: '0x68656c6c6f',
      text: 'a\\u{202E}b',
      id: '0x01020304',
      low: '-5',
      who: ACCOUNT,
    });
    expect(typedDataHash(signed, 'V4')).toBe(typedDataHash(data, 'V4'));
  });

  it.each([
    ['a value of the wrong type', eip2612({ value: '0.01' }), 'message.value'],
    ['a missing field', eip2612({ value: undefined }), 'message.value'],
    ['a number out of range', single({}, { amount: MAX.toString() }), 'amount'],
    [
      'another network',
      eip2612({}, { name: 'T', chainId: 5, verifyingContract: TOKEN }),
      'chain ID 5',
    ],
    ['an undescribed type', { ...eip2612(), primaryType: 'Other' }, 'type'],
  ])('cannot be signed with %s', async (_name, data, reason) => {
    await expect(read(data)).rejects.toThrow(reason);
  });

  it('says when no network is named', async () => {
    const data = eip2612();
    data.types.EIP712Domain = [DOMAIN[2]];
    expect((await read(data)).notices).toMatchObject([{ level: 'info' }, {}]);
  });

  it('reads V1 and V3', async () => {
    const old = [
      { type: 'string', name: 'Message', value: 'Hi', note: 'unsigned' },
      { type: 'uint32', name: 'A number', value: '1337' },
    ];
    const v1 = await read(old, {}, 'V1');
    expect(JSON.parse(v1.fields)).toEqual([
      { type: 'string', name: 'Message', value: 'Hi' },
      { type: 'uint32', name: 'A number', value: '1337' },
    ]);
    expect(typedDataHash(v1.data, 'V1')).toBe(typedDataHash(old, 'V1'));
    expect((await read(eip2612(), {}, 'V3')).permit).toBeDefined();
  });
});
