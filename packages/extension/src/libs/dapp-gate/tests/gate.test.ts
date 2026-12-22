// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  Page,
  answerWith,
  declined,
  isConnectPopup,
  openPage,
  reset,
  settle,
  solAddress,
  state,
  unauthorized,
  wallet,
} from './harness';
import { createGate, DappMethod } from '..';
import ethereumMethods from '@/providers/ethereum/methods';
import bitcoinMethods from '@/providers/bitcoin/methods';
import solanaMethods from '@/providers/solana/methods';
import polkadotMethods from '@/providers/polkadot/methods';
import networks from '@/providers/polkadot/networks';

const SITE = 'https://dapp.example/';
const requestPopups = () => state.popups.filter(p => !isConnectPopup(p));

let page: Page;
beforeEach(async () => {
  await reset();
  page = await openPage(SITE);
}, 60_000);

/** What each method requires. A new method has to be added here too. */
const POLICIES = {
  ethereum: {
    eth_accounts: 'nothing',
    eth_coinbase: 'nothing',
    eth_chainId: 'nothing',
    eth_requestAccounts: 'nothing',
    eth_sendRawTransaction: 'nothing',
    eth_signTransaction: 'nothing',
    personal_ecRecover: 'nothing',
    wallet_requestPermissions: 'nothing',
    wallet_watchAsset: 'nothing',
    wallet_addEthereumChain: 'depends',
    wallet_switchEthereumChain: 'site',
    eth_sendTransaction: 'account',
    eth_sign: 'account',
    personal_sign: 'account',
    eth_signTypedData: 'account',
    eth_signTypedData_v1: 'account',
    eth_signTypedData_v3: 'account',
    eth_signTypedData_v4: 'account',
    eth_decrypt: 'account',
    eth_getEncryptionPublicKey: 'account',
  },
  bitcoin: {
    btc_requestAccounts: 'nothing',
    btc_getNetwork: 'nothing',
    btc_switchNetwork: 'site',
    btc_getBalance: 'account',
    btc_getPublicKey: 'account',
    btc_signMessage: 'account',
    btc_signPsbt: 'account',
  },
  solana: {
    sol_connect: 'nothing',
    sol_signInMessage: 'nothing',
    sol_signMessage: 'account',
    sol_signTransaction: 'account',
    sol_signAndSendTransaction: 'account',
  },
  polkadot: {
    dot_accounts_get: 'nothing',
    dot_metadata_get: 'nothing',
    dot_metadata_set: 'site',
    dot_signer_signPayload: 'account',
    dot_signer_signRaw: 'account',
  },
};
const METHODS: Record<string, DappMethod<any>[]> = {
  ethereum: ethereumMethods,
  bitcoin: bitcoinMethods,
  solana: solanaMethods,
  polkadot: polkadotMethods,
};
// not eager: those imports would come before the harness's mocks
const files = import.meta.glob('../../../providers/*/methods/*.ts');

describe('every dApp method', () => {
  it.each(Object.entries(POLICIES))(
    'of %s declares what it needs',
    (provider, policies) => {
      const declared = METHODS[provider].flatMap(({ names, needs }) =>
        names.map(name => [
          name,
          typeof needs === 'function' ? 'depends' : needs,
        ]),
      );
      expect(Object.fromEntries(declared)).toEqual(policies);
      expect(declared).toHaveLength(Object.keys(policies).length);
    },
  );

  it('in a methods folder is one the gate handles', async () => {
    const paths = Object.keys(files).filter(p => !p.endsWith('/index.ts'));
    expect(paths.length).toBeGreaterThan(25);
    for (const path of paths) {
      const provider = path.split('/').at(-3)!;
      const exported = Object.values((await files[path]()) as object);
      expect(exported.length, path).toBeGreaterThan(0);
      exported.forEach(entry =>
        expect(METHODS[provider].includes(entry), path).toBe(true),
      );
    }
  });

  it.each([
    ['no needs', { names: ['a'], parse: vi.fn(), run: vi.fn() }],
    [
      'unknown needs',
      { names: ['a'], needs: 'anything', parse: vi.fn(), run: vi.fn() },
    ],
    [
      'no way to tell the account',
      { names: ['a'], needs: 'account', parse: vi.fn(), run: vi.fn() },
    ],
    ['only a function', vi.fn()],
  ])('with %s is refused when the provider starts', (_name, entry) => {
    expect(() => createGate({} as any, [entry as any], {} as any)).toThrow(
      "doesn't declare",
    );
  });
});

