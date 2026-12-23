import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Component, createApp, ref } from 'vue';
import { createPinia, Pinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import bs58 from 'bs58';
import { Keyring } from '@polkadot/keyring';
import { NetworkNames, SignerType, WalletType } from '@enkryptcom/types';
import BackgroundHandler from '@/libs/background';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import SettingsState from '@/libs/settings-state';
import { InternalMethods } from '@/types/messenger';
import { ProviderName } from '@/types/provider';
import DeleteAccount from '@action/views/accounts/components/delete-account-form.vue';
import RenameAccount from '@action/views/accounts/components/rename-account-form.vue';
import ImportAccount from '@action/views/import-account/index.vue';
import ImportPassword from '@action/views/import-account/views/import-account-password.vue';
import Forgot from '@action/views/lock-screen/components/lock-screen-forgot.vue';
import LockScreen from '@action/views/lock-screen/index.vue';
import ModalSign from '@action/views/modal-sign/index.vue';
import ResetWallet from '@action/views/reset-wallet/index.vue';
import Onboard from '@/ui/onboard/App.vue';
import onboardRoutes from '@/ui/onboard/routes';
import { useOnboardStore } from '@/ui/onboard/create-wallet/store';
import { useRestoreStore } from '@/ui/onboard/restore-wallet/store';
import UnlockPopup from '@/ui/provider-pages/enkrypt/unlock-keyring.vue';

// The wallet's own pages against the real background and keyring. Only the
// browser and the message channel between them are stand-ins.

const { state } = vi.hoisted(() => {
  // jsdom brings its own binary types, which the crypto libraries refuse
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
  globalThis.ArrayBuffer = Buffer.alloc(1).buffer.constructor as any;
  (globalThis as any).__PREFILL_PASSWORD__ = '';
  (globalThis as any).__IS_DEV__ = false;
  return {
    state: {
      background: null as any,
      restarts: 0,
      /** everything pages sent to the background */
      sent: [] as string[],
      popupAnswer: undefined as any,
      logged: [] as string[],
    },
  };
});
const send = vi.hoisted(() => async (message: any) => {
  state.sent.push(message.message);
  return state.background.internalHandler(message);
});

vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: { create: async () => {}, get: async () => ({}) },
    runtime: {
      reload: () => state.restarts++,
      getURL: (path: string) => path,
      getManifest: () => ({ manifest_version: 3 }),
    },
  },
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/messenger/internal-messenger', () => ({
  default: (request: any) => send({ message: JSON.stringify(request) }),
}));
vi.mock('@/libs/window-promise', () => ({
  WindowPromise: class {},
  WindowPromiseHandler: async () => ({
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
    sendToBackground: async (request: any) => {
      const { result, error } = await send({
        message: JSON.stringify(request),
      });
      return error ? { error } : { result: JSON.parse(result) };
    },
    Resolve: ref((answer: any) => (state.popupAnswer = answer)),
  }),
}));
vi.mock('@/libs/utils/screening', () => ({
  isGeoRestricted: async () => false,
  isWalletRestricted: async () => false,
}));
vi.mock('@/providers', () => ({ default: {} }));
vi.mock('@/providers/bitcoin/libs/hd-account', async original => ({
  ...((await original()) as any),
  isHDAccountUsed: async () => false,
}));
// the real encryption, with a password step that takes no time
vi.mock('ethereum-cryptography/scrypt', async original => {
  const { scrypt } = (await original()) as any;
  return {
    scrypt: (password: any, salt: any, _n: number, ...rest: any[]) =>
      scrypt(password, salt, 1024, ...rest),
  };
});

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'test test test test test test test test test test test junk';
const EVM_ADDRESS = '0x9858effd232b4033e47d90003d41ec34ecaeda94';
const OTHER_EVM_ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const PASSWORD = 'a long password';
const WIF = 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn'; // key 1
const network = (provider: ProviderName) => ({
  provider,
  name: NetworkNames.Ethereum,
  name_long: 'Chain',
  decimals: 18,
  signer: [],
  identicon: () => '',
  displayAddress: (address: string) => address,
  api: async () => ({ getBalance: async () => '0' }),
});

