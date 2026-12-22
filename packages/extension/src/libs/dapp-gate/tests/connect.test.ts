// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  agreeable,
  answerWith,
  declined,
  openPage,
  Page,
  picked,
  Popup,
  reset,
  restartBackground,
  settle,
  solAddress,
  state,
  unauthorized,
  wallet,
} from './harness';
import { NetworkNames } from '@enkryptcom/types';
import EvmState from '@/providers/ethereum/libs/accounts-state';
import SolState from '@/providers/solana/libs/accounts-state';
import DotState from '@/providers/polkadot/libs/accounts-state';
import BtcState from '@/providers/bitcoin/libs/accounts-state';
import { waitForAccounts } from '@/libs/utils/accounts';

const { Bitcoin, BitcoinTest, Litecoin, Dogecoin } = NetworkNames;

beforeEach(reset, 60_000);

const CONNECT: [string, (page: Page) => Promise<any>][] = [
  ['ethereum', p => p.ethereum.request({ method: 'eth_requestAccounts' })],
  ['bitcoin', p => p.bitcoin.requestAccounts()],
  ['solana', p => p.solana.connect()],
  [
    'polkadot',
    async p => (await p.polkadot.enable('dApp')).accounts.get() as any,
  ],
];
const connect = Object.fromEntries(CONNECT);
const EXPECTED: Record<string, unknown> = {
  ethereum: [wallet.evmDapp.address],
  bitcoin: ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'],
  solana: [{ address: solAddress(wallet.sol), pubkey: wallet.sol.address }],
  polkadot: [wallet.dot, wallet.dot2].map(({ address, name, signerType }) => ({
    address,
    genesisHash: '',
    name,
    type: signerType,
  })),
};

/** Popups that wait for the test to answer them. */
const holdPopups = () => {
  const answers: ((agree: boolean) => void)[] = [];
  state.answer = (popup: Popup) =>
    new Promise(resolve =>
      answers.push(agree => resolve(agree ? agreeable(popup) : declined)),
    );
  const next = async (index: number) => {
    await vi.waitFor(() => expect(answers.length).toBe(index + 1));
    return answers[index];
  };
  return next;
};

describe.each(CONNECT)('connecting on %s', (provider, ask) => {
  it('asks once, and then answers with the approved account', async () => {
    const page = await openPage('https://dapp.example/');
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
    expect(state.popups).toHaveLength(1);
    expect(state.popups[0].domain).toBe('dapp.example');
  });

  it('unlocks a wallet that has no accounts yet, and no other', async () => {
    const page = await openPage('https://dapp.example/');
    const { accounts } = state;
    state.accounts = [];
    state.answer = async popup => {
      state.accounts = accounts; // made by the first unlock
      return agreeable(popup);
    };
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
    const other = await openPage('https://other.example/');
    expect(await settle(ask(other))).toEqual(EXPECTED[provider]);
    expect(state.popups.map((p: Popup) => p.unlock)).toEqual([true, false]);
  });

  it('gives a refusal as 4001, also to the requests behind it', async () => {
    state.answer = async () => declined;
    const page = await openPage(`https://refused-${provider}.example/`);
    const answers = await Promise.all([1, 2, 3].map(() => settle(ask(page))));
    answers.forEach(answer => expect(answer).toMatchObject({ code: 4001 }));
    expect(state.popups).toHaveLength(1);
  });

  it('keeps working after a page without a host name asked', async () => {
    const local = await openPage('file:///C:/page.html');
    const unknown = await openPage(undefined);
    expect(await settle(ask(local))).toMatchObject(unauthorized);
    expect(await settle(ask(unknown))).toMatchObject(unauthorized);
    expect(state.popups).toEqual([]);
    const page = await openPage('https://dapp.example/');
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
  });

  it('keeps working after a popup failed', async () => {
    state.answer = async () => {
      throw new Error('no window');
    };
    const page = await openPage('https://dapp.example/');
    expect(await settle(ask(page))).toMatchObject({
      code: -32603,
      message: 'no window',
    });
    state.answer = agreeable;
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
  });

  it('gives each waiting site its own popup and answer', async () => {
    const next = holdPopups();
    const first = await openPage('https://first.example/');
    const second = await openPage('https://second.example/');
    const third = await openPage('https://third.example/');
    const answers = [first, second, third].map(page => settle(ask(page)));
    // they asked at once, so any of them may come first
    for (const index of [0, 1, 2]) {
      const answer = await next(index);
      answer(state.popups[index].domain === 'second.example');
    }
    expect(await answers[0]).toMatchObject({ code: 4001 });
    expect(await answers[1]).toEqual(EXPECTED[provider]);
    expect(await answers[2]).toMatchObject({ code: 4001 });
    expect(state.popups.map((p: Popup) => p.domain).sort()).toEqual([
      'first.example',
      'second.example',
      'third.example',
    ]);
  });

  it('answers when the wallet isn’t set up, and opens the setup', async () => {
    state.isInitialized = false;
    const page = await openPage('https://dapp.example/');
    expect(await settle(ask(page))).toMatchObject({
      message: expect.stringContaining('not initialized'),
    });
    expect(state.popups).toEqual([]);
    state.isInitialized = true;
    expect(await settle(ask(page))).toEqual(EXPECTED[provider]);
  });

  it('is refused when the popup approved no usable account', async () => {
    state.answer = async () => answerWith(['']);
    const page = await openPage('https://dapp.example/');
    expect(await settle(ask(page))).toMatchObject(unauthorized);
  });
});

