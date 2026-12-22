import { siteName, toOrigin } from '@/libs/utils/site';
import { showHidden } from './text';
import { Notice } from './types';

const SIGN_IN = /(\S+) wants you to sign in with your\b/gi;

/** The origin of a site as it names itself in a sign-in: a host, maybe with a
 * port, and maybe with a scheme. Without one, `scheme` is meant. */
const originOf = (site: string, scheme: string): string | undefined => {
  const [, named, authority] = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(.*)$/i.exec(
    site,
  )!;
  if (/[@/\\?#]/.test(authority)) return undefined;
  return toOrigin(`${named ?? scheme}://${authority}`) || undefined;
};

/**
 * Fork: the warning for a message that reads like a sign-in for another site
 * than the one asking, which `origin` is. A different port or scheme is
 * another site. The wording is the same on every chain (EIP-4361).
 */
export const describeSignIn = (bytes: Buffer, origin: string): Notice[] => {
  const scheme = origin.split('://')[0] || 'https';
  const other = [...bytes.toString('utf8').matchAll(SIGN_IN)]
    .map(([, site]) => site)
    .find(site => originOf(site, scheme) !== origin);
  return other === undefined
    ? []
    : [
        {
          level: 'danger',
          text: `${siteName(origin)} is asking you to sign in to ${showHidden(other)}. If that isn't where you meant to log in, cancel: this site could use the signature to log in as you.`,
        },
      ];
};
