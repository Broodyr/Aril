import { showHidden } from './text';
import { Notice } from './types';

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
 * Fork: the warning for a message that reads like a sign-in for another site
 * than the one asking. The wording is the same on every chain (EIP-4361).
 */
export const describeSignIn = (bytes: Buffer, domain: string): Notice[] => {
  const other = [...bytes.toString('utf8').matchAll(SIGN_IN)]
    .map(([, site]) => site)
    .find(site => hostOf(site) !== domain.toLowerCase());
  return other === undefined
    ? []
    : [
        {
          level: 'danger',
          text: `${domain} is asking you to sign in to ${showHidden(other)}. If that isn't where you meant to log in, cancel: this site could use the signature to log in as you.`,
        },
      ];
};
