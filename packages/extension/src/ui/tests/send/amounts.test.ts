import { beforeEach, describe, expect, it } from 'vitest';
import { openSend, sendCalmly, settle, signed } from './harness';
import { chains } from './chains';
import { fillWallet } from './ordinary-sends';

// One reading of amounts on all four screens.

beforeEach(fillWallet);

describe.each(Object.entries(chains))('%s', (_name, chain) => {
  const { network, to } = chain;
  const open = async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    return page;
  };

  it.each([
    ['  0.0021 ', '0.0021'],
    ['0,0021', '0.0021'],
    ['.0021', '0.0021'],
  ])('sends "%s" as %s', async (entered, meant) => {
    const page = await open();
    await page.setAmount(entered);
    const shown = await sendCalmly(page);
    expect(shown).toContain(meant);
    expect(chain.read(chain.sent()[0]).amount).toBe(
      BigInt(Math.round(Number(meant) * 10 ** 8)) *
        10n ** BigInt(network.decimals - 8),
    );
  });

  it.each([
    ['1e-3', /plain number/],
    ['0x1', /plain number/],
    ['-0.1', /plain number/],
    ['0.0 1', /plain number/],
    ['1,234', /two ways/],
    [`0.${'0'.repeat(network.decimals)}1`, /Too many decimals/],
  ])('refuses "%s" and says why', async (entered, why) => {
    const page = await open();
    await page.setAmount(entered);
    await settle();
    expect(page.isOn()).toBe(false);
    expect(page.text()).toMatch(why);
    await page.pressSend();
    expect(page.isConfirming()).toBe(false);
    expect(signed).toEqual([]);
    await page.setAmount('0.0021');
    await settle();
    expect(page.isOn(), page.text()).toBe(true);
  });
});
