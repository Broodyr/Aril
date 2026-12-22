// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeSignIn } from '../sign-in';

const warning = (named: string, origin: string) =>
  describeSignIn(
    Buffer.from(`${named} wants you to sign in with your Ethereum account:`),
    origin,
  )[0]?.text;

describe('a sign-in', () => {
  it.each([
    ['dapp.example', 'https://dapp.example'],
    ['DAPP.example', 'https://dapp.example'],
    ['dapp.example:443', 'https://dapp.example'],
    ['https://dapp.example', 'https://dapp.example'],
    ['dapp.example:8443', 'https://dapp.example:8443'],
    // no scheme means the page's own, as for a site under development
    ['localhost:3000', 'http://localhost:3000'],
    ['http://localhost:3000', 'http://localhost:3000'],
  ])('to %s is fine on %s', (named, origin) => {
    expect(warning(named, origin)).toBeUndefined();
  });

  it.each([
    ['bank.example', 'https://dapp.example'],
    ['dapp.example', 'https://dapp.example:8443'],
    ['dapp.example:8443', 'https://dapp.example'],
    ['https://dapp.example', 'http://dapp.example'],
    ['http://dapp.example', 'https://dapp.example'],
    ['ftp://dapp.example', 'https://dapp.example'],
    ['dapp.example@bank.example', 'https://dapp.example'],
    ['dapp.example/', 'https://dapp.example'],
    ['dapp.example', ''],
  ])('to %s warns on %s', (named, origin) => {
    expect(warning(named, origin)).toContain('sign in to');
  });

  it('names a site with an unusual scheme or port in full', () => {
    expect(warning('bank.example', 'http://dapp.example:81')).toMatch(
      /^http:\/\/dapp\.example:81 is asking you to sign in to bank\.example/,
    );
  });
});
