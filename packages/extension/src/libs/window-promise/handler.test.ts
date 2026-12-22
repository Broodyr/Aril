import { describe, it, expect, vi } from 'vitest';
import { toAnswer } from './handler';

vi.mock('webextension-polyfill', () => ({ default: {} }));
vi.mock('@/libs/keyring/public-keyring', () => ({ default: class {} }));

describe('what a popup answers with', () => {
  it('is its result', () => {
    expect(toAnswer({ result: '"0x01"' })).toEqual({ result: '"0x01"' });
    expect(toAnswer({ result: 'false' })).toEqual({ result: 'false' });
  });

  it('is its error, with code, message and data', () => {
    const error = { code: 3, message: 'reverted', data: '0x08' };
    expect(toAnswer({ error })).toEqual({ error });
    expect(toAnswer({ error, result: '1' })).toEqual({ error });
  });

  it.each([
    [new Error('broken'), 'broken'],
    [Object.assign(new Error('refused'), { code: 'EFAIL' }), 'refused'],
    [new DOMException('aborted', 'AbortError'), 'aborted'],
    ['text', 'text'],
    [{ error: 'text' }, 'text'],
    [undefined, 'Internal error'],
    [null, 'Internal error'],
    [{}, 'Internal error'],
    [{ result: undefined }, 'Internal error'],
  ])('is an internal error for %s', (thrown, message) => {
    expect(toAnswer(thrown)).toEqual({
      error: { code: -32603, message: expect.stringContaining(message) },
    });
  });
});
