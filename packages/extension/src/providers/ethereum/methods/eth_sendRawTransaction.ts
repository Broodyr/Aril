import { keccak256 } from 'web3-utils';
import type EthereumProvider from '..';
import { DappMethod, FORWARD } from '@/libs/dapp-gate';
import { asList, asText } from '@/libs/dapp-gate/params';
import { errorText } from '@/libs/error';
import { inTime } from '@/libs/utils/in-time';
import { unknown } from '@/providers/common/libs/send/broadcast';
import { BROADCAST_PATIENCE } from '@/providers/common/libs/send/waits';
import { broadcastEvm } from '../libs/broadcast';

/** One with blobs is sent with more than what its hash is made of. */
const isWithBlobs = (raw: string) => /^0x03/.test(raw);

const method: DappMethod<EthereumProvider, string> = {
  names: ['eth_sendRawTransaction'],
  // a node call: the transaction is already signed
  needs: 'nothing',
  parse: params => {
    const raw = asText(asList(params, 1)[0], 'transaction');
    if (!/^0x([0-9a-f]{2})+$/i.test(raw))
      throw new Error("the transaction isn't hex");
    return raw;
  },
  // Fork: an error only when a node clearly refused it. A site may answer an
  // error with another payment, but can follow a transaction by its hash.
  run: async ({ params: raw, network }) => {
    if (isWithBlobs(raw)) return FORWARD;
    const hash = keccak256(raw) as string;
    const outcome = await inTime(
      broadcastEvm(network!, raw, hash, false),
      BROADCAST_PATIENCE,
      "The network didn't answer.",
    ).catch(e => unknown(errorText(e)));
    if (outcome.kind === 'refused')
      throw outcome.error ?? new Error(outcome.reason);
    if (outcome.kind === 'unknown')
      console.warn(`eth_sendRawTransaction ${hash}: ${outcome.reason}`);
    return hash;
  },
};
export default method;
