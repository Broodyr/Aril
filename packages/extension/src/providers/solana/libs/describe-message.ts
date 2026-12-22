import { describeText, DescribedText } from '@/libs/signing/text';
import { describeSignIn } from '@/libs/signing/sign-in';

export interface MessageDescription extends DescribedText {
  /** what gets signed */
  bytes: Buffer;
  /** why this can't be signed */
  refusal?: string;
}

/**
 * Fork: a message for a Solana account to sign. Whichever way a site sends a
 * sign-in, one that names another site gets a warning.
 */
export const describeMessage = (
  bytes: Buffer,
  { origin, publicKey }: { origin: string; publicKey: Buffer },
): MessageDescription => {
  const described = describeText(bytes);
  return {
    ...described,
    bytes,
    notices: [...describeSignIn(bytes, origin), ...described.notices],
    // Every transaction this account signs names its key; a message has no
    // need to. The signature would be good for either.
    refusal: bytes.includes(publicKey)
      ? 'This contains the raw key of your account, so it may be a transaction dressed up as a message. It is refused.'
      : undefined,
  };
};