const TYPED_DATA = {
  types: {
    EIP712Domain: [{ name: 'name', type: 'string' }],
    Mail: [{ name: 'contents', type: 'string' }],
  },
  primaryType: 'Mail',
  domain: { name: 'Mail' },
  message: { contents: 'hi' },
};
const evm = wallet.evm.address;
const evmDapp = wallet.evmDapp.address;
const PSBT = `70736274ff${'00'.repeat(8)}`;

type Ask = (page: Page, address: string) => Promise<unknown>;
const evmAsk =
  (method: string, params: (address: string) => unknown[]): Ask =>
  ({ ethereum }, address) =>
    ethereum.request({ method, params: params(address) });
/** Every method that signs, sends, decrypts or gives a key away. */
const EVM_ASKS: [string, Ask][] = [
  [
    'eth_sendTransaction',
    evmAsk('eth_sendTransaction', from => [{ from, to: evm, value: '0x1' }]),
  ],
  ['eth_sign', evmAsk('eth_sign', a => [a, '0x68656c6c6f'])],
  ['personal_sign', evmAsk('personal_sign', a => ['0x68656c6c6f', a])],
  [
    'eth_signTypedData',
    evmAsk('eth_signTypedData', a => [
      [{ type: 'string', name: 'Message', value: 'hi' }],
      a,
    ]),
  ],
  ...['eth_signTypedData_v3', 'eth_signTypedData_v4'].map(
    (method): [string, Ask] => [
      method,
      evmAsk(method, a => [a, JSON.stringify(TYPED_DATA)]),
    ],
  ),
  ['eth_decrypt', evmAsk('eth_decrypt', a => ['0x7b7d', a])],
  [
    'eth_getEncryptionPublicKey',
    evmAsk('eth_getEncryptionPublicKey', a => [a]),
  ],
];
const SOLANA_ASKS: [string, Ask][] = [
  [
    'sol_signMessage',
    ({ solana }, address) => solana.signMessage({ address, message: '0x6869' }),
  ],
  [
    'sol_signTransaction',
    ({ solana }, address) => solana.signTransaction({ address, hex: '0x01' }),
  ],
  [
    'sol_signAndSendTransaction',
    ({ solana }, address) =>
      solana.signAndSendTransaction({ address, hex: '0x01' }),
  ],
];
const connectEvm = () =>
  page.ethereum.request({ method: 'eth_requestAccounts' });

