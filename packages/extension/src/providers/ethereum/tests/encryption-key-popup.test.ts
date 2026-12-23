import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, createApp, ref } from 'vue';
import * as filters from '@action/utils/filters';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import { getExposedKeys } from '@/libs/exposed-keys';
import KeyPopup from '../ui/eth-get-encryption-key.vue';

const ADDRESS = `0x${'Ab'.repeat(20)}`;
const { state } = vi.hoisted(() => ({
  state: { answer: {} as any, resolve: (async () => {}) as (a: any) => any },
}));
vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref({
      params: [
        {
          name: 'Main',
          address: `0x${'Ab'.repeat(20)}`,
          signerType: 'secp256k1',
        },
        'ETH',
      ],
    }),
    Resolve: ref((answer: any) => state.resolve(answer)),
    sendToBackground: async () => state.answer,
    options: {
      origin: 'https://dapp.example',
      site: 'dapp.example',
      title: '',
      faviconURL: '',
      url: '',
    },
  }),
}));

let app: App;
/** the answer for the site, and what was on record when it got it */
const press = async (name: string) => {
  const page = document.createElement('div');
  app = createApp(KeyPopup);
  app.config.globalProperties.$filters = filters as any;
  app.mount(page);
  const button = await vi.waitFor(() => {
    expect(page.textContent).toContain('dapp.example');
    return Array.from(page.querySelectorAll<HTMLElement>('a.button')).find(
      el => el.textContent!.trim() === name,
    )!;
  });
  expect(await getExposedKeys()).toEqual({});
  const given = new Promise<any>(resolve => {
    state.resolve = async answer => {
      resolve({ answer, recorded: await getExposedKeys() });
    };
  });
  button.click();
  return given;
};
beforeEach(clearStored);
afterEach(() => app.unmount());

it('the encryption key is on record before the site gets it', async () => {
  state.answer = { result: 'the key' };
  const { answer, recorded } = await press('Provide');
  expect(answer).toEqual({ result: '"the key"' });
  expect(recorded).toEqual({
    [ADDRESS.toLowerCase()]: {
      via: 'encryption-key',
      domain: 'dapp.example',
      at: expect.any(Number),
    },
  });
});

it('nothing is on record when the site doesn’t get it', async () => {
  expect((await press('Decline')).recorded).toEqual({});
  app.unmount();
  state.answer = { error: { code: 1, message: 'locked' } };
  const failed = await press('Provide');
  expect(failed.answer).toEqual(state.answer);
  expect(failed.recorded).toEqual({});
});
