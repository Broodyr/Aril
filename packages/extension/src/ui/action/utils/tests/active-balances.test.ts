import { expect, it, vi } from 'vitest';
import { activeBalances } from '../active-balances';

const network = (balance: () => Promise<string>, decimals = 0) =>
  ({ decimals, api: async () => ({ getBalance: balance }) }) as any;
const accounts = [{ address: 'a' }, { address: 'b' }];

it('an older question never replaces a newer one’s balances', async () => {
  const shown: string[][] = [];
  const update = activeBalances(balances => shown.push(balances));
  let answer = (_balance: string) => {};
  const slow = new Promise<string>(resolve => (answer = resolve));
  const before = update(
    network(() => slow),
    accounts,
  );
  // the same network, with an account more, or after a send
  await update(
    network(async () => '12', 1),
    [...accounts, { address: 'c' }],
  );
  answer('999');
  await before;
  expect(shown).toEqual([['1.2', '1.2', '1.2']]);
});

it('a failure shows nothing and hides nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const show = vi.fn();
  await activeBalances(show)(
    network(() => Promise.reject(new Error('down'))),
    accounts,
  );
  expect(show).not.toHaveBeenCalled();
});
