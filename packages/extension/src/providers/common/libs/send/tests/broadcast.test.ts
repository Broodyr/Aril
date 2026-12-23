import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { ActivityStatus, ActivityType } from '@/types/activity';
import { accepted, Delivery, Outcome, refused, unknown } from '../broadcast';
import { BROADCAST_PATIENCE } from '../waits';

const owner = { address: 'me', network: NetworkNames.Ethereum };
const activity = {
  network: NetworkNames.Ethereum,
  from: 'me',
  to: 'you',
  value: '1',
  timestamp: 1,
  isIncoming: false,
  token: { name: '', symbol: '', decimals: 0, icon: '' },
  type: ActivityType.transaction,
};

const start = (answers: (() => Promise<Outcome>)[], isPending = false) => {
  const log: string[] = [];
  const outcomes: Outcome[] = [];
  const delivery = new Delivery(
    {
      hash: '0x1',
      broadcast: mayBeOut => {
        log.push(`broadcast ${mayBeOut}`);
        return answers.shift()!();
      },
      after: ({ kind }) => log.push(`after ${kind}`),
    },
    activity,
    owner,
    {
      addActivities: async ([{ status, transactionHash }]) => {
        log.push(`save ${transactionHash} ${status}`);
      },
      isPending: async () => isPending,
      markRefused: async hash => {
        log.push(`refuse ${hash}`);
      },
    },
    outcome => outcomes.push(outcome),
  );
  return { delivery, log, outcomes };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Delivery', () => {
  it('the same transaction signed again may be out already', async () => {
    const { delivery, log } = start([async () => unknown('?')], true);
    await delivery.deliver();
    expect(log).toContain('broadcast true');
  });

  it('saves before it sends', async () => {
    const { delivery, log, outcomes } = start([async () => accepted]);
    await delivery.deliver();
    expect(log).toEqual([
      `save 0x1 ${ActivityStatus.pending}`,
      'broadcast false',
      'after accepted',
    ]);
    expect(outcomes).toEqual([accepted]);
  });

  it('sends nothing that could not be saved', async () => {
    const broadcast = vi.fn();
    const delivery = new Delivery(
      { hash: '0x1', broadcast },
      activity,
      owner,
      {
        addActivities: async () => {
          throw new Error('the disk is full');
        },
        isPending: async () => false,
        markRefused: vi.fn(),
      },
      () => {},
    );
    await expect(delivery.deliver()).rejects.toThrow('the disk is full');
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('marks only a refusal as failed', async () => {
    const no = start([async () => refused('no')]);
    await no.delivery.deliver();
    expect(no.log).toContain('refuse 0x1');
    const maybe = start([async () => unknown('?')]);
    await maybe.delivery.deliver();
    expect(maybe.log.join()).not.toContain('refuse');
  });

  it('an error on the way is unknown, and the next try knows it', async () => {
    const { delivery, log, outcomes } = start([
      async () => {
        throw new Error('the line is dead');
      },
      async () => accepted,
    ]);
    await delivery.deliver();
    expect(outcomes).toEqual([unknown('the line is dead')]);
    await delivery.deliver();
    expect(outcomes[1]).toEqual(accepted);
    expect(log.filter(l => l.startsWith('broadcast'))).toEqual([
      'broadcast false',
      'broadcast true',
    ]);
    expect(log.filter(l => l.startsWith('save'))).toHaveLength(1);
  });

  it('no answer in time is unknown; a late one still counts', async () => {
    let answer = (_o: Outcome) => {};
    const { delivery, outcomes } = start([
      () => new Promise(resolve => (answer = resolve)),
    ]);
    const delivered = delivery.deliver();
    await vi.advanceTimersByTimeAsync(BROADCAST_PATIENCE);
    await delivered;
    expect(outcomes.map(o => o.kind)).toEqual(['unknown']);
    answer(accepted);
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomes.map(o => o.kind)).toEqual(['unknown', 'accepted']);
  });

  it('a late answer to a first try does not interrupt a second', async () => {
    let first = (_o: Outcome) => {};
    let second = (_o: Outcome) => {};
    const { delivery, outcomes } = start([
      () => new Promise(resolve => (first = resolve)),
      () => new Promise(resolve => (second = resolve)),
    ]);
    const one = delivery.deliver();
    await vi.advanceTimersByTimeAsync(BROADCAST_PATIENCE);
    await one;
    const two = delivery.deliver();
    first(refused('too late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomes).toHaveLength(1);
    second(accepted);
    await two;
    expect(outcomes.map(o => o.kind)).toEqual(['unknown', 'accepted']);
  });
});
