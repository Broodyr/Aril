import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GasPriceTypes } from '@/providers/common/types';
import { Lookup } from '../lookup';
import { SendQuestion, SendState } from '../send-state';
import { NAME_WAIT, PATIENCE, TERMS_WAIT } from '../waits';

interface Token {
  id: string;
  symbol: string;
  decimals: number;
  balance: string;
}
const token = (id: string, balance = '1000'): Token => ({
  id,
  symbol: id,
  decimals: 2,
  balance,
});

/** Lookups that are answered by hand, in any order. */
const desk = <Q, A>() => {
  const open: { q: Q; answer: (a: A) => void; fail: (e: Error) => void }[] = [];
  return {
    open,
    ask: (q: Q) =>
      new Promise<A>((answer, fail) => open.push({ q, answer, fail })),
  };
};
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const start = (from = { from: 'A' } as any) => {
  const tokens = desk<string, Token[]>();
  const names = desk<string, string | null>();
  const terms = desk<SendQuestion<Token>, string>();
  const state = new SendState<Token, string>(
    {
      loadTokens: tokens.ask,
      tokenId: ({ id }) => id,
      isAddress: text => /^addr/.test(text),
      lookUpName: names.ask,
      loadTerms: terms.ask,
    },
    () => {},
    from,
  );
  const say = async (list = [token('COIN'), token('USD')]) => {
    tokens.open.splice(0).forEach(({ answer }) => answer(list));
    await flush();
  };
  const wait = (ms = TERMS_WAIT) => vi.advanceTimersByTimeAsync(ms);
  return { state, tokens, names, terms, say, wait };
};
/** Ready to be sent. */
const filled = async () => {
  const all = start();
  await all.say();
  all.state.setRecipient('addr1');
  all.state.setAmount('1.5');
  await all.wait();
  all.terms.open.pop()!.answer('for 1.5');
  await flush();
  expect(all.state.view()).toMatchObject({
    terms: 'for 1.5',
    isComplete: true,
  });
  all.terms.open.length = 0;
  return all;
};