describe('the connect queue', () => {
  it('is one for all providers, and connected sites skip it', async () => {
    const connected = await openPage('https://connected.example/');
    await connect.ethereum(connected);
    state.popups.length = 0;
    const next = holdPopups();
    const page = await openPage('https://dapp.example/');
    const other = await openPage('https://other.example/');
    const evm = settle(connect.ethereum(page));
    const sol = settle(connect.solana(other));
    const agree = await next(0);
    expect(await settle(connect.ethereum(connected))).toEqual(
      EXPECTED.ethereum,
    );
    expect(state.popups).toHaveLength(1);
    agree(true);
    (await next(1))(true);
    expect(await evm).toEqual(EXPECTED.ethereum);
    expect(await sol).toEqual(EXPECTED.solana);
  });

  it('keeps the network each request was made on', async () => {
    const next = holdPopups();
    const first = await openPage('https://one.example/');
    const second = await openPage('https://two.example/');
    const waiting = [first, second].map(p => settle(connect.bitcoin(p)));
    const agree = await next(0);
    // the user picks another network for the second tab meanwhile
    await state.background.internalHandler({
      provider: 'bitcoin',
      tabId: second.tabId,
      message: JSON.stringify({
        method: 'enkrypt_changeNetwork',
        params: [Litecoin],
      }),
    });
    agree(true);
    (await next(1))(true);
    expect(await waiting[1]).toEqual(EXPECTED.bitcoin);
    expect(state.popups.map((p: Popup) => p.params[0])).toEqual([
      Bitcoin,
      Bitcoin,
    ]);
  });
});

describe('an approval', () => {
  it('without an account can’t be recorded', async () => {
    await expect(
      new EvmState().addApprovedAddress('', 'a.x'),
    ).rejects.toThrow();
    await expect(
      new SolState().addApprovedAddress('', 'a.x'),
    ).rejects.toThrow();
    await expect(
      new BtcState().addApprovedAddress('', 'a.x', Bitcoin),
    ).rejects.toThrow();
    await expect(new DotState().addApprovedDomain('')).rejects.toThrow();
    expect(await new SolState().isConnected('a.x')).toBe(false);
  });

  it('of an empty address, stored earlier, counts for nothing', async () => {
    await new SolState().setState({ approvedAccounts: [''] }, 'dapp.example');
    expect(await new SolState().isConnected('dapp.example')).toBe(false);
    const page = await openPage('https://dapp.example/');
    expect(await settle(connect.solana(page))).toEqual(EXPECTED.solana);
    expect(state.popups).toHaveLength(1);
  });

  it('waits until the wallet has an account to offer', async () => {
    const getAccounts = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([wallet.sol]);
    expect(await waitForAccounts(getAccounts, 1)).toEqual([wallet.sol]);
    expect(getAccounts).toHaveBeenCalledTimes(3);
  });
});

describe('a Solana sign-in', () => {
  const signIn = (page: Page) => page.solana.signIn({ domain: 'dapp.example' });

  it('works before connecting, and connects the site', async () => {
    state.answer = async () =>
      answerWith({
        address: solAddress(wallet.sol),
        pubkey: wallet.sol.address,
      });
    const page = await openPage('https://dapp.example/');
    await signIn(page);
    expect(await settle(connect.solana(page))).toEqual(EXPECTED.solana);
    expect(state.popups.map((p: Popup) => p.method)).toEqual([
      'sol_signInMessage',
    ]);
  });

  it('is refused on a page that can’t be connected', async () => {
    const page = await openPage('file:///C:/page.html');
    expect(await settle(signIn(page))).toMatchObject(unauthorized);
    expect(state.popups).toEqual([]);
  });
});