describe('a request that uses an account', () => {
  it.each(EVM_ASKS)('%s opens for the approved account', async (_name, ask) => {
    expect(await connectEvm()).toEqual([evmDapp]);
    // sites often send the checksummed form
    const shown = `0x${evmDapp.slice(2).toUpperCase()}`;
    expect(await settle(ask(page, shown))).toBe('approved');
    const [popup] = requestPopups();
    expect(popup.origin).toBe('https://dapp.example');
    expect(popup.params).toContainEqual(wallet.evmDapp);
  });
  it.each(EVM_ASKS)(
    '%s is refused for another account, and before connecting',
    async (_name, ask) => {
      expect(await settle(ask(page, evmDapp))).toMatchObject(unauthorized);
      await connectEvm();
      expect(await settle(ask(page, evm))).toMatchObject(unauthorized);
      const unknown = `0x${'99'.repeat(20)}`;
      expect(await settle(ask(page, unknown))).toMatchObject(unauthorized);
      const other = await openPage('https://other.example/');
      expect(await settle(ask(other, evmDapp))).toMatchObject(unauthorized);
      expect(requestPopups()).toEqual([]);
    },
  );

  it.each(SOLANA_ASKS)('%s opens for the approved account', async (_n, ask) => {
    await page.solana.connect();
    expect(await settle(ask(page, solAddress(wallet.sol)))).toBe('approved');
    expect(requestPopups()).toHaveLength(1);
  });
  it.each(SOLANA_ASKS)(
    '%s is refused for another account, and before connecting',
    async (_name, ask) => {
      const address = solAddress(wallet.sol);
      expect(await settle(ask(page, address))).toMatchObject(unauthorized);
      await page.solana.connect();
      for (const other of [
        solAddress(wallet.sol2),
        solAddress(wallet.evmDapp),
        'nonsense',
      ])
        expect(await settle(ask(page, other))).toMatchObject(unauthorized);
      expect(requestPopups()).toEqual([]);
    },
  );

  it('is refused once the account is gone from the wallet', async () => {
    await connectEvm();
    state.accounts = state.accounts.filter(a => a !== wallet.evmDapp);
    expect(await settle(EVM_ASKS[2][1](page, evmDapp))).toMatchObject(
      unauthorized,
    );
  });

  describe('on Polkadot', () => {
    const GENERIC = wallet.dot.address;
    // the same account in Polkadot's own address format
    const POLKADOT = '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5';
    const asks = async (signer: Page, address: string) => {
      const { signer: api } = await signer.polkadot.enable('dApp');
      return [
        await settle(
          api.signPayload({
            address,
            genesisHash: networks.assetHubDOT.genesisHash,
          } as any),
        ),
        await settle(
          api.signRaw({ address, type: 'bytes', data: '0x6869' } as any),
        ),
      ];
    };
    const connect = async () =>
      (await page.polkadot.enable('dApp')).accounts.get();

    it('needs a connected site and one of the wallet’s accounts', async () => {
      for (const refusal of await asks(page, GENERIC))
        expect(refusal).toMatchObject(unauthorized);
      const accounts = await connect();
      expect(accounts.map(a => a.address)).toEqual([
        wallet.dot.address,
        wallet.dot2.address,
      ]);
      for (const address of [GENERIC, POLKADOT, wallet.dot2.address])
        for (const answer of await asks(page, address))
          expect(answer).toMatchObject({ signature: 'approved' });
      expect(requestPopups().map(p => p.params[1].address)).toEqual([
        GENERIC,
        GENERIC,
        GENERIC,
        GENERIC,
        wallet.dot2.address,
        wallet.dot2.address,
      ]);
      state.popups.length = 0;
      const stranger = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
      for (const refusal of await asks(page, stranger))
        expect(refusal).toMatchObject(unauthorized);
      for (const refusal of await asks(page, 'nonsense'))
        expect(refusal).toMatchObject({ code: -32602 });
      expect(state.popups).toEqual([]);
    });

    it('takes note of metadata for a connected site, and never uses it', async () => {
      const { metadata } = await page.polkadot.enable('dApp');
      const { genesisHash } = networks.assetHubDOT;
      const definition = { genesisHash, specVersion: 1, metaCalls: 'x' } as any;
      expect(await settle(metadata.provide(definition))).toMatchObject(
        unauthorized,
      );
      expect(await metadata.get()).toEqual([]);
      await connect();
      state.popups.length = 0;
      expect(await metadata.provide(definition)).toBe(true);
      expect(await metadata.get()).toEqual([{ genesisHash, specVersion: 1 }]);
      expect(
        await settle(metadata.provide({ ...definition, genesisHash: '0x01' })),
      ).toMatchObject({ code: -32602 });
      expect(state.popups).toEqual([]);
    });

    it('signs only for the wallet’s own chains', async () => {
      await connect();
      const { signer } = await page.polkadot.enable('dApp');
      const { genesisHash } = networks.assetHubDOT;
      const upper = `0x${genesisHash.slice(2).toUpperCase()}`;
      const ask = (hash: string) =>
        settle(
          signer.signPayload({ address: GENERIC, genesisHash: hash } as any),
        );
      await ask(upper);
      expect(requestPopups()[0].params[0]).toEqual({
        address: GENERIC,
        genesisHash,
      });
      expect(await ask(`0x${'00'.repeat(32)}`)).toMatchObject({
        code: -32602,
        message: expect.stringContaining('no such chain'),
      });
      expect(requestPopups()).toHaveLength(1);
    });

    it('signs plain text as the text it shows', async () => {
      await connect();
      const { signer } = await page.polkadot.enable('dApp');
      await signer.signRaw({
        address: GENERIC,
        type: 'bytes',
        data: 'hello',
      } as any);
      expect(requestPopups()[0].params[0]).toBe('0x68656c6c6f');
    });
  });
});

