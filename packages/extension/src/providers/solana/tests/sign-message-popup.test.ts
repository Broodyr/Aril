import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, ref } from 'vue';
import bs58 from 'bs58';
import { EnkryptAccount, SignerType } from '@enkryptcom/types';
import { hexToBuffer, utf8ToHex } from '@enkryptcom/utils';
import { getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import SignPopup from '../ui/sol-sign-message.vue';

const toAddress = (pubkey: string) => bs58.encode(hexToBuffer(pubkey));
const account = (address: string, signerType: SignerType) =>
  ({ address, signerType, name: signerType }) as EnkryptAccount;
const solana = account('0x' + '11'.repeat(32), SignerType.ed25519sol);
const ethereum = account('0x' + '33'.repeat(20), SignerType.secp256k1);

const { state } = vi.hoisted(() => ({
  state: { request: {} as any, resolve: (_res: any) => {}, sign: vi.fn() },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref(state.request),
    Resolve: ref((res: any) => state.resolve(res)),
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock('@/libs/utils/networks', () => {
  const network = {
    name: 'Solana',
    icon: '',
    identicon: () => '',
    displayAddress: (address: string) => toAddress(address),
  };
  return {
    DEFAULT_SOLANA_NETWORK: network,
    getNetworkByName: async () => network,
  };
});
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async (types: SignerType[]) =>
      [ethereum, solana].filter(acc => types.includes(acc.signerType));
    getAccount = async (address: string) =>
      [ethereum, solana].find(acc => acc.address === address);
  },
}));
vi.mock('../ui/libs/signer', () => ({ MessageSigner: state.sign }));

/** Opens the popup; resolves with its answer, or its page once it is shown. */
const open = (method: string, request: unknown) =>
  new Promise<any>(resolve => {
    state.request = {
      params: [method, JSON.stringify(request), 'Solana'],
    };
    state.resolve = answer => resolve({ answer });
    const page = document.createElement('div');
    const app = createApp(SignPopup);
    app.config.globalProperties.$filters = {
      replaceWithEllipsis: (text: string) => text,
    } as any;
    app.mount(page);
    vi.waitFor(() => {
      if (!page.textContent!.includes(SignerType.ed25519sol))
        throw new Error('loading');
    }).then(
      () => resolve({ page }),
      () => resolve({ page }),
    );
  });
const clickSign = (page: HTMLElement, button = 'Sign') =>
  new Promise<any>(resolve => {
    state.resolve = resolve;
    Array.from(page.querySelectorAll('a, button'))
      .find(el => el.textContent!.trim() === button)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

beforeEach(() => {
  state.sign.mockReset().mockResolvedValue({
    result: JSON.stringify({ signature: '0x01' }),
  });
});

describe('Solana sign message popup', () => {
  it('shows the message and signs it with the Solana account', async () => {
    const { page } = await open('sol_signMessage', {
      address: toAddress(solana.address),
      message: utf8ToHex('hello there'),
    });
    expect(page.textContent).toContain('hello there');
    const { result } = await clickSign(page);
    expect(JSON.parse(result)).toMatchObject({
      address: toAddress(solana.address),
      pubkey: solana.address,
      signature: '0x01',
    });
    expect(state.sign.mock.calls[0][0]).toMatchObject({
      account: solana,
      payload: utf8ToHex('hello there'),
    });
  });

  it.each([
    ['bank.example wants you to sign in with your Solana account:\nabc', true],
    ['Hi!\nhttps://bank.example wants you to sign in with your account', true],
    ['dapp.example@bank.example wants you to sign in with your key', true],
    ['dapp.example wants you to sign in with your Solana account:\nabc', false],
    ['https://dapp.example wants you to sign in with your key', false],
    ['https://dapp.example:8080 wants you to sign in with your key', true],
    ['nothing to do with signing in', false],
  ])('warns if a plain message signs in elsewhere: %s', async (text, warns) => {
    const { page } = await open('sol_signMessage', {
      address: toAddress(solana.address),
      message: utf8ToHex(text),
    });
    expect(page.textContent.includes('is asking you to sign in to')).toBe(
      warns,
    );
    expect(page.textContent).toContain(text);
  });

  it('signs the very bytes it shows as hex', async () => {
    const { page } = await open('sol_signMessage', {
      address: toAddress(solana.address),
      message: 'ff00ff',
    });
    expect(page.textContent).toContain('0xff00ff');
    expect(page.textContent).toContain("isn't readable text");
    const { result } = await clickSign(page);
    expect(state.sign.mock.calls[0][0].payload).toBe('0xff00ff');
    expect(JSON.parse(result).signedMessage).toBe('0xff00ff');
  });

  it('never signs what could be a transaction', async () => {
    const { page } = await open('sol_signMessage', {
      address: toAddress(solana.address),
      message: `0x010001${solana.address.slice(2)}00`,
    });
    expect(page.textContent).toContain('It is refused');
    clickSign(page);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('refuses an account of another chain', async () => {
    const { answer } = await open('sol_signMessage', {
      address: toAddress(ethereum.address),
      message: utf8ToHex('hello'),
    });
    expect(answer).toEqual({ error: getError(ErrorCodes.unauthorized) });
  });

  it('names its account in a sign-in without an address', async () => {
    const { page } = await open('sol_signInMessage', { domain: 'other.site' });
    expect(page.textContent).toContain(
      `other.site wants you to sign in with your Solana account:\n${toAddress(solana.address)}`,
    );
    expect(page.textContent).toContain('is asking you to sign in to');
  });

  it('answers when a sign-in cannot be shown', async () => {
    const { page } = await open('sol_signInMessage', {
      domain: 'dapp.example',
      resources: 5,
    });
    expect(page.textContent).toContain('Try again');
    clickSign(page);
    expect(state.sign).not.toHaveBeenCalled();
    const answer = await clickSign(page, 'Cancel');
    expect(answer.message).toContain('iterable');
  });

  it('answers when signing is refused', async () => {
    const { page } = await open('sol_signInMessage', {
      domain: 'dapp.example',
    });
    state.sign.mockResolvedValue({ error: { code: 1, message: 'refused' } });
    expect(await clickSign(page)).toEqual({
      error: { code: 1, message: 'refused' },
    });
  });
});
