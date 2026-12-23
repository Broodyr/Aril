import { expect, it } from 'vitest';
import { fromBase } from '@enkryptcom/utils';
import { NetworkNames } from '@enkryptcom/types';
import { address as btcAddress } from 'bitcoinjs-lib';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { ProviderName } from '@/types/provider';
import { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { substrate, world } from './harness';
import { chains, Read } from './chains';
import { readBitcoin, readEvm, TOKENS } from './nodes';
import { makeSend, OrdinarySend } from './ordinary-sends';

/** The last transaction that was sent, read without the wallet's code. */
const readSent = ({ network }: OrdinarySend): Read => {
  if (network.provider === ProviderName.ethereum) {
    const raw = world.evm.sent[0];
    return {
      ...chains.evm.read(raw),
      token: readEvm(raw).data === '0x' ? undefined : readEvm(raw).to,
    };
  }
  if (network.provider === ProviderName.polkadot)
    return chains.dot.read(substrate.sent[0]);
  if (network.provider === ProviderName.solana)
    return chains.sol.read(world.solana.sent[0]);
  const isBitcoin = network.name === NetworkNames.Bitcoin;
  const [raw] = isBitcoin ? world.bitcoin.sent : world.otherCoin.sent;
  const [{ script, value }] = readBitcoin(raw).outputs;
  return {
    to: btcAddress.fromOutputScript(
      Buffer.from(script, 'hex'),
      (network as BitcoinNetwork).networkInfo,
    ),
    amount: BigInt(value),
  };
};

/** The confirm screen against what was signed. */
const checkShown = (send: OrdinarySend, shown: string) => {
  const { network } = send;
  const { to, amount, token } = readSent(send);
  expect(shown).toContain(network.displayAddress(to));
  const decimals = !token
    ? network.decimals
    : (TOKENS[token.toLowerCase()]?.decimals ?? 6);
  const symbol = !token
    ? network.currencyName
    : (TOKENS[token.toLowerCase()]?.symbol ?? 'USDC');
  if (amount === undefined) expect(shown).toContain('Everything, about');
  else {
    expect(shown).not.toContain('Everything');
    expect(shown).toContain(
      `Amount${fromBase(amount.toString(), decimals)} ${symbol}`,
    );
  }
  if (network.provider !== ProviderName.ethereum) return;
  const tx = readEvm(world.evm.sent[0]);
  const l1 = world.evm.l1Fee ? world.evm.l1Fee(0) : 0n;
  // the L1 fee depends on the size, which the oracle here may count
  if (l1 && world.evm.l1Fee!(1) !== l1) return;
  const { value } = formatFloatingPointValue(
    fromBase((tx.gasLimit * tx.price + l1).toString(), network.decimals),
  );
  expect(shown).toContain(value);
};

/**
 * The transactions of ordinary sends, byte for byte. The recordings (the
 * snapshots) were made with the four send screens as they were before they
 * shared their logic.
 */
export const compareWithRecording = (sends: Record<string, OrdinarySend>) =>
  it.each(Object.entries(sends))('%s', async (_name, send) => {
    const { shown, signed, sent } = await makeSend(send);
    expect(signed.length).toBeGreaterThan(0);
    expect({ signed, sent }).toMatchSnapshot();
    checkShown(send, shown!);
  });
