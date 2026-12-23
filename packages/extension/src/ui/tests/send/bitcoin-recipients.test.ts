import { beforeEach, describe, expect, it } from 'vitest';
import { openSend, sendCalmly, settle, world } from './harness';
import { Transaction } from 'bitcoinjs-lib';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import { address } from '@/providers/bitcoin/libs/bitcoinjs';
import { fillWallet } from './ordinary-sends';

// Every type of recipient: that it can be paid, and that the fee is the chosen
// rate for the transaction's real size.

beforeEach(fillWallet);

const ofScript = (script: string) =>
  address.fromOutputScript(Buffer.from(script, 'hex'), bitcoin.networkInfo);
const H20 = '751e76e8199196d454941c45d1b3a323f1433bd6';
const H32 = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
/** and the least they can be sent, as in Bitcoin Core */
const RECIPIENTS: [string, string, number][] = [
  ['bc1q', ofScript(`0014${H20}`), 294],
  ['bc1q of a script', ofScript(`0020${H32}`), 330],
  ['bc1p', ofScript(`5120${H32}`), 330],
  ['1…', ofScript(`76a914${H20}88ac`), 546],
  ['3…', ofScript(`a914${H20}87`), 540],
];
/** a signature is 71 or 72 bytes, and the estimate takes the longer */
const SLACK_PER_INPUT = 0.5;

const send = async (to: string, amount: string | null, rate = '1') => {
  const page = await openSend(bitcoin);
  await settle();
  await page.setTo(to);
  if (amount === null) await page.max();
  else await page.setAmount(amount);
  await page.setRate(rate);
  await sendCalmly(page);
  return Transaction.fromHex(world.bitcoin.sent[0]);
};

describe.each(RECIPIENTS)('to %s', (_type, to, minimum) => {
  it.each([
    ['an amount', '0.0012'],
    ['Max', null],
  ])('%s, at exactly the chosen rate', async (_what, amount) => {
    const tx = await send(to, amount, '3');
    expect(
      address.fromOutputScript(tx.outs[0].script, bitcoin.networkInfo),
    ).toBe(to);
    const spent = tx.ins.length;
    const fee = feeOf(tx);
    expect(fee).toBeGreaterThanOrEqual((3 * tx.weight()) / 4);
    expect(fee).toBeLessThanOrEqual(
      Math.ceil(3 * (tx.virtualSize() + 1 + spent * SLACK_PER_INPUT)),
    );
  });

  it('at 1 sat/vB it is never under what nodes pass on', async () => {
    const tx = await send(to, '0.0012');
    expect(feeOf(tx)).toBeGreaterThanOrEqual(tx.virtualSize());
  });

  it(`takes ${minimum} sats, and not one less`, async () => {
    const page = await openSend(bitcoin);
    await settle();
    await page.setTo(to);
    await page.setAmount(`0.00000${minimum - 1}`);
    await page.setRate('1');
    await settle();
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain(
      `Minimum amount: ${(minimum / 1e8).toFixed(8).replace(/0+$/, '')}`,
    );
    await page.setAmount(`0.00000${minimum}`);
    await settle();
    expect(page.text()).not.toContain('Minimum amount');
    // the fee is a large part of so little
    page.all('.send-consent input')[0].click();
    await settle();
    expect(page.isOn()).toBe(true);
  });
});

const feeOf = (tx: Transaction) => {
  const spent = tx.ins.reduce((sum, { hash, index }) => {
    const id = Buffer.from(hash).reverse().toString('hex');
    return sum + coinValue(`${id}:${index}`);
  }, 0);
  return spent - tx.outs.reduce((sum, o) => sum + o.value, 0);
};
const coinValue = (outpoint: string) => {
  const value = world.bitcoinValue(outpoint);
  expect(value, outpoint).toBeDefined();
  return value!;
};

it.each([
  ['bc1z', 'bc1zzmv50jjgxxhww6ve4g5zpewrkjqhr06fyujpm20tuezdlxmfphcqfc80ve'],
  ['bc1s', 'BC1SW50QGDZ25J'],
])('%s is refused, with the reason', async (start, to) => {
  const page = await openSend(bitcoin);
  await settle();
  await page.setAmount('0.0012');
  await page.setTo(to);
  await settle();
  expect(page.isOn()).toBe(false);
  expect(page.text()).toContain(`start with ${start}`);
  expect(page.text()).toContain('anyone could take what is sent there');
  await page.setTo('bc1nonsense');
  await settle();
  expect(page.text()).toContain('Invalid to address.');
});
