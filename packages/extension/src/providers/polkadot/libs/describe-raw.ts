import { u8aIsWrapped, u8aUnwrapBytes } from '@polkadot/util';
import { hexToBuffer } from '@enkryptcom/utils';
import { DescribedText, describeText } from '@/libs/signing/text';

export interface RawDescription extends DescribedText {
  /** what gets signed: always wrapped, so it can never be a transaction */
  bytes: Buffer;
}

/** Fork: raw data to sign, given as whole bytes in hex. */
export const describeRaw = (hex: string): RawDescription => {
  const sent = hexToBuffer(hex);
  const bytes = u8aIsWrapped(sent, false)
    ? sent
    : Buffer.concat([Buffer.from('<Bytes>'), sent, Buffer.from('</Bytes>')]);
  // the wrapper is the same for every message, so it isn't shown
  return { bytes, ...describeText(u8aUnwrapBytes(bytes)) };
};
