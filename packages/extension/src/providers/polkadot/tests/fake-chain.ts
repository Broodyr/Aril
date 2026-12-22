import { Metadata, TypeRegistry } from '@polkadot/types';
import { compactToU8a, u8aToHex } from '@polkadot/util';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import assetHubDot from '@polkadot/types-support/metadata/v15/asset-hub-polkadot-hex';
import assetHubKsm from '@polkadot/types-support/metadata/v15/asset-hub-kusama-hex';
import networks from '../networks';

const METADATA = { dot: assetHubDot, ksm: assetHubKsm };
export const CHAINS = { dot: networks.assetHubDOT, ksm: networks.assetHubKSM };
export const OWN = '5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM';
export const OTHER = `0x${'07'.repeat(32)}`;

/** The node of an Asset Hub, with its real metadata. */
export const fakeApi = (
  chain: keyof typeof METADATA,
  { free = 10n ** 12n, fee = 10n ** 8n } = {},
): any => {
  const raw: string = METADATA[chain] as any;
  const registry = new TypeRegistry();
  const runtimeMetadata = new Metadata(
    registry,
    `0x${raw.slice(raw.indexOf('6d657461'))}`,
  );
  registry.setMetadata(runtimeMetadata);
  const big = (value: bigint) => ({ toBigInt: () => value });
  return {
    registry,
    runtimeMetadata,
    runtimeVersion: {
      specVersion: registry.createType('u32', 1_000_000),
      transactionVersion: registry.createType('u32', 15),
    },
    genesisHash: registry.createType('Hash', CHAINS[chain].genesisHash),
    createType: registry.createType.bind(registry),
    tx: () => ({ paymentInfo: async () => ({ partialFee: big(fee) }) }),
    query: {
      system: { account: async () => ({ data: { free: big(free) } }) },
      assets: {
        metadata: async (id: any) => {
          const isUsdc = id.toString() === '1337';
          return {
            symbol: { toUtf8: () => (isUsdc ? 'USDC' : '') },
            decimals: { toNumber: () => (isUsdc ? 6 : 0) },
          };
        },
      },
    },
  };
};

const compact = (n: bigint) => u8aToHex(compactToU8a(n)).slice(2);
const id = OTHER.slice(2);
/** Calls as the chain encodes them. */
export const calls = {
  transfer: (amount: bigint) => `0x0a0300${id}${compact(amount)}`,
  transferAll: `0x0a0400${id}00`,
  asset: (asset: bigint, amount: bigint) =>
    `0x3209${compact(asset)}00${id}${compact(amount)}`,
  approveAsset: (asset: bigint, amount: bigint) =>
    `0x3216${compact(asset)}00${id}${compact(amount)}`,
  addProxy: `0x2a0100${id}0000000000`,
  remark: '0x00000c616263',
  batch: (...inner: string[]) =>
    `0x2802${compact(BigInt(inner.length))}${inner.map(c => c.slice(2)).join('')}`,
};

export const payloadOf = (
  method: string,
  extra: Partial<Record<keyof SignerPayloadJSON, unknown>> = {},
): SignerPayloadJSON =>
  ({
    address: OWN,
    method,
    era: '0x1500',
    nonce: '0x00000003',
    tip: `0x${'0'.repeat(32)}`,
    mode: 0,
    metadataHash: null,
    assetId: null,
    genesisHash: CHAINS.dot.genesisHash,
    blockHash: `0x${'11'.repeat(32)}`,
    specVersion: '0x000f4240',
    transactionVersion: '0x0000000f',
    signedExtensions: [],
    version: 4,
    ...extra,
  }) as any;
