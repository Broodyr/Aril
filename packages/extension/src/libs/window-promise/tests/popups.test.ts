// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InternalMethods } from '@/types/messenger';
import { getError } from '@/libs/error';
import { listen } from '@/libs/messenger/background';
import {
  BASE,
  closeTab,
  endBackground,
  popupWindow,
  reset,
  runtimeOf,
  tabs,
} from '@/libs/messenger/tests/fake-browser';
import WindowPromise from '../promise';

vi.mock('webextension-polyfill', async () => ({
  default: (await import('@/libs/messenger/tests/fake-browser')).browser,
}));

const SIGN = 'index.html#/ethereum/sign';
const UNLOCK = 'index.html#/enkrypt/unlock-keyring';
const declined = { error: getError(4001) };
const gone = { error: getError(4900) };

/** What the popup's page does: connects, and shows what it is told to. */
interface Popup {
  tab: { id: number; url: string };
  shown: { id: number; path: string; message: string }[];
  isDisconnected: boolean;
  runtime: ReturnType<typeof runtimeOf>;
  reload: () => void;
  answer: (result: unknown, id?: number) => void;
  ifClosed: (result: unknown) => void;
}
const popups: Popup[] = [];
const load = (tab: Popup['tab']) => {
  const runtime = runtimeOf({ url: tab.url, frameId: 0, tab });
  const port = runtime.connect();
  const popup: Popup = {
    tab,
    shown: [],
    isDisconnected: false,
    runtime,
    reload: port.disconnect,
    answer: (result, id = popup.shown.at(-1)!.id) =>
      port.postMessage({ id, answer: { result } }),
    ifClosed: result =>
      port.postMessage({
        id: popup.shown.at(-1)!.id,
        answer: { result },
        isIfClosed: true,
      }),
  };
  port.onMessage.addListener(request => popup.shown.push(request));
  port.onDisconnect.addListener(() => (popup.isDisconnected = true));
  popups.push(popup);
};
const showing = async (index: number, path = SIGN) => {
  await vi.waitFor(() => expect(popups[index]?.shown.at(-1)?.path).toBe(path));
  return popups[index];
};
const ask = (message: string, unlock = false, signal?: AbortSignal) =>
  new WindowPromise().getResponse(SIGN, message, unlock, signal);
const settles = () => new Promise(resolve => setTimeout(resolve, 20));

let isLocked: boolean;
beforeEach(() => {
  reset();
  popups.length = 0;
  popupWindow.onOpen = load;
  isLocked = false;
  listen(
    Promise.resolve({
      externalHandler: async () => ({}),
      internalHandler: async ({ message }) =>
        JSON.parse(message).method === InternalMethods.isLocked
          ? { result: JSON.stringify(isLocked) }
          : { result: '"signature"' },
    }),
  );
});

