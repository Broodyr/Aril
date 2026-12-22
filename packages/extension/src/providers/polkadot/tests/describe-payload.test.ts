// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { findChain } from '../libs/built-in-chains';
import { describePayload } from '../libs/describe-payload';
import { describeRaw } from '../libs/describe-raw';
import { calls, CHAINS, fakeApi, OTHER, payloadOf } from './fake-chain';

vi.mock('webextension-polyfill', () => ({ default: {} }));

const read = (
  payload: any,
  chain: 'dot' | 'ksm' = 'dot',
  api = fakeApi(chain),
) => describePayload(payload, { api, network: CHAINS[chain] });
const to = CHAINS.dot.displayAddress(OTHER);
const signedBytes = (payload: any) => u8aToHex(payload.toU8a({ method: true }));

describe('Polkadot payload description', () => {
  it('reads a transfer of the network’s coin', async () => {
    const shown = await read(payloadOf(calls.transfer(12_345_678_901n)));
    expect(shown).toMatchObject({
      call: 'balances.transferKeepAlive',
      transfers: [
        { to, amount: '1.2345678901', symbol: 'DOT', native: 12_345_678_901n },
      ],
      spends: 12_345_678_901n,
      tip: 0n,
      fee: 10n ** 8n,
      notices: [],
      isUnknown: false,
    });
    expect(shown.rows[0]).toMatchObject({
      label: 'Call',
      value: 'balances.transferKeepAlive',
    });
    // call, era, nonce, tip, no asset, no metadata hash, what the chain adds
    expect(signedBytes(shown.payload)).toBe(
      [
        calls.transfer(12_345_678_901n),
        '1500',
        '0c',
        '00',
        '00',
        '00',
        '40420f00',
        '0f000000',
        CHAINS.dot.genesisHash.slice(2),
        '11'.repeat(32),
        '00',
      ].join(''),
    );
  });

  it('reads one that sends everything', async () => {
    const { transfers, spends } = await read(payloadOf(calls.transferAll));
    expect(transfers).toEqual([{ to, amount: 'Everything', symbol: 'DOT' }]);
    expect(spends).toBe(0n);
  });

  it('reads asset transfers in the asset’s own units', async () => {
    const usdc = await read(payloadOf(calls.asset(1337n, 2_500_000n)));
    expect(usdc).toMatchObject({
      call: 'assets.transferKeepAlive',
      transfers: [{ to, amount: '2.5', symbol: 'USDC', note: 'Asset 1337' }],
      spends: 0n,
      isUnknown: false,
    });
    const other = await read(payloadOf(calls.asset(77n, 2_500_000n)));
    expect(other.transfers[0]).toMatchObject({
      amount: '2,500,000',
      symbol: 'raw units of an unknown asset',
      note: expect.stringContaining('check the number'),
    });
  });

  it.each([
    [
      'an approval',
      calls.approveAsset(1337n, 1_000_000n),
      'May spend your tokens',
      '1 USDC',
    ],
    ['a proxy', calls.addProxy, 'May act for your account', 'As Any'],
  ])('warns about %s', async (_name, call, label, note) => {
    const { rows, notices, isUnknown } = await read(payloadOf(call));
    expect(rows).toContainEqual({
      label,
      value: to,
      note: expect.stringContaining(note),
      isCode: true,
    });
    expect(notices).toMatchObject([{ level: 'danger' }]);
    expect(isUnknown).toBe(false);
  });

  it('names a call it can’t explain, and shows all of it', async () => {
    const shown = await read(payloadOf(calls.remark));
    expect(shown).toMatchObject({
      call: 'system.remark',
      isUnknown: true,
      notices: [
        { level: 'warning', text: expect.stringContaining('system.remark') },
      ],
    });
    expect(shown.details).toContainEqual({
      label: 'remark',
      value: 'abc',
      isCode: true,
    });
    expect(shown.details).toContainEqual({
      label: 'Call as signed',
      value: calls.remark,
      isCode: true,
    });
  });

  it('looks into a batch', async () => {
    const both = await read(
      payloadOf(calls.batch(calls.transfer(10n ** 10n), calls.transfer(5n))),
    );
    expect(both.call).toBe('utility.batchAll');
    expect(both.transfers.map(({ amount }) => amount)).toEqual([
      '1',
      '0.0000000005',
    ]);
    expect(both.spends).toBe(10n ** 10n + 5n);
    const mixed = await read(
      payloadOf(calls.batch(calls.transfer(1n), calls.remark)),
    );
    expect(mixed.isUnknown).toBe(true);
    expect(mixed.rows[0].note).toBe(
      'balances.transferKeepAlive, system.remark',
    );
  });

  it('shows a tip', async () => {
    const { tip } = await read(
      payloadOf(calls.remark, { tip: '0x000000000000000000000000e8d4a51000' }),
    );
    expect(tip).toBe(10n ** 12n);
  });

  it('points out a transaction that never expires', async () => {
    const mortal = await read(payloadOf(calls.transferAll));
    expect(mortal.rows.at(-1)!.value).toBe('Within 64 blocks');
    const immortal = await read(payloadOf(calls.transferAll, { era: '0x00' }));
    expect(immortal.rows.at(-1)!.value).toBe('Never');
    expect(immortal.notices[0].text).toContain('never expires');
  });

  it('takes the extensions from the chain, not from the site', async () => {
    const plain = await read(payloadOf(calls.transferAll));
    for (const signedExtensions of [
      [],
      ['CheckNonce'],
      ['ChargeTransactionPayment', 'CheckGenesis'],
    ]) {
      const { payload } = await read(
        payloadOf(calls.transferAll, { signedExtensions }),
      );
      expect(signedBytes(payload)).toBe(signedBytes(plain.payload));
    }
  });

  it('refuses a payload hidden in the call of another chain', async () => {
    const real = await read(payloadOf(calls.transferAll));
    const hidden = payloadOf(signedBytes(real.payload), {
      genesisHash: CHAINS.ksm.genesisHash,
      blockHash: CHAINS.ksm.genesisHash,
    });
    await expect(read(hidden, 'ksm')).rejects.toThrow("can't be shown exactly");
  });

  it.each([
    ['bytes after the call', `${calls.remark}00`, {}, "can't be shown exactly"],
    ['a call the chain doesn’t have', '0xfefe00', {}, 'Unable to find Call'],
    ['a call that isn’t hex', 'remark', {}, "isn't hex"],
    [
      'another chain',
      calls.remark,
      { genesisHash: CHAINS.ksm.genesisHash },
      'another chain',
    ],
    [
      'an older version of the chain',
      calls.remark,
      { specVersion: '0x000f423f' },
      'has been upgraded',
    ],
    ['another format', calls.remark, { version: 5 }, "aren't supported"],
  ])('refuses %s', async (_name, call, extra, reason) => {
    await expect(read(payloadOf(call, extra))).rejects.toThrow(reason);
  });

  it('refuses a node of another chain', async () => {
    await expect(
      read(payloadOf(calls.remark), 'dot', fakeApi('ksm')),
    ).rejects.toThrow("isn't on Asset Hub");
  });

  it('refuses a chain with a rule that it can’t include', async () => {
    const api = fakeApi('dot');
    const [first, ...rest] =
      api.runtimeMetadata.asV15.extrinsic.signedExtensions;
    const withUnknown = (additionalSigned: any) => ({
      ...api,
      runtimeMetadata: {
        version: 15,
        asV15: {
          extrinsic: {
            signedExtensions: [
              { identifier: 'Brand New', type: first.type, additionalSigned },
              first,
              ...rest,
            ],
          },
        },
      },
    });
    const isEmpty = first.additionalSigned;
    const genesis = [first, ...rest].find(
      ({ identifier }) => identifier.toString() === 'CheckGenesis',
    ).additionalSigned;
    const payload = payloadOf(calls.remark);
    await expect(read(payload, 'dot', withUnknown(genesis))).rejects.toThrow(
      'Brand New',
    );
    expect(await read(payload, 'dot', withUnknown(isEmpty))).toBeTruthy();
  });

  it('works without the fee and the balance', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = fakeApi('dot');
    api.tx = () => ({ paymentInfo: () => Promise.reject(new Error('down')) });
    api.query.system.account = () => Promise.reject(new Error('down'));
    const { fee, balance } = await read(payloadOf(calls.remark), 'dot', api);
    expect([fee, balance]).toEqual([undefined, undefined]);
  });
});

