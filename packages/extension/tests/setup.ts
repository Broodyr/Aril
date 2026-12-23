// We use node crypto in packages/utils/src/encrypt.ts
// so we need to expose it to the vite jsdom environment
//
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import crypto from 'node:crypto';

globalThis.__VERSION__ = 'testing';
globalThis.__IS_OPERA__ = false;

// Fork: no test may reach the internet. Some libraries keep the `fetch` they
// find when they are imported, so the real one is gone before any test file.
const refuse = (input: unknown) => {
  throw new Error(`No test may reach the internet: ${input}`);
};
globalThis.fetch = (async (input: unknown) =>
  refuse(input)) as unknown as typeof fetch;
globalThis.WebSocket = class {
  constructor(url: string) {
    refuse(url);
  }
} as unknown as typeof WebSocket;