describe('a request', () => {
  it('for the node needs no connection', async () => {
    expect(await page.ethereum.request({ method: 'eth_chainId' })).toBe('0x1');
    expect(
      await page.ethereum.request({ method: 'eth_call', params: [{}] }),
    ).toBe('0x01');
    expect(await page.ethereum.request({ method: 'eth_accounts' })).toEqual([]);
  });

  it.each([
    'constructor',
    '__proto__',
    'toString',
    'kadena',
    'nonsense',
    undefined,
  ])('to a provider named %s gets an error', async name => {
    expect(
      await settle(page.send(name as string, 'eth_accounts')),
    ).toMatchObject({ code: 4200 });
  });

  it.each([undefined, null, 5, {}])('for method %s gets an error', async m => {
    expect(await settle(page.send('ethereum', m))).toMatchObject({
      code: 4200,
    });
  });

  it('that a provider without a node doesn’t know gets an error', async () => {
    for (const provider of ['bitcoin', 'polkadot'])
      expect(await settle(page.send(provider, 'constructor'))).toMatchObject({
        code: 4200,
      });
  });

  it('that isn’t JSON, or whose tab is gone, gets an error', async () => {
    const ask = (message: string, tabId: number) =>
      state.background.externalHandler(
        { provider: 'ethereum', message },
        {
          tabId,
          url: SITE,
          origin: 'https://dapp.example',
          signal: new AbortController().signal,
          notify: () => {},
        },
      );
    for (const answer of [
      await ask('{', page.tabId),
      await ask('null', page.tabId),
      await ask('{"method":"eth_accounts"}', 1234),
    ])
      expect(JSON.parse(answer.error).message).toBeTruthy();
  });

  const BAD_PARAMS: [string, string, unknown][] = [
    ['ethereum', 'eth_sendTransaction', undefined],
    ['ethereum', 'eth_sendTransaction', [null]],
    ['ethereum', 'eth_sendTransaction', [{ to: evm }]],
    ['ethereum', 'eth_sendTransaction', [{ from: 5 }]],
    ['ethereum', 'personal_sign', ['0x00']],
    ['ethereum', 'personal_sign', ['0x00', null]],
    ['ethereum', 'personal_sign', [{}, evmDapp]],
    ['ethereum', 'personal_sign', 'text'],
    ['ethereum', 'eth_sign', [evmDapp, '0x123']],
    ['ethereum', 'eth_signTypedData_v4', [evmDapp, '{bad']],
    ['ethereum', 'eth_signTypedData_v4', [evmDapp, 'null']],
    ['ethereum', 'eth_signTypedData_v4', [evmDapp]],
    ['ethereum', 'eth_signTypedData', ['text', evmDapp]],
    ['ethereum', 'eth_decrypt', [evmDapp]],
    ['ethereum', 'eth_getEncryptionPublicKey', [{}]],
    ['ethereum', 'wallet_addEthereumChain', [{}]],
    ['ethereum', 'wallet_switchEthereumChain', []],
    ['ethereum', 'wallet_requestPermissions', []],
    ['ethereum', 'wallet_watchAsset', undefined],
    ['ethereum', 'wallet_watchAsset', { type: 'ERC20', options: {} }],
    ['ethereum', 'personal_ecRecover', []],
    ['bitcoin', 'btc_signPsbt', []],
    ['bitcoin', 'btc_signPsbt', ['00']],
    ['bitcoin', 'btc_signPsbt', [PSBT, 'text']],
    ['bitcoin', 'btc_signMessage', []],
    ['bitcoin', 'btc_switchNetwork', ['toString']],
    ['solana', 'sol_signTransaction', undefined],
    ['solana', 'sol_signTransaction', ['{']],
    ['solana', 'sol_signTransaction', ['null']],
    ['solana', 'sol_signTransaction', ['{"address":"a","hex":"xyz"}']],
    ['solana', 'sol_signMessage', ['{"address":"a"}']],
    ['solana', 'sol_signInMessage', [null]],
    ['polkadot', 'dot_signer_signPayload', [null]],
    ['polkadot', 'dot_signer_signRaw', [{ type: 'bytes' }]],
    ['polkadot', 'dot_metadata_set', [{}]],
  ];
  it.each(BAD_PARAMS)(
    'with parameters nobody can use gets an error: %s %s %j',
    async (provider, method, params) => {
      expect(await settle(page.send(provider, method, params))).toMatchObject({
        code: -32602,
        message: expect.stringContaining('invalid params'),
      });
      expect(state.popups).toEqual([]);
    },
  );

  it.each([
    ['fails to open', () => Promise.reject(new Error('no window')), -32603],
    [
      'throws',
      () => {
        throw undefined;
      },
      -32603,
    ],
    ['has no answer', async () => undefined, -32603],
    ['has an empty answer', async () => ({}), -32603],
    ['is declined', async () => declined, 4001],
    [
      'reports a refusing node',
      async () => ({ error: { code: 3, message: 'reverted', data: '0x08' } }),
      3,
    ],
  ])('whose popup %s gets an error', async (_name, answer, code) => {
    await connectEvm();
    state.answer = answer as any;
    const error = await settle(EVM_ASKS[0][1](page, evmDapp));
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe(code);
    if (code === 3) expect(error.data).toBe('0x08');
  });

  it('for typed data takes JSON and the object itself', async () => {
    await connectEvm();
    for (const data of [JSON.stringify(TYPED_DATA), TYPED_DATA])
      await page.ethereum.request({
        method: 'eth_signTypedData_v4',
        params: [evmDapp, data],
      });
    expect(requestPopups().map(p => p.params[0])).toEqual([
      TYPED_DATA,
      TYPED_DATA,
    ]);
  });

  it('for another chain’s transaction or typed data is refused', async () => {
    await connectEvm();
    const tx = { from: evmDapp, to: evm, value: '0x1' };
    for (const [method, params] of [
      ['eth_sendTransaction', [{ ...tx, chainId: '0x89' }]],
      ['eth_sendTransaction', [{ ...tx, chainId: 'mainnet' }]],
      [
        'eth_signTypedData_v4',
        [evmDapp, { ...TYPED_DATA, domain: { chainId: 137 } }],
      ],
    ] as const)
      expect(
        await settle(page.ethereum.request({ method, params: params as any })),
      ).toMatchObject({ code: -32602 });
    expect(requestPopups()).toEqual([]);
    await page.ethereum.request({
      method: 'eth_sendTransaction',
      params: [{ ...tx, chainId: 1 }],
    });
    expect(requestPopups()[0].params[0].chainId).toBe('0x1');
  });

  it('to sign a message shows and signs exactly what was sent', async () => {
    await connectEvm();
    const messages: [string, string][] = [
      ['0x68656c6c6f', '0x68656c6c6f'],
      ['hello', '0x68656c6c6f'],
      // web3's own conversion drops these
      ['\0hidden\0', '0x0068696464656e00'],
      ['0xzz', '0x30787a7a'],
    ];
    for (const [message] of messages) {
      await page.ethereum.request({
        method: 'eth_sign',
        params: [evmDapp, message],
      });
      await page.ethereum.request({
        method: 'personal_sign',
        params: [message, evmDapp],
      });
    }
    expect(requestPopups().map(p => p.params[0])).toEqual(
      messages.flatMap(([, hex]) => [hex, hex]),
    );
    for (const [method, params] of [
      ['eth_sign', [evmDapp, '0x123']],
      ['personal_sign', ['0x123', evmDapp]],
    ])
      expect(
        await settle(page.ethereum.request({ method, params } as any)),
      ).toMatchObject({ code: -32602 });
  });

  it('to personal_sign with swapped parameters still works', async () => {
    await connectEvm();
    await page.ethereum.request({
      method: 'personal_sign',
      params: [evmDapp, 'hello'],
    });
    expect(requestPopups()[0].params).toEqual([
      '0x68656c6c6f',
      wallet.evmDapp,
      'ETH',
    ]);
  });
});

