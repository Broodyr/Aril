import { describeText, DescribedText } from '@/libs/signing/text';
import { Notice } from '@/libs/signing/types';

export interface MessageDescription extends DescribedText {
  /** what gets signed */
  bytes: Buffer;
  /** why this can't be signed */
  refusal?: string;
}

const SIGN_IN = /(\S+) wants you to sign in with your\b/gi;

/** A site as it names itself in a sign-in: maybe with a scheme or port. */
const hostOf = (site: string): string | undefined => {
  const authority = site.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  if (/[@/\\?#]/.test(authority)) return undefined;
  try {
    return new URL(`https://${authority}`).hostname;
  } catch {
    return undefined;
  }
};

/**
 * Fork: a message for a Solana account to sign. Whichever way a site sends a
 * sign-in, one that names another site gets a warning.
 */
export const describeMessage = (
  bytes: Buffer,
  { domain, publicKey }: { domain: string; publicKey: Buffer },
): MessageDescription => {
  const described = describeText(bytes);
  const others = [...bytes.toString('utf8').matchAll(SIGN_IN)]
    .map(([, site]) => site)
    .filter(site => hostOf(site) !== domain.toLowerCase());
  const notices: Notice[] = [
    ...(others.length
      ? [
          {
            level: 'danger' as const,
            text: `${domain} is asking you to sign in to ${describeText(Buffer.from(others[0])).text}. If that isn't where you meant to log in, cancel: this site could use the signature to log in as you.`,
          },
        ]
      : []),
    ...described.notices,
  ];
  return {
    ...described,
    bytes,
    notices,
    // Every transaction this account signs names its key; a message has no
    // need to. The signature would be good for either.
    refusal: bytes.includes(publicKey)
      ? 'This contains the raw key of your account, so it may be a transaction dressed up as a message. It is refused.'
      : undefined,
  };
};