let apps: App[] = [];
let root: HTMLElement;
const mount = (
  component: Component,
  props = {},
  pinia: Pinia = createPinia(),
) => {
  const page = document.createElement('div');
  root.append(page);
  const app = createApp(component, props);
  app.config.globalProperties.$filters = {
    replaceWithEllipsis: (value: string) => value,
  } as any;
  app.use(pinia);
  app.mount(page);
  apps.push(app);
  return page;
};
const wait = () => new Promise(resolve => setTimeout(resolve, 20));
const text = (page: Element) => page.textContent!.replace(/\s+/g, ' ');
const showsText = (page: Element, pattern: RegExp) =>
  vi.waitFor(() => expect(text(page)).toMatch(pattern), 3000);
const type = async (page: Element, selector: string, value: string) => {
  const field = await vi.waitFor(() => {
    const found = page.querySelector<HTMLInputElement>(selector);
    expect(found, selector).toBeTruthy();
    return found!;
  });
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await wait();
};
const button = (page: Element, label: string) =>
  Array.from(page.querySelectorAll<HTMLElement>('a, button')).filter(
    el => el.textContent!.trim() === label,
  );
const click = async (page: Element, label: string) => {
  const found = await vi.waitFor(() => {
    const all = button(page, label);
    expect(all.length, `"${label}" in ${text(page)}`).toBeGreaterThan(0);
    return all[all.length - 1];
  });
  found.click();
  await wait();
};

const ask = async (method: InternalMethods, ...params: unknown[]) => {
  const { result, error } = await state.background.internalHandler({
    message: JSON.stringify({ method, params }),
  });
  if (error) throw new Error(error.message);
  return JSON.parse(result);
};
/** what a restart does: a new background over the same storage */
const start = () => {
  state.background = new BackgroundHandler();
};
const accounts = () => new PublicKeyRing().getAccounts();
const namesOf = async () => (await accounts()).map(account => account.name);
const evmAccounts = async () =>
  (await new PublicKeyRing().getAccounts([SignerType.secp256k1])).map(account =>
    account.address.toLowerCase(),
  );

/** The setup page in its own tab, about to finish. */
const setup = async (path: string, phrase: string, password = PASSWORD) => {
  const pinia = createPinia();
  setActivePinia(pinia);
  useOnboardStore().setPassword(password);
  if (path.startsWith('/restore')) {
    useRestoreStore().setMnemonic(phrase);
    useRestoreStore().setPassword(password);
  } else useOnboardStore().setMnemonic(phrase);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: onboardRoutes,
  });
  await router.push(path);
  const page = document.createElement('div');
  root.append(page);
  const app = createApp(Onboard);
  app.use(pinia).use(router);
  app.mount(page);
  apps.push(app);
  await wait();
  return page;
};
const restore = async (phrase: string, password = PASSWORD) => {
  const page = await setup('/restore-wallet/type-password', phrase, password);
  await type(page, 'input[type=password]', password);
  await click(page, 'Next');
  return page;
};
const unlock = async (password = PASSWORD) => {
  let opened = false;
  const page = mount(LockScreen, { 'onUpdate:init': () => (opened = true) });
  await type(page, 'input[type=password]', password);
  await click(page, 'Unlock');
  await vi.waitFor(() => expect(opened).toBe(true), 3000);
};
const wallet = async () => {
  await showsText(await restore(PHRASE), /wallet is ready/);
  await unlock();
};

beforeEach(async () => {
  await clearStored();
  apps = [];
  root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  Object.assign(state, { restarts: 0, sent: [], popupAnswer: undefined });
  state.logged = [];
  // jsdom ends the test's document for real
  vi.spyOn(window, 'close').mockImplementation(() => {});
  for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const)
    vi.spyOn(console, level).mockImplementation((...args) => {
      state.logged.push(args.map(String).join(' '));
    });
  start();
});
afterEach(() => {
  apps.forEach(app => app.unmount());
  root.remove();
  vi.restoreAllMocks();
});

