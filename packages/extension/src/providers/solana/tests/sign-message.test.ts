import { describe, it, expect, vi, beforeEach } from 'vitest';
import bs58 from 'bs58';
import { EnkryptAccount, SignerType } from '@enkryptcom/types';
import { hexToBuffer } from '@enkryptcom/utils';
import { getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import { createGate } from '@/libs/dapp-gate';
import siteAccess from '../libs/site-access';
import methods from '../methods';

const SITE = 'dapp.example';
const toAddress = (pubkey: string) => bs58.encode(hexToBuffer(pubkey));
const account = (address: string, signerType: SignerType) =>
  ({ address, signerType, name: signerType }) as EnkryptAccount;

const solana = account('0x' + '11'.repeat(32), SignerType.ed25519sol);
const secondSolana = account('0x' + '22'.repeat(32), SignerType.ed25519sol);
const ethereum = account('0x' + '33'.repeat(20), SignerType.secp256k1);
const bitcoin = account('0x02' + '44'.repeat(32), SignerType.secp256k1btc);

const { popup, approved } = vi.hoisted(() => ({
  popup: vi.fn(),
  approved: {} as Record<string, string[]>,
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromise: class {
    getResponse = popup;
  },
}));
vi.mock('../libs/accounts-state', () => ({
  default: class {
    getApprovedAddresses = async (domain: string) => approved[domain] ?? [];
    addApprovedAddress = async (address: string, domain: string) => {
      approved[domain] = [address, ...(approved[domain] ?? [])];
    };
  },
}));

const provider = {
  KeyRing: {
    getAccounts: async (types?: SignerType[]) =>
      [ethereum, bitcoin, solana, secondSolana].filter(
        acc => !types || types.includes(acc.signerType),
      ),
  },
  network: {
    name: 'Solana',
    displayAddress: toAddress,
    signer: [SignerType.ed25519sol],
  },
  UIRoutes: { solSign: { path: 'sol-sign-message' } },
  getUIPath: (path: string) => path,
};

/** What the site gets back; rejects with the error it would see. */
const ask = (method: string, param?: unknown, origin = SITE) =>
  new Promise<any>((resolve, reject) => {
    createGate(provider as any, methods, siteAccess)(
      { method, params: [param], options: { origin } } as any,
      (error, result) => (error ? reject(error) : resolve(result)),
      () => reject(new Error('not handled')),
    );
  });
const signMessage = (address: string, message = '0x68656c6c6f') =>
  ask('sol_signMessage', JSON.stringify({ address, message }));
const signIn = (input: Record<string, unknown>) =>
  ask('sol_signInMessage', JSON.stringify(input));

const unauthorized = getError(ErrorCodes.unauthorized);

beforeEach(() => {
  Object.keys(approved).forEach(domain => delete approved[domain]);
  popup.mockReset().mockImplementation(async (_path, request) => {
    const { address } = JSON.parse(JSON.parse(request).params[1]);
    const signer = [solana, secondSolana].find(
      acc => toAddress(acc.address) === address,
    );
    return {
      result: JSON.stringify({ pubkey: (signer ?? solana).address }),
    };
  });
});

describe('sol_signMessage', () => {
  it('asks for the account the site is connected to', async () => {
    approved[SITE] = [solana.address];
    const response = await signMessage(toAddress(solana.address));
    expect(response.pubkey).toBe(solana.address);
    expect(popup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another Solana account', secondSolana],
    ['an Ethereum account', ethereum],
    ['a Bitcoin account', bitcoin],
    ['an unknown account', account('0x' + '55'.repeat(32), solana.signerType)],
  ])('refuses %s without a popup', async (_name, acc) => {
    approved[SITE] = [solana.address];
    await expect(signMessage(toAddress(acc.address))).rejects.toEqual(
      unauthorized,
    );
    expect(popup).not.toHaveBeenCalled();
  });

  it('refuses a key of another type even if it is on the approved list', async () => {
    approved[SITE] = [ethereum.address, bitcoin.address];
    for (const acc of [ethereum, bitcoin])
      await expect(signMessage(toAddress(acc.address))).rejects.toEqual(
        unauthorized,
      );
    expect(popup).not.toHaveBeenCalled();
  });

  it('refuses a site that is not connected', async () => {
    approved['other.example'] = [solana.address];
    await expect(signMessage(toAddress(solana.address))).rejects.toEqual(
      unauthorized,
    );
    expect(popup).not.toHaveBeenCalled();
  });

  it.each([
    ['no parameter', undefined],
    ['null', null],
    ['broken JSON', '{'],
    ['a JSON null', 'null'],
    ['a JSON string', '"text"'],
    ['no address', JSON.stringify({ message: '0x00' })],
    ['a non-text address', JSON.stringify({ address: 1, message: '0x00' })],
    ['no message', JSON.stringify({ address: toAddress(solana.address) })],
    [
      'a message that is not hex',
      JSON.stringify({ address: toAddress(solana.address), message: 'hello' }),
    ],
  ])('answers with an error for %s', async (_name, param) => {
    approved[SITE] = [solana.address];
    await expect(ask('sol_signMessage', param)).rejects.toMatchObject({
      message: expect.stringContaining('invalid params'),
    });
    expect(popup).not.toHaveBeenCalled();
  });

  it('answers when the popup fails or is declined', async () => {
    approved[SITE] = [solana.address];
    popup.mockRejectedValueOnce(new Error('no window'));
    await expect(signMessage(toAddress(solana.address))).rejects.toMatchObject({
      message: expect.stringContaining('no window'),
    });
    popup.mockResolvedValueOnce({ error: getError(ErrorCodes.userRejected) });
    await expect(signMessage(toAddress(solana.address))).rejects.toEqual(
      getError(ErrorCodes.userRejected),
    );
    popup.mockResolvedValueOnce({});
    await expect(signMessage(toAddress(solana.address))).rejects.toBeTruthy();
  });
});

describe('sol_signInMessage', () => {
  it('works before the site is connected, and connects it', async () => {
    await expect(signIn({ domain: SITE })).resolves.toEqual({
      pubkey: solana.address,
    });
    expect(approved[SITE]).toEqual([solana.address]);
    // wallet-standard sites sign messages with the account sign-in returned
    await expect(signMessage(toAddress(solana.address))).resolves.toEqual({
      pubkey: solana.address,
    });
  });

  it('takes a Solana account the site names', async () => {
    const address = toAddress(secondSolana.address);
    await signIn({ domain: SITE, address });
    expect(approved[SITE]).toEqual([secondSolana.address]);
  });

  it('does not connect the site when declined', async () => {
    popup.mockResolvedValueOnce({ error: getError(ErrorCodes.userRejected) });
    await expect(signIn({ domain: SITE })).rejects.toEqual(
      getError(ErrorCodes.userRejected),
    );
    expect(approved[SITE]).toBeUndefined();
  });

  it.each([
    ['an Ethereum account', toAddress(ethereum.address)],
    ['a Bitcoin account', toAddress(bitcoin.address)],
    ['an unknown account', toAddress('0x' + '55'.repeat(32))],
    ['a malformed address', 'not an address'],
  ])('refuses %s without a popup', async (_name, address) => {
    await expect(signIn({ domain: SITE, address })).rejects.toEqual(
      unauthorized,
    );
    expect(popup).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    '{',
    'null',
    JSON.stringify({ domain: SITE, address: {} }),
    // the message has to name what is signed in to
    '{}',
    JSON.stringify({ domain: '' }),
  ])('answers with an error for %s', async param => {
    await expect(ask('sol_signInMessage', param)).rejects.toMatchObject({
      message: expect.stringContaining('invalid params'),
    });
    expect(popup).not.toHaveBeenCalled();
  });
});
