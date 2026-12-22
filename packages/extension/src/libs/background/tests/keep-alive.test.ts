// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepAlive } from '../keep-alive';

// Firefox's rules, as in its ext-backgroundPage.js: a call resets the idle
// timer of a running background, and once it has begun to end one, only an
// event stops that.
const IDLE_MS = 30_000;
const { firefox } = vi.hoisted(() => ({
  firefox: {
    state: 'running',
    idleAt: 0,
    onSuspend: [] as (() => unknown)[],
    onChanged: [] as (() => unknown)[],
  },
}));
vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getPlatformInfo: async () => {
        if (firefox.state === 'running') firefox.idleAt = Date.now() + 30_000;
      },
      onSuspend: { addListener: (l: any) => firefox.onSuspend.push(l) },
    },
    storage: {
      session: {
        set: async () => {
          if (firefox.onChanged.length && firefox.state === 'suspending')
            firefox.state = 'running';
        },
        onChanged: { addListener: (l: any) => firefox.onChanged.push(l) },
      },
    },
  },
}));
const idleTimeIsUp = async () => {
  firefox.state = 'suspending';
  await Promise.all(firefox.onSuspend.map(listener => listener()));
  if (firefox.state === 'suspending') firefox.state = 'stopped';
};

beforeEach(() => {
  vi.useFakeTimers();
  firefox.idleAt = Date.now() + IDLE_MS;
  keepAlive();
});
afterEach(() => {
  vi.useRealTimers();
});

it('the background never gets idle in 8 hours', async () => {
  for (let i = 0; i < 8 * 60 * 6; i++) {
    await vi.advanceTimersByTimeAsync(10_000);
    expect(firefox.idleAt - Date.now()).toBeGreaterThan(IDLE_MS / 2);
  }
});

it('and goes on if the browser begins to end it all the same', async () => {
  await idleTimeIsUp();
  expect(firefox.state).toBe('running');
});