describe('built-in chains', () => {
  it('are found by genesis hash, however it is written', () => {
    const hash = CHAINS.dot.genesisHash;
    expect(findChain(hash)).toBe(CHAINS.dot);
    expect(findChain(`0x${hash.slice(2).toUpperCase()}`)).toBe(CHAINS.dot);
    for (const other of [undefined, '', '0x01', `0x${'00'.repeat(32)}`])
      expect(findChain(other)).toBeUndefined();
  });
});

describe('raw data', () => {
  const read = (bytes: Uint8Array | string) =>
    describeRaw(
      u8aToHex(typeof bytes === 'string' ? Buffer.from(bytes) : bytes),
    );

  it('is signed in a wrapper, and shown without it', () => {
    for (const sent of ['hello', '<Bytes>hello</Bytes>']) {
      const { bytes, text } = read(sent);
      expect(text).toBe('hello');
      expect(bytes.toString()).toBe('<Bytes>hello</Bytes>');
    }
  });

  it('shows what isn’t text as hex, and wraps everything', () => {
    const binary = read(hexToU8a('0xff00'));
    expect(binary).toMatchObject({ text: '0xff00', isReadable: false });
    expect(binary.bytes.toString('latin1')).toBe('<Bytes>\xff\x00</Bytes>');
    const ethereum = '\x19Ethereum Signed Message:\n1a';
    expect(read(ethereum).bytes.toString()).toBe(`<Bytes>${ethereum}</Bytes>`);
  });
});