describe('Bitcoin-family networks', () => {
  const LTC = 'ltc1q0xcqpzrky6eff2g52qdye53xkk9jxkvrffvf5w';
  const site = 'dapp.example';
  let page: Page;
  beforeEach(async () => {
    page = await openPage(`https://${site}/`);
  });
  const PSBT = `70736274ff${'00'.repeat(8)}`;
  const useAccount = () =>
    Promise.all([
      settle(page.bitcoin.signPsbt(PSBT)),
      settle(page.bitcoin.signMessage('hi', 'ecdsa')),
      settle(page.bitcoin.getPublicKey()),
      settle(page.bitcoin.getBalance()),
    ]);
  const requests = () =>
    state.popups.filter((p: Popup) => p.path !== 'btc-connect-dapp');

  it('need a connection of their own', async () => {
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
    expect(await settle(page.bitcoin.switchNetwork('litecoin'))).toMatchObject(
      unauthorized,
    );
    expect(await page.bitcoin.getNetwork()).toBe('');

    await connect.bitcoin(page);
    expect(await page.bitcoin.getNetwork()).toBe('livenet');
    expect(await page.bitcoin.switchNetwork('litecoin')).toBe(true);
    expect(await page.bitcoin.getNetwork()).toBe('litecoin');
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
    expect(requests()).toEqual([]);

    const [address] = (await connect.bitcoin(page)) as string[];
    expect(address).toMatch(/^ltc1q/);
    expect(address).not.toBe(LTC);
    expect(await page.bitcoin.getPublicKey()).toBe(
      wallet.ltc.address.replace('0x', ''),
    );
    expect(await page.bitcoin.signPsbt(PSBT)).toBe('approved');
    expect(requests()[0].params.slice(1)).toEqual([
      { autoFinalized: true },
      wallet.ltc,
      Litecoin,
    ]);

    // back where the site was connected before
    await page.bitcoin.switchNetwork('livenet');
    expect(await settle(connect.bitcoin(page))).toEqual(EXPECTED.bitcoin);
    expect(
      state.popups.filter((p: Popup) => p.path === 'btc-connect-dapp'),
    ).toHaveLength(2);
  });

  it('refuse an approved account of another coin', async () => {
    await new BtcState().addApprovedAddress(wallet.btc.address, site, Litecoin);
    expect(await page.bitcoin.getNetwork()).toBe('');
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
  });

  it('share an imported key, but not its approval', async () => {
    picked[Bitcoin] = wallet.btcImported;
    await connect.bitcoin(page);
    await page.bitcoin.switchNetwork('testnet');
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
    picked[BitcoinTest] = wallet.btcImported;
    await connect.bitcoin(page);
    expect(await settle(page.bitcoin.signPsbt(PSBT))).toBe('approved');
  });

  it('keep a seed account’s old approval, on its own coin only', async () => {
    await new BtcState().setState(
      {
        approvedAccounts: [
          wallet.btcImported.address,
          wallet.btc.address,
          wallet.ltc.address,
          'gone',
        ],
      } as any,
      site,
    );
    const approvals = new BtcState();
    const approved = (network: string) =>
      approvals.getApprovedAddresses(site, network);
    expect(await approved(Bitcoin)).toEqual([wallet.btc.address]);
    expect(await approved(Litecoin)).toEqual([wallet.ltc.address]);
    expect(await approved(Dogecoin)).toEqual([]);
    expect(await approved(BitcoinTest)).toEqual([]);
    expect(await settle(connect.bitcoin(page))).toEqual(EXPECTED.bitcoin);
    expect(state.popups).toEqual([]);
    // a new approval leaves the others as they are
    await approvals.addApprovedAddress(
      wallet.btcImported.address,
      site,
      Dogecoin,
    );
    expect(await approvals.getStateByDomain(site)).toEqual({
      networks: {
        [Bitcoin]: [wallet.btc.address],
        [Litecoin]: [wallet.ltc.address],
        [Dogecoin]: [wallet.btcImported.address],
      },
    });
  });

  it('drop an old approval of only an imported key', async () => {
    await new BtcState().setState(
      { approvedAccounts: [wallet.btcImported.address] } as any,
      site,
    );
    expect(await new BtcState().isConnected(site)).toBe(false);
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
  });

  it('pass a site’s signing options on, and finalize by default', async () => {
    await connect.bitcoin(page);
    for (const options of [
      undefined,
      null,
      {},
      { autoFinalized: false },
      { autoFinalized: true },
    ])
      await page.bitcoin.signPsbt(PSBT, options);
    expect(requests().map((p: Popup) => p.params[1].autoFinalized)).toEqual([
      true,
      true,
      true,
      false,
      true,
    ]);
  });

  it('follow the network picked in the wallet', async () => {
    const changed = vi.fn();
    page.bitcoin.on('networkChanged', changed);
    page.bitcoin.handleMessage(
      JSON.stringify({ method: 'enkrypt_chainChanged', params: [Litecoin] }),
    );
    expect(changed).toHaveBeenCalledWith(['litecoin']);
  });

  it('remember a site’s network after a restart', async () => {
    await connect.bitcoin(page);
    await page.bitcoin.switchNetwork('testnet');
    await restartBackground();
    expect(await page.bitcoin.getNetwork()).toBe('testnet');
    for (const refusal of await useAccount())
      expect(refusal).toMatchObject(unauthorized);
  });
});