describe.each([
  ['the lock screen', Forgot],
  ['the settings', ResetWallet],
])('Resetting from %s while unlocked', (_name, page) => {
  const reset = async () => {
    const shown = mount(page);
    await type(shown, 'input', 'Reset');
    await click(shown, 'Reset wallet');
    await wait();
  };

  it('makes the background forget the seed', async () => {
    await wallet();
    await reset();
    await expect(
      ask(InternalMethods.getNewAccount, {
        basePath: "m/44'/60'/0'/0",
        signerType: SignerType.secp256k1,
      }),
    ).rejects.toThrow();
  });

  it('leaves nothing, whatever is written until the restart', async () => {
    await wallet();
    await reset();
    // an open page and a scan that go on
    await new SettingsState().setCurrencySettings({ value: 'EUR' });
    if (state.restarts) start();
    await ask(InternalMethods.isLocked);
    expect(await accounts()).toEqual([]);
    expect(await new SettingsState().getCurrencySettings()).toEqual({
      value: 'USD',
    });
  });

  it('then lets a new wallet use only its own phrase', async () => {
    await wallet();
    expect(await evmAccounts()).toEqual([EVM_ADDRESS]);
    await reset();
    if (state.restarts) start();
    await showsText(
      await restore(OTHER, 'another password'),
      /wallet is ready/,
    );
    await ask(InternalMethods.saveNewAccount, {
      name: 'Before unlocking',
      basePath: "m/44'/60'/0'/0",
      signerType: SignerType.secp256k1,
      walletType: WalletType.mnemonic,
    }).catch(() => {});
    await unlock('another password');
    expect(await evmAccounts()).toEqual([OTHER_EVM_ADDRESS]);
  });
});

describe('Restoring with an extra word', () => {
  const start = async () => {
    const page = await setup('/restore-wallet/enter-recovery-phrase', '');
    const back = async () => {
      page.querySelector<HTMLElement>('.onboard__back')!.click();
      await wait();
    };
    const toggle = async () => {
      page.querySelector<HTMLElement>('.switch')!.click();
      await wait();
    };
    const canGoOn = () =>
      !button(page, 'Next')[0].classList.contains('disabled');
    const finish = async () => {
      await type(page, 'input[type=password]', PASSWORD);
      await click(page, 'Next');
      await showsText(page, /Confirm your password/);
      await type(page, 'input[type=password]', PASSWORD);
      await click(page, 'Next');
      await showsText(page, /wallet is ready/);
      await unlock();
      return evmAccounts();
    };
    return { page, back, toggle, canGoOn, finish };
  };
  const WORD_FIELD = '.enter-recovery-phrase__extra-word__input';
  // PHRASE with the extra word "TREZOR", as ethers and Trezor derive it
  const TREZOR_EVM_ADDRESS = '0x9c32f71d4db8fb9e1a58b0a80df79935e7256fa6';

  it('uses it', async () => {
    const { page, toggle, finish } = await start();
    await type(page, 'textarea', PHRASE);
    await toggle();
    await type(page, WORD_FIELD, 'TREZOR');
    await click(page, 'Next');
    expect(await finish()).toEqual([TREZOR_EVM_ADDRESS]);
  });

  it('doesn’t use one from before going back', async () => {
    const { page, back, toggle, finish } = await start();
    await type(page, 'textarea', PHRASE);
    await toggle();
    await type(page, WORD_FIELD, 'TREZOR');
    await click(page, 'Next');
    await back();
    await type(page, 'textarea', PHRASE);
    await click(page, 'Next');
    expect(await finish()).toEqual([EVM_ADDRESS]);
  });

  it('doesn’t use one that was typed and then turned off', async () => {
    const { page, back, toggle, finish } = await start();
    await type(page, 'textarea', PHRASE);
    await toggle();
    await type(page, WORD_FIELD, 'TREZOR');
    await click(page, 'Next');
    await back();
    await type(page, 'textarea', PHRASE);
    await toggle();
    await type(page, WORD_FIELD, 'TREZOR');
    await toggle();
    await click(page, 'Next');
    expect(await finish()).toEqual([EVM_ADDRESS]);
  });

  it('uses the last one typed', async () => {
    const { page, back, toggle, finish } = await start();
    for (const word of ['something else', 'TREZOR']) {
      await type(page, 'textarea', PHRASE);
      await toggle();
      await type(page, WORD_FIELD, word);
      await click(page, 'Next');
      if (word !== 'TREZOR') await back();
    }
    expect(await finish()).toEqual([TREZOR_EVM_ADDRESS]);
  });

  it('forgets the phrase and the word on the way back', async () => {
    const { page, back, toggle } = await start();
    await type(page, 'textarea', PHRASE);
    await toggle();
    await type(page, WORD_FIELD, 'TREZOR');
    await click(page, 'Next');
    await back();
    // the browser's own Forward would otherwise go on with what isn't shown
    expect(useRestoreStore().mnemonic).toBe('');
    expect(useRestoreStore().extraWord).toBe('');
  });

  it('asks for the word while it is on and blank', async () => {
    const { page, toggle, canGoOn } = await start();
    await type(page, 'textarea', PHRASE);
    expect(canGoOn()).toBe(true);
    await toggle();
    expect(canGoOn()).toBe(false);
    await type(page, WORD_FIELD, '  ');
    expect(canGoOn()).toBe(false);
    await click(page, 'Next');
    expect(text(page)).toMatch(/Enter your ?recovery phrase/);
    await type(page, WORD_FIELD, 'word');
    expect(canGoOn()).toBe(true);
    expect(text(page)).not.toMatch(/space/);
    await type(page, WORD_FIELD, 'word ');
    expect(canGoOn()).toBe(true);
    expect(text(page)).toMatch(/ends with a space/);
    await toggle();
    expect(canGoOn()).toBe(true);
  });
});

