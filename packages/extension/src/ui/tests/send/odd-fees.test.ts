import { beforeEach, describe, expect, it } from 'vitest';
import { openSend, settle, world } from './harness';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import dogecoin from '@/providers/bitcoin/networks/dogecoin';
import { fillWallet, RECIPIENT } from './ordinary-sends';

// A fee rate typed by hand that looks like a slip. The fastest rate here is 12.

beforeEach(fillWallet);

const tick = async (page: Awaited<ReturnType<typeof openSend>>) => {
  page.all('.send-transaction__odd-fee input')[0].click();
  await settle();
};

describe('Bitcoin', () => {
  const open = async (rate: string, amount = '0.0012') => {
    const page = await openSend(bitcoin);
    await settle();
    await page.setTo(RECIPIENT.btc);
    await page.setAmount(amount);
    await page.setRate(rate);
    await settle();
    return page;
  };

  it('500 can be sent only after agreeing to it', async () => {
    const page = await open('500');
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('42 times the fastest rate');
    expect(page.text()).toMatch(/the fee is 0\.00\d+ BTC, \d+% of the amount/);
    await page.pressSend();
    expect(page.isConfirming()).toBe(false);
    await tick(page);
    expect(page.isOn()).toBe(true);
    await page.pressSend();
    await settle();
    expect(page.isConfirming()).toBe(true);
    await page.pressConfirm();
    await settle();
    expect(world.bitcoin.sent).toHaveLength(1);
  });

  it('agreeing to one fee isn’t agreeing to another', async () => {
    const page = await open('500');
    await tick(page);
    expect(page.isOn()).toBe(true);
    await page.setRate('600');
    await settle();
    expect(page.isOn()).toBe(false);
    await page.setRate('5');
    await settle();
    expect(page.isOn()).toBe(true);
    expect(page.all('.send-transaction__odd-fee')).toHaveLength(0);
  });

  it('a low rate asks too when the fee is a large part of the amount', async () => {
    const page = await open('10', '0.0002');
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('% of the amount. Use this fee anyway');
  });

  it('the wallet’s own rates never ask', async () => {
    const page = await openSend(bitcoin);
    await settle();
    await page.setTo(RECIPIENT.btc);
    await page.setAmount('0.0002');
    await page.pickFee('Highest priority');
    await settle();
    expect(page.isOn()).toBe(true);
  });

  it('asks when the going rates could not be loaded', async () => {
    const before = world.before;
    world.before = (what, params) =>
      what === 'btc rates'
        ? new Response('', { status: 500 })
        : before?.(what, params);
    const page = await open('5');
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain("The going rates aren't known");
    await tick(page);
    expect(page.isOn()).toBe(true);
  });
});

it('Dogecoin asks as well', async () => {
  const page = await openSend(dogecoin);
  await settle();
  await page.setTo(RECIPIENT.doge);
  await page.setAmount('5');
  await page.setRate('100000');
  await settle();
  expect(page.isOn()).toBe(false);
  expect(page.text()).toContain('times the fastest rate');
});