describe('a popup', () => {
  it('shows what was asked, answers it and closes', async () => {
    const answer = ask('request');
    const popup = await showing(0);
    expect(popup.shown).toMatchObject([{ path: SIGN, message: 'request' }]);
    expect(popup.tab.url).toBe(`${BASE}index.html#/enkrypt/loading`);
    popup.answer('yes');
    expect(await answer).toEqual({ result: 'yes' });
    expect(tabs.size).toBe(0);
  });

  it.each([0, 30])(
    'shows it also if its page takes %i ms to connect',
    async delay => {
      popupWindow.onOpen = tab => void setTimeout(() => load(tab), delay);
      const answer = ask('request');
      (await showing(0)).answer('yes');
      expect(await answer).toEqual({ result: 'yes' });
    },
  );

  it('asks for the password first if it has to, in the same window', async () => {
    isLocked = true;
    const answer = ask('request', true);
    const popup = await showing(0, UNLOCK);
    const unlocking = popup.shown[0].id;
    popup.answer('true');
    await showing(0, SIGN);
    // an answer to the first can’t pass for one to the second
    popup.answer('true', unlocking);
    await settles();
    popup.answer('yes');
    expect(await answer).toEqual({ result: 'yes' });
    expect(popups).toHaveLength(1);
  });

  it('counts as declined when it is closed', async () => {
    const answer = ask('request');
    closeTab((await showing(0)).tab.id);
    expect(await answer).toEqual(declined);
  });

  it.each(['closed', 'gone'])(
    'counts as what it said, when it is %s after it has sent something',
    async how => {
      const answer = ask('request');
      const popup = await showing(0);
      popup.ifClosed('hash');
      await settles();
      // it is still open, and the site still waits
      expect(tabs.size).toBe(1);
      if (how === 'closed') closeTab(popup.tab.id);
      else popup.reload();
      expect(await answer).toEqual({ result: 'hash' });
    },
  );

  it('can still answer something else after that', async () => {
    const answer = ask('request');
    const popup = await showing(0);
    popup.ifClosed('hash');
    popup.answer('refused');
    expect(await answer).toEqual({ result: 'refused' });
  });

  it('counts as declined when it is closed before it has loaded', async () => {
    popupWindow.onOpen = tab => closeTab(tab.id);
    expect(await ask('request')).toEqual(declined);
  });

  it('counts as declined when its page goes, and closes', async () => {
    const answer = ask('request');
    (await showing(0)).reload();
    expect(await answer).toEqual(declined);
    expect(tabs.size).toBe(0);
  });

  it('hears of it when the background ends', async () => {
    ask('request');
    const popup = await showing(0);
    endBackground();
    await vi.waitFor(() => expect(popup.isDisconnected).toBe(true));
  });

  it('that nobody asked for is closed', async () => {
    vi.useFakeTimers();
    try {
      load({ id: 5, url: `${BASE}index.html` });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(popups[0].isDisconnected).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('two popups at once', () => {
  it('each get their own answer, in either order', async () => {
    const answers = [ask('first'), ask('second')];
    const [first, second] = [await showing(0), await showing(1)];
    expect(first.shown[0].message).toBe('first');
    expect(second.shown[0].message).toBe('second');
    second.answer('to the second');
    expect(await answers[1]).toEqual({ result: 'to the second' });
    expect([...tabs.keys()]).toEqual([first.tab.id]);
    first.answer('to the first');
    expect(await answers[0]).toEqual({ result: 'to the first' });
  });

  it('can’t answer for each other', async () => {
    const answers = [ask('first'), ask('second')];
    const [first, second] = [await showing(0), await showing(1)];
    first.answer('not yours', second.shown[0].id);
    await settles();
    second.answer('mine');
    first.answer('mine too');
    expect(await Promise.all(answers)).toEqual([
      { result: 'mine too' },
      { result: 'mine' },
    ]);
  });

  it('end only their own request when one closes', async () => {
    const answers = [ask('first'), ask('second')];
    const [first, second] = [await showing(0), await showing(1)];
    closeTab(first.tab.id);
    expect(await answers[0]).toEqual(declined);
    second.answer('yes');
    expect(await answers[1]).toEqual({ result: 'yes' });
  });
});

describe('when the page that asked goes', () => {
  const page = () => new AbortController();

  it('its popup closes, and no other', async () => {
    const leaving = page();
    const answers = [
      ask('first', false, leaving.signal),
      ask('second', false, page().signal),
    ];
    const second = (await showing(0), await showing(1));
    leaving.abort();
    expect(await answers[0]).toEqual(gone);
    expect([...tabs.keys()]).toEqual([second.tab.id]);
    second.answer('yes');
    expect(await answers[1]).toEqual({ result: 'yes' });
  });

  it('none opens any more', async () => {
    const left = page();
    left.abort();
    expect(await ask('late', false, left.signal)).toEqual(gone);
    expect(popups).toEqual([]);
  });

  it('one that is already signing finishes', async () => {
    const leaving = page();
    const answer = ask('request', false, leaving.signal);
    const popup = await showing(0);
    await popup.runtime.sendMessage({
      message: JSON.stringify({ method: InternalMethods.sign }),
    });
    leaving.abort();
    await settles();
    expect(tabs.size).toBe(1);
    popup.answer('sent');
    expect(await answer).toEqual({ result: 'sent' });
    expect(tabs.size).toBe(0);
  });
});
