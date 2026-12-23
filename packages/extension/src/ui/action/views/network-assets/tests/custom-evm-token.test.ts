import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, createApp } from 'vue';
import * as filters from '@action/utils/filters';
import CustomToken from '../components/custom-evm-token.vue';

const { added } = vi.hoisted(() => ({ added: [] as any[] }));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/tokens-state', () => ({
  TokensState: class {
    addErc20Token = async (_network: string, token: any) => {
      added.push(token);
      return true;
    };
  },
}));
vi.mock('@/libs/market-data', () => ({
  default: class {
    getMarketInfoByContracts = async () => ({});
  },
}));

const FIRST = `0x${'11'.repeat(20)}`;
const SECOND = `0x${'22'.repeat(20)}`;

let app: App;
let answers: Record<string, (info: object) => void>;
let page: HTMLElement;
beforeEach(() => {
  added.length = 0;
  answers = {};
  page = document.createElement('div');
  const network = {
    name: 'ETH',
    icon: '',
    customTokens: true,
    isAddress: (text: string) => /^0x[0-9a-f]{40}$/i.test(text),
    api: async () => ({
      getTokenInfo: (contract: string) =>
        new Promise(resolve => (answers[contract] = resolve)),
    }),
  };
  app = createApp(CustomToken, { network, address: '' } as any);
  app.config.globalProperties.$filters = filters as any;
  app.mount(page);
});
afterEach(() => app.unmount());

const wait = () => new Promise(resolve => setTimeout(resolve, 10));
const enter = async (contract: string) => {
  const field = page.querySelector('input')!;
  field.value = contract;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await wait();
};
const add = async () => {
  page.querySelector<HTMLElement>('.add-custom-token__buttons a')!.click();
  await wait();
};

it('a slow token does not lend its name to an address entered after it', async () => {
  await enter(FIRST);
  await enter(SECOND);
  answers[FIRST]({ name: 'First', symbol: 'ONE', decimals: 6 });
  await wait();
  expect(page.textContent).not.toContain('First');
  await add();
  expect(added).toEqual([]);
  answers[SECOND]({ name: 'Second', symbol: 'TWO', decimals: 18 });
  await wait();
  expect(page.textContent).toContain('Second');
  await add();
  expect(added).toMatchObject([
    { address: SECOND, name: 'Second', symbol: 'TWO', decimals: 18 },
  ]);
});

it('nor does it replace one that was faster', async () => {
  await enter(FIRST);
  await enter(SECOND);
  answers[SECOND]({ name: 'Second', symbol: 'TWO', decimals: 18 });
  await wait();
  answers[FIRST]({ name: 'First', symbol: 'ONE', decimals: 6 });
  await wait();
  expect(page.textContent).toContain('Second');
  await add();
  expect(added).toMatchObject([{ address: SECOND, decimals: 18 }]);
});
