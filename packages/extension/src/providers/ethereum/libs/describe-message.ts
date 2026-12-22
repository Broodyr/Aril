import { hexToBuffer } from '@enkryptcom/utils';
import { DescribedText, describeText } from '@/libs/signing/text';

export interface MessageDescription extends DescribedText {
  /** what gets signed */
  bytes: Buffer;
}

/** Fork: a message to sign, given as whole bytes in hex. */
export const describeMessage = (hex: string): MessageDescription => {
  const bytes = hexToBuffer(hex);
  return { bytes, ...describeText(bytes) };
};
