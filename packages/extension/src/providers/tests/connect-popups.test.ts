import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, defineComponent, ref } from 'vue';
import { EnkryptAccount, SignerType, WalletType } from '@enkryptcom/types';
import { toAnswer } from '@/libs/window-promise/handler';
import EthPopup from '../ethereum/ui/eth-connect-dapp.vue';
import BtcPopup from '../bitcoin/ui/btc-connect-dapp.vue';
import SolPopup from '../solana/ui/sol-connect-dapp.vue';
import DotPopup from '../polkadot/ui/dot-accounts.vue';
import EthNetworks from '../ethereum/networks';
import BtcNetworks from '../bitcoin/networks';
import SolNetworks from '../solana/networks';
import {
  clearStored,
  stored,
  storedKeys,
} from '@/libs/common/tests/memory-browser-storage';

const { state } = vi.hoisted(() => ({
  state: {
    accounts: [] as any[],
    network: '',
    resolve: (() => {}) as (answer: any) => void,
  },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref({ params: [state.network] }),
    Resolve: ref((answer: any) => state.resolve(answer)),
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/keyring/public-keyring', () => ({
  default: class {
    getAccounts = async (types: SignerType[]) =>
      state.accounts.filter(a => types.includes(a.signerType));
  },
}));
vi.mock('@action/views/modal-accounts/index.vue', () => ({
  default: defineComponent({ render: () => null }),
}));

const { secp256k1, secp256k1btc, ed25519sol, sr25519 } = SignerType;
const POPUPS: [string, any, string, Partial<EnkryptAccount>][] = [
  [
    'Ethereum',
    EthPopup,
    'ETH',
    { address: `0x${'bb'.repeat(20)}`, signerType: secp256k1 },
  ],
  [
    'Bitcoin',
    BtcPopup,
    'BTC',
    {
      address:
        '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
      signerType: secp256k1btc,
      basePath: "m/84'/0'",
      walletType: WalletType.mnemonic,
    },
  ],
  [
    'Solana',
    SolPopup,
    'SOLANA',
    { address: `0x${'11'.repeat(32)}`, signerType: ed25519sol },
  ],
  [
    'Polkadot',
    DotPopup,
    '',
    {
      address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      signerType: sr25519,
    },
  ],
];

const open = (popup: any) => {
  const page = document.createElement('div');
  const app = createApp(popup);
  app.config.globalProperties.$filters = {
    replaceWithEllipsis: (text: string) => text,
  } as any;
  app.mount(page);
  const button = () =>
    Array.from(page.querySelectorAll('a, button')).find(
      el => el.textContent!.trim() === 'Connect',
    )!;
  return {
    connect: () =>
      button().dispatchEvent(new MouseEvent('click', { bubbles: true })),
    isEnabled: () => !button().classList.contains('disabled'),
    app,
  };
};
const approvals = async () => {
  const keys = (await storedKeys()).filter(key =>
    key.includes('AccountsState'),
  );
  return Promise.all(
    keys.map(key => stored(...(key.split('/') as [string, string]))),
  );
};

beforeEach(async () => {
  state.accounts = [];
  await clearStored();
  [EthNetworks.ethereum, BtcNetworks.bitcoin, SolNetworks.solana].forEach(
    network => {
      network.api = async () =>
        ({ getBalance: async () => '0', hasSent: async () => false }) as any;
    },
  );
});

describe.each(POPUPS)('the %s connect popup', (_name, popup, network, acc) => {
  it('connects nothing until there is an account', async () => {
    state.network = network;
    const answers: any[] = [];
    state.resolve = answer => answers.push(toAnswer(answer));
    const { connect, isEnabled, app } = open(popup);
    await new Promise(resolve => setTimeout(resolve, 100));
    connect();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(isEnabled()).toBe(false);
    expect(await approvals()).toEqual([]);
    expect(answers).toEqual([]);

    // the wallet has made it now
    state.accounts = [{ name: 'New', ...acc }];
    await vi.waitFor(() => expect(isEnabled()).toBe(true), 3000);
    connect();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].error).toBeUndefined();
    expect(await approvals()).toHaveLength(1);
    expect(JSON.stringify(await approvals())).toContain('dapp.example');
    app.unmount();
  });
});