describe('SendState', () => {
  it('asks for the terms of exactly what is on screen', async () => {
    const { state, terms, say, wait } = start();
    await say();
    state.setRecipient('addr1');
    state.setAmount('1.5');
    await wait();
    expect(terms.open).toHaveLength(1);
    expect(terms.open[0].q).toMatchObject({
      from: 'A',
      to: 'addr1',
      token: { id: 'COIN' },
      amount: 150n,
    });
  });

  it.each<[string, (s: SendState<Token, string>) => void]>([
    ['the account', s => s.setFrom('B')],
    ['the token', s => s.setToken(token('USD'))],
    ['the recipient', s => s.setRecipient('addr2')],
    ['the amount', s => s.setAmount('1.6')],
    ['Max', s => s.setMax()],
  ])(
    'a change of %s makes the terms unknown at once',
    async (_what, change) => {
      const { state, terms, say, wait } = await filled();
      change(state);
      expect(state.view().terms).toBeUndefined();
      await say();
      await wait();
      expect(state.view().terms).toBeUndefined();
      terms.open.pop()!.answer('new');
      await flush();
      expect(state.view().terms).toBe('new');
    },
  );

  it('another fee tier changes nothing that has to be looked up', async () => {
    const { state, terms, wait } = await filled();
    state.setTier(GasPriceTypes.FAST);
    await wait();
    expect(state.view()).toMatchObject({ terms: 'for 1.5', tier: 'FAST' });
    expect(terms.open).toEqual([]);
  });

  it('going back to what was asked before asks anew', async () => {
    const { state, terms, wait } = await filled();
    state.setAmount('2');
    state.setAmount('1.5');
    expect(state.view().terms).toBeUndefined();
    await wait();
    expect(terms.open).toHaveLength(1);
  });

  it('drops answers to older questions, in every order', async () => {
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const { state, terms, say, wait } = start();
      await say();
      state.setRecipient('addr1');
      for (const amount of ['1', '2', '3']) {
        state.setAmount(amount);
        await wait();
      }
      const asked = terms.open.splice(0);
      let isIn = false;
      for (const i of order) {
        asked[i].answer(`for ${i + 1}`);
        await flush();
        isIn ||= i === 2;
        expect(state.view().terms).toBe(isIn ? 'for 3' : undefined);
      }
    }
  });

  it('drops the failure of an older question too', async () => {
    const { state, terms, wait } = await filled();
    state.setAmount('2');
    await wait();
    state.setAmount('3');
    await wait();
    const [second, third] = terms.open.splice(0);
    third.answer('for 3');
    second.fail(new Error('late'));
    await flush();
    expect(state.view()).toMatchObject({ terms: 'for 3', termsError: '' });
  });

  it('another account clears Max and keeps a typed amount', async () => {
    const { state, say } = await filled();
    state.setFrom('B');
    expect(state.view()).toMatchObject({ amountText: '1.5', tokens: [] });
    await say();
    state.setMax();
    state.setFrom('C');
    expect(state.view()).toMatchObject({ amountText: '', isMax: false });
    await say();
    expect(state.view()).toMatchObject({ isMax: false, isComplete: false });
  });

  it('another account goes back to the token Send was opened for', async () => {
    const { state, say } = await filled();
    state.setToken(token('USD'));
    state.setAmount('3');
    state.setFrom('B');
    await say();
    // 3 USD never become 3 COIN
    expect(state.view()).toMatchObject({
      token: { id: 'COIN' },
      amountText: '',
    });
  });

  it('the balances of an account that is no longer picked are dropped', async () => {
    const { state, tokens } = start();
    state.setFrom('B');
    const [forA, forB] = tokens.open.splice(0);
    forB.answer([token('COIN', '7')]);
    await flush();
    forA.answer([token('COIN', '999')]);
    await flush();
    expect(state.view().coin?.balance).toBe('7');
  });

  it('says when the token it was opened for is missing', async () => {
    const { state, say } = start({ from: 'A', tokenId: 'NFT' });
    await say();
    expect(state.view().loadError).toContain('missing');
    expect(state.view().token).toBeUndefined();
    state.retry();
    expect(state.view()).toMatchObject({ isLoading: true, loadError: '' });
    await say([token('COIN'), token('NFT')]);
    expect(state.view().token?.id).toBe('NFT');
  });

  it('gives up on balances that never come, and asks again', async () => {
    const { state, tokens, say, wait } = start();
    await wait(PATIENCE);
    expect(state.view()).toMatchObject({
      isLoading: false,
      loadError: 'The network took too long to answer',
    });
    state.retry();
    expect(tokens.open).toHaveLength(2);
    await say();
    expect(state.view().loadError).toBe('');
  });

  it('asks nothing about an amount that cannot be sent', async () => {
    const { state, terms, wait } = await filled();
    for (const amount of ['', '0', '1e3', '99999', '0.001']) {
      state.setAmount(amount);
      await wait();
      expect(state.view().isComplete).toBe(false);
      expect(terms.open.every(({ q }) => q.amount === null)).toBe(true);
    }
  });

  describe('names', () => {
    it('are looked up once they stand, and give way to their address', async () => {
      const { state, names, say, wait } = start();
      await say();
      for (const text of ['al', 'al.e', 'al.eth']) state.setRecipient(text);
      expect(state.view().recipient).toMatchObject({
        isLooking: true,
        address: null,
        problem: '',
      });
      await wait(NAME_WAIT);
      expect(names.open.map(({ q }) => q)).toEqual(['al.eth']);
      names.open[0].answer('addr9');
      await flush();
      expect(state.view().recipient).toEqual({
        text: 'addr9',
        address: 'addr9',
        name: 'al.eth',
        isLooking: false,
        problem: '',
      });
      state.setRecipient('addr9x');
      expect(state.view().recipient.name).toBeUndefined();
    });

    it.each(['addr2', 'bob.eth', ''])(
      'never replace "%s" that was entered after them',
      async entered => {
        const { state, names, say, wait } = start();
        await say();
        state.setRecipient('al.eth');
        await wait(NAME_WAIT);
        state.setRecipient(entered);
        await wait(NAME_WAIT);
        names.open[0].answer('addr9');
        await flush();
        expect(state.view().recipient.text).toBe(entered);
        expect(state.view().recipient.name).toBeUndefined();
      },
    );

    it('that lead nowhere say so', async () => {
      const { state, names, say, wait } = start();
      await say();
      state.setRecipient('al.eth');
      await wait(NAME_WAIT);
      names.open[0].answer(null);
      await flush();
      expect(state.view().recipient.problem).toContain('al.eth');
      state.setRecipient('nonsense');
      expect(state.view().recipient.problem).toBe('Invalid to address.');
    });

    it('that lead to another chain’s address are not used', async () => {
      const { state, names, say, wait } = start();
      await say();
      state.setRecipient('al.eth');
      await wait(NAME_WAIT);
      names.open[0].answer('0xother');
      await flush();
      expect(state.view().recipient).toMatchObject({
        text: 'al.eth',
        address: null,
      });
    });
  });

  it('is quiet after it has been stopped', async () => {
    const { state, tokens, terms, wait } = start();
    state.stop();
    tokens.open[0].answer([token('COIN')]);
    await wait(PATIENCE);
    expect(terms.open).toEqual([]);
    expect(state.view().tokens).toEqual([]);
  });
});

describe('Lookup', () => {
  it('can change an answer without a new question', async () => {
    const onChange = vi.fn();
    const lookup = new Lookup<number>({ onChange });
    lookup.change(n => n + 1);
    expect(lookup.value).toBeUndefined();
    lookup.ask('x', async () => 1);
    await flush();
    lookup.change(n => n + 1);
    expect(lookup.value).toBe(2);
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});