describe('Two setup pages', () => {
  it('the second says that its phrase is not in use', async () => {
    const second = await setup('/create-wallet/check-phrase', OTHER);
    await showsText(await restore(PHRASE), /wallet is ready/);
    // pick the right word of each three, whichever they are
    for (const group of Array.from(second.querySelectorAll('.check-phrase'))) {
      const words = Array.from(
        group.querySelectorAll<HTMLElement>('.phrase-checkbox'),
      );
      for (const word of words) {
        word.click();
        await wait();
        if (!button(second, 'Next')[0]?.classList.contains('disabled')) break;
      }
    }
    if (button(second, 'Next').length) await click(second, 'Next');
    await showsText(second, /already have a wallet/);
    expect(text(second)).toMatch(/phrase shown in this tab is not in use/);
    await unlock();
    expect(await evmAccounts()).toEqual([EVM_ADDRESS]);
  });

  it('a restore in the second doesn’t replace the wallet', async () => {
    await showsText(await restore(PHRASE), /wallet is ready/);
    const second = await restore(OTHER).catch(() => null);
    if (second) await showsText(second, /already have a wallet/);
    await unlock();
    expect(await evmAccounts()).toEqual([EVM_ADDRESS]);
  });

  it('the same wallet asked for twice is no error', async () => {
    const wanted = { mnemonic: PHRASE, password: PASSWORD, extraWord: '' };
    await ask(InternalMethods.createWallet, wanted);
    await ask(InternalMethods.createWallet, wanted);
    await expect(
      ask(InternalMethods.createWallet, { ...wanted, extraWord: 'word' }),
    ).rejects.toThrow('Mnemonic already exists');
    await expect(
      ask(InternalMethods.createWallet, { ...wanted, mnemonic: OTHER }),
    ).rejects.toThrow('Mnemonic already exists');
  });
});

