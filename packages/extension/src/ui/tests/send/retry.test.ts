import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hold, openSend, sendCalmly, settle, world } from './harness';
import { chains } from './chains';
import { fillWallet } from './ordinary-sends';

// When the balances can't be loaded, every screen says so and offers a retry.

beforeEach(fillWallet);

const pressRetry = (page: Awaited<ReturnType<typeof openSend>>) =>
  page
    .all('a.button')
    .find(b => b.textContent!.trim() === 'Try again')!
    .click();

describe.each(Object.entries(chains))('%s', (_name, chain) => {
  it('balances that fail can be asked for again', async () => {
    world.before = what => {
      if (chain.balances.test(what)) throw new Error('the node is down');
      return undefined;
    };
    const page = await openSend(chain.network);
    await vi.waitFor(
      () => expect(page.text()).toContain("Couldn't load your balances"),
      8000,
    );
    expect(page.isOn()).toBe(false);
    world.before = undefined;
    pressRetry(page);
    await settle();
    expect(page.text()).not.toContain("Couldn't load your balances");
    await page.setTo(chain.to);
    await page.setAmount('0.0021');
    await sendCalmly(page);
    expect(chain.sent()).toHaveLength(1);
  });

  it('so can balances that never come', async () => {
    const silence = hold(chain.balances);
    const page = await openSend(chain.network);
    await vi.waitFor(
      () => expect(page.text()).toContain("Couldn't load your balances"),
      8000,
    );
    silence.release();
    pressRetry(page);
    await settle();
    await page.setTo(chain.to);
    await page.setAmount('0.0021');
    await sendCalmly(page);
    expect(chain.sent()).toHaveLength(1);
  });
});
