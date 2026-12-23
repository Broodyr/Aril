import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Component, createApp, h, nextTick, reactive } from 'vue';
import * as filters from '@action/utils/filters';
import Notification from '@action/components/notification/index.vue';
import LockScreenTimer from '../../lock-screen/components/lock-screen-timer.vue';
import Total from '../components/network-activity-total.vue';
import TransactionTimer from '../components/transaction-timer.vue';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('vue-echarts', () => ({ default: { render: () => null } }));

const ERROR = /Couldn't load the balance/;
let app: App;
const mount = (component: Component, props: Record<string, unknown>) => {
  const page = document.createElement('div');
  app = createApp({ render: () => h(component as any, props) });
  app.config.globalProperties.$filters = filters as any;
  app.mount(page);
  return page;
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  app.unmount();
  vi.useRealTimers();
});

describe('The balance at the top', () => {
  const open = (props = {}) => {
    const shown = reactive({
      cryptoAmount: '~',
      symbol: 'ETH',
      balanceOf: 'ETH/0x1',
      ...props,
    });
    return { shown, page: mount(Total, shown) };
  };
  const pass = async (seconds: number) => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    await nextTick();
  };

  it('says after 30 seconds that it couldn’t be loaded', async () => {
    const { page } = open();
    await pass(29);
    expect(page.textContent).not.toMatch(ERROR);
    await pass(2);
    expect(page.textContent).toMatch(ERROR);
  });

  it('is shown when it arrives after that', async () => {
    const { page, shown } = open();
    await pass(31);
    shown.cryptoAmount = '1.5';
    await nextTick();
    expect(page.textContent).not.toMatch(ERROR);
    expect(page.textContent).toContain('1.5 ETH');
    await pass(60);
    expect(page.textContent).toContain('1.5 ETH');
  });

  it('starts anew for another network or account', async () => {
    const { page, shown } = open();
    await pass(31);
    shown.balanceOf = 'BASE/0x1'; // its balance isn't known either
    await nextTick();
    expect(page.textContent).not.toMatch(ERROR);
    await pass(29);
    expect(page.textContent).not.toMatch(ERROR);
    await pass(2);
    expect(page.textContent).toMatch(ERROR);
  });

  it('leaves no timer behind', async () => {
    open();
    expect(vi.getTimerCount()).toBe(1);
    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Other timers of these pages', () => {
  it('the age of a pending transaction stops with its row', () => {
    mount(TransactionTimer, { date: Date.now() - 5000 });
    expect(vi.getTimerCount()).toBe(1);
    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the lock screen’s count stops with it', () => {
    const close = vi.fn();
    mount(LockScreenTimer, { close });
    app.unmount();
    vi.advanceTimersByTime(120_000);
    expect(close).not.toHaveBeenCalled();
  });

  it('a notification that is gone doesn’t hide the next one', () => {
    const hide = vi.fn();
    mount(Notification, { text: 'Copied', hide });
    app.unmount();
    vi.advanceTimersByTime(2000);
    expect(hide).not.toHaveBeenCalled();
  });
});