describe('Importing a private key', () => {
  const open = (provider: ProviderName) => {
    const pinia = createPinia();
    mount(
      ImportAccount,
      {
        modelValue: true,
        network: network(provider),
      },
      pinia,
    );
    return root;
  };
  const enter = async (provider: ProviderName, key: string) => {
    const page = open(provider);
    await click(page, 'Private key');
    await type(page, 'textarea', key);
    return page;
  };
  const finish = async (page: Element, name: string, password = PASSWORD) => {
    await type(
      page,
      '.import-account-importing input:not([type=password])',
      name,
    );
    await type(
      page,
      '.import-account-importing input[type=password]',
      password,
    );
    await click(page, 'Import account');
  };
  const finishAfter = async (page: Element) => {
    await click(page, 'Import account');
    await finish(page, 'Imported');
    await showsText(root, /Account imported/);
  };
  const closeAll = () => {
    apps.forEach(app => app.unmount());
    apps = [];
    root.replaceChildren();
  };
  const SOLANA = bs58.encode(
    Buffer.from(
      '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60' +
        'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      'hex',
    ),
  );

  it.each([
    [ProviderName.bitcoin, WIF],
    [ProviderName.solana, SOLANA],
  ])('on %s says when it is already there', async (provider, key) => {
    await wallet();
    await finishAfter(await enter(provider, key));
    closeAll();
    const again = await enter(provider, key);
    await click(again, 'Import account');
    if (again.querySelector('.import-account-importing'))
      await finish(again, 'Imported again');
    await showsText(again, /already been added/);
    expect(await namesOf()).not.toContain('Imported again');
  });

  it('says that a Solana key is not valid', async () => {
    const page = await enter(
      ProviderName.solana,
      bs58.encode(Buffer.alloc(64, 1)),
    );
    await showsText(page, /not a valid Solana private key/);
    expect(
      button(page, 'Import account')[0].classList.contains('disabled'),
    ).toBe(true);
  });

  it('forgets the key when it is imported or the dialog closes', async () => {
    await wallet();
    const page = await enter(ProviderName.bitcoin, WIF);
    await click(page, 'Import account');
    const held = () => (apps[apps.length - 1] as any)._instance.setupState;
    expect(held().keyPair.privateKey).toBeTruthy();
    held().close();
    await wait();
    expect(held().keyPair.privateKey).toBe('');
    closeAll();

    await finishAfter(await enter(ProviderName.bitcoin, WIF));
    expect(held().keyPair.privateKey).toBe('');
  });

  it('refuses a Polkadot file whose address was changed', async () => {
    const pair = new Keyring({ type: 'sr25519' }).addFromUri('//Alice');
    const file = pair.toJson('password of the file');
    const open = (fileJson: object) => {
      let taken: any;
      const page = mount(ImportPassword, {
        fileJson,
        fileName: 'alice.json',
        keystorePassword: 'password of the file',
        network: network(ProviderName.polkadot),
        'onUpdate:wallet': (wallet: any) => (taken = wallet),
      });
      return { page, taken: () => taken };
    };
    const changed = open({
      ...file,
      address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    });
    await click(changed.page, 'Import account');
    await showsText(changed.page, /its address belongs to another key/);
    expect(changed.taken()).toBeUndefined();
    const good = open(file);
    await click(good.page, 'Import account');
    await vi.waitFor(() =>
      expect(good.taken()?.address).toBe(
        '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      ),
    );
  });

  it('refuses a wrong password, and takes the right one after', async () => {
    await wallet();
    const page = await enter(ProviderName.bitcoin, WIF);
    await click(page, 'Import account');
    await finish(page, 'Imported', 'not the password');
    await showsText(page, /[Ii]nvalid .*password/);
    expect(await namesOf()).not.toContain('Imported');
    await finish(page, 'Imported');
    await showsText(page, /Account imported/);
    expect(await namesOf()).toContain('Imported');
  });
});

describe('A first unlock through a dApp popup', () => {
  it('creates the first accounts, as the lock screen does', async () => {
    await restore(PHRASE);
    const popup = mount(UnlockPopup);
    await type(popup, 'input[type=password]', PASSWORD);
    await click(popup, 'Unlock');
    await vi.waitFor(() => expect(state.popupAnswer?.result).toBeTruthy());
    expect(await namesOf()).toEqual(
      expect.arrayContaining([
        'EVM Account 1',
        'Substrate Account 1',
        'Solana Account 1',
        'Bitcoin Account 1',
        'Litecoin Account 1',
        'Dogecoin Account 1',
      ]),
    );
  });
});

describe('Spaces around the password', () => {
  const SPACED = `  ${PASSWORD} `;

  it('don’t matter when unlocking for a dApp', async () => {
    await restore(PHRASE);
    const popup = mount(UnlockPopup);
    await type(popup, 'input[type=password]', SPACED);
    await click(popup, 'Unlock');
    await vi.waitFor(() => expect(state.popupAnswer?.result).toBeTruthy());
  });

  it('don’t matter when revealing the phrase', async () => {
    await restore(PHRASE);
    let phrase = null as any;
    const page = mount(ModalSign, {
      isUnlock: true,
      'onAction:recoveryPhrase': (value: any) => (phrase = value),
    });
    await type(page, 'input[type=password]', SPACED);
    await click(page, 'Unlock');
    await vi.waitFor(() => expect(phrase?.mnemonic).toBe(PHRASE));
  });

  it('don’t matter when creating, unlocking or importing', async () => {
    await ask(InternalMethods.createWallet, {
      mnemonic: PHRASE,
      password: SPACED,
    });
    await unlock(` ${PASSWORD}`);
    const key = {
      address: '0x01',
      name: 'Imported',
      privateKey: '0x02',
      publicKey: '0x03',
      signerType: SignerType.secp256k1,
    };
    await ask(InternalMethods.importAccount, key, SPACED);
    await ask(InternalMethods.lock);
    await unlock();
    expect(await namesOf()).toContain('Imported');
  });
});

describe('The background', () => {
  it('checks the password before it reveals or imports', async () => {
    await wallet();
    const key = {
      address: '0x01',
      name: 'Imported',
      privateKey: '0x02',
      publicKey: '0x03',
      signerType: SignerType.secp256k1,
    };
    for (const password of ['wrong', '', undefined, null, {}]) {
      await expect(
        ask(InternalMethods.revealPhrase, password),
      ).rejects.toThrow();
      await expect(
        ask(InternalMethods.importAccount, key, password),
      ).rejects.toThrow();
    }
    expect(await namesOf()).not.toContain('Imported');
  });

  it('renames and deletes only while unlocked', async () => {
    await wallet();
    const [{ address }] = await accounts();
    await ask(InternalMethods.lock);
    await expect(
      ask(InternalMethods.renameAccount, address, 'Changed'),
    ).rejects.toThrow('Keyring locked');
    await expect(ask(InternalMethods.deleteAccount, address)).rejects.toThrow(
      'Keyring locked',
    );
    expect(await namesOf()).not.toContain('Changed');
  });

  it('renames and deletes from the account list’s dialogs', async () => {
    await wallet();
    const key = {
      address: '0xAb',
      name: 'Imported',
      privateKey: '0x02',
      publicKey: '0x03',
      signerType: SignerType.secp256k1,
    };
    await ask(InternalMethods.importAccount, key, PASSWORD);
    const account = await new PublicKeyRing().getAccount('0xAb');
    const props = {
      modelValue: true,
      account,
      network: network(ProviderName.ethereum),
    };
    mount(RenameAccount, props);
    await type(root, '.rename-account-form input', 'Savings');
    await click(root, 'Rename account');
    await vi.waitFor(async () => expect(await namesOf()).toContain('Savings'));
    mount(DeleteAccount, props);
    await click(root, 'Delete account');
    await vi.waitFor(async () =>
      expect(await namesOf()).not.toContain('Savings'),
    );
    expect(await namesOf()).toContain('EVM Account 1');
  });

  it('keeps secrets out of logs and errors', async () => {
    await wallet();
    await ask(InternalMethods.revealPhrase, 'wrong secret').catch(e =>
      state.logged.push(String(e)),
    );
    await ask(
      InternalMethods.importAccount,
      {
        address: '0x01',
        name: 'x',
        privateKey: '0xsecretkey',
        publicKey: '0x03',
        signerType: SignerType.secp256k1,
      },
      'wrong secret',
    ).catch(e => state.logged.push(String(e)));
    await ask(InternalMethods.createWallet, {
      mnemonic: OTHER,
      password: 'wrong secret',
    }).catch(e => state.logged.push(String(e)));
    const all = state.logged.join('\n');
    for (const secret of [
      PASSWORD,
      'wrong secret',
      'secretkey',
      'junk',
      'abandon',
    ])
      expect(all).not.toContain(secret);
  });
});
