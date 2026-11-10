import { describe, it, expect } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import { isKept } from '..';

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const entry = (over: Partial<Activity>): Activity => ({
  network: NetworkNames.Sepolia,
  from: '0x1',
  to: '0x2',
  value: '1',
  timestamp: NOW - 13 * HOUR,
  isIncoming: false,
  transactionHash: '0xabc',
  token: { name: 'Sepolia', symbol: 'SEP', decimals: 18, icon: '' },
  status: ActivityStatus.pending,
  type: ActivityType.transaction,
  ...over,
});

describe('isKept', () => {
  it('drops a pending entry after 12 hours', () => {
    expect(isKept(entry({}), NOW)).toBe(false);
    expect(isKept(entry({ timestamp: NOW - 11 * HOUR }), NOW)).toBe(true);
  });

  it('keeps an EVM send this wallet signed until it resolves', () => {
    expect(isKept(entry({ signedTx: '0x02f8', nonce: '0x0' }), NOW)).toBe(true);
  });

  it('keeps settled entries of any age', () => {
    expect(
      isKept(entry({ status: ActivityStatus.success, timestamp: 0 }), NOW),
    ).toBe(true);
  });
});
