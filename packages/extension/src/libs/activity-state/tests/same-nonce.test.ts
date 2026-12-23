import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import ActivityState from '..';
import wrapActivityHandler from '../wrap-activity-handler';

// A pending send is only overtaken by another transaction of its own account.

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const { pending, success, failed, dropped } = ActivityStatus;
const EVM_ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const entry = (transactionHash: string, over: Partial<Activity>): Activity => ({
  network: NetworkNames.Ethereum,
  from: EVM_ME.toLowerCase(),
  to: '0x2',
  value: '1',
  timestamp: Date.now(),
  isIncoming: false,
  transactionHash,
  token: { name: 'Coin', symbol: 'COIN', decimals: 18, icon: '' },
  status: pending,
  type: ActivityType.transaction,
  ...over,
});
/** the list after this wallet's records met what the network's history says */
const after = async (
  stored: Activity[],
  history: Activity[],
  network = NetworkNames.Ethereum,
  address = EVM_ME,
) => {
  await new ActivityState().addActivities(stored, { address, network });
  const list = await wrapActivityHandler(async () => history)(
    { name: network } as any,
    address,
  );
  return Object.fromEntries(
    list.map(a => [
      a.transactionHash,
      `${a.status}${a.replaced ? ', replaced' : ''}`,
    ]),
  );
};
beforeEach(clearStored);

describe('A pending Ethereum send', () => {
  const sent = entry('0xsent', { nonce: '0x5', signedTx: '0x02f8' });

  it.each([success, failed])(
    'stays when an incoming one with the same number is %s',
    async status => {
      const incoming = entry('0xincoming', {
        from: '0x00000000000000000000000000000000000000aa',
        isIncoming: true,
        nonce: '0x5',
        status,
      });
      expect(await after([sent], [incoming])).toEqual({
        '0xsent': 'pending',
        '0xincoming': status,
      });
    },
  );

  it.each([
    ['success', success, EVM_ME.toLowerCase(), '0x5'],
    ['failed', failed, EVM_ME.toLowerCase(), '0x5'],
    ['success, address with capitals', success, EVM_ME, '0x5'],
    ['success, number written otherwise', success, EVM_ME, '0x05'],
  ])(
    'reads replaced when another of its account took its number (%s)',
    async (_name, status, from, nonce) => {
      const faster = entry('0xfaster', { from, nonce, status });
      expect(await after([sent], [faster])).toEqual({
        '0xsent': 'dropped, replaced',
        '0xfaster': status,
      });
    },
  );

  it('and its Speed up settle each other, whichever goes through', async () => {
    const faster = entry('0xfaster', { nonce: '0x5', signedTx: '0x02f9' });
    const mined = (a: Activity) => ({ ...a, status: success });
    expect(await after([sent, faster], [mined(faster)])).toEqual({
      '0xsent': 'dropped, replaced',
      '0xfaster': 'success',
    });
    await clearStored();
    expect(await after([sent, faster], [mined(sent)])).toEqual({
      '0xsent': 'success',
      '0xfaster': 'dropped, replaced',
    });
  });

  it('isn’t touched by another number, or by one that is pending', async () => {
    const others = [
      entry('0xother', { nonce: '0x6', status: success }),
      entry('0xwaiting', { nonce: '0x5' }),
    ];
    expect((await after([sent], others))['0xsent']).toBe('pending');
  });
});

it('What is finished stays as it was', async () => {
  const stored = [
    entry('0xrefused', { nonce: '0x5', status: failed }),
    entry('0xold', { nonce: '0x5', status: success }),
    entry('0xreplaced', { nonce: '0x5', status: dropped, replaced: true }),
  ];
  const history = [entry('0xmined', { nonce: '0x5', status: success })];
  expect(await after(stored, history)).toEqual({
    '0xrefused': 'failed',
    '0xold': 'success',
    '0xreplaced': 'dropped, replaced',
    '0xmined': 'success',
  });
});

describe.each([
  [
    NetworkNames.Bitcoin,
    'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  ],
  [
    NetworkNames.Polkadot,
    '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5',
    '14E5nqKAp3oAJcmzgZhUD2RcptBeUBScxKHgJKU4HPNcKVf3',
  ],
  [
    NetworkNames.Solana,
    '4zvwRjXUKGfvwnParsHAS3HuSVzV5cA4McphgmoCtajS',
    '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
  ],
])('A pending %s send', (network, me, other) => {
  // these records have no number today; if they ever do, the same holds
  it.each([undefined, '0'])('stays beside others (number %s)', async nonce => {
    const mine = entry('sent', { network, from: me, nonce });
    const incoming = entry('incoming', {
      network,
      from: other,
      nonce,
      isIncoming: true,
      status: success,
    });
    // an address that only differs in its capitals is another one
    const similar = entry('similar', {
      network,
      from: me.toUpperCase(),
      nonce,
      status: success,
    });
    expect(await after([mine], [incoming, similar], network, me)).toEqual({
      sent: 'pending',
      incoming: 'success',
      similar: 'success',
    });
  });

  it('is updated when it goes through', async () => {
    const mine = entry('sent', { network, from: me });
    expect(
      await after([mine], [{ ...mine, status: success }], network, me),
    ).toEqual({ sent: 'success' });
  });
});
