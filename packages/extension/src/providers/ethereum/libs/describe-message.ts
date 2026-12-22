import { describeSignIn } from '@/libs/signing/sign-in';
import { hexToBuffer } from '@enkryptcom/utils';
import { DescribedText, describeText } from '@/libs/signing/text';

export interface MessageDescription extends DescribedText {
  /** what gets signed */
  bytes: Buffer;
}

/** Fork: a message to sign for a site, given as whole bytes in hex. */
export const describeMessage = (
  hex: string,
  domain: string,
): MessageDescription => {
  const bytes = hexToBuffer(hex);
  const described = describeText(bytes);
  return {
    bytes,
    ...described,
    notices: [...describeSignIn(bytes, domain), ...described.notices],
  };
};