describe('errors a page sees', () => {
  it('are the wallet’s own, and 4001 only for a refusal', async () => {
    state.answer = async () => declined;
    expect(await settle(connectEvm())).toMatchObject({
      code: 4001,
      message: 'User Rejected Request: The user rejected the request.',
    });
    expect(
      await settle(page.ethereum.request({ method: 'eth_signTransaction' })),
    ).toMatchObject({ code: 4200 });
  });

  it('carry a node’s code and data', async () => {
    const error = {
      code: 3,
      message: 'execution reverted',
      data: '0x08c379a0',
    };
    for (const status of [200, 400]) {
      state.node = () => ({ status, error });
      const seen = await settle(
        page.ethereum.request({ method: 'eth_call', params: [{}] }),
      );
      expect(seen).toBeInstanceOf(Error);
      expect(seen).toMatchObject(error);
    }
  });

  it('reach the old send and sendAsync callbacks once', async () => {
    const { ethereum } = page;
    const request = { id: '7', jsonrpc: '2.0' as const, params: [] };
    const viaCallback = (method: string) =>
      new Promise<unknown[]>(resolve => {
        const callback = vi.fn((...args: unknown[]) => resolve(args));
        ethereum.sendAsync({ ...request, method }, callback as any);
      });
    expect(await viaCallback('eth_accounts')).toEqual([
      null,
      { id: '7', jsonrpc: '2.0', result: [] },
    ]);
    const [error] = await viaCallback('eth_signTransaction');
    expect(error).toMatchObject({ code: 4200 });
    const callback = vi.fn();
    ethereum.send({ ...request, method: 'eth_accounts' }, callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(await ethereum.send('eth_accounts')).toEqual([]);
  });

  it('are proper errors for Bitcoin calls the wallet doesn’t have', async () => {
    expect(await settle(page.bitcoin.pushTx())).toMatchObject({ code: 4200 });
  });
});
