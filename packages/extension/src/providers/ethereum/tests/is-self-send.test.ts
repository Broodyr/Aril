import { describe, it, expect } from 'vitest';
import { isSelfSend } from '../libs/activity-handlers/is-self-send';

const ME = '0xE0657C5424753b037487881cff002b08c7d0a8c8';
const OTHER = '0x2222222222222222222222222222222222222222';

describe('isSelfSend', () => {
  it('matches a send to yourself in any letter case', () => {
    expect(isSelfSend(ME.toLowerCase(), ME, ME.toLowerCase())).toBe(true);
  });

  it('refuses sends to or from others, and contract creation', () => {
    expect(isSelfSend(ME, OTHER, ME)).toBe(false);
    expect(isSelfSend(OTHER, ME, ME)).toBe(false);
    expect(isSelfSend(ME, null, ME)).toBe(false);
    expect(isSelfSend(ME, undefined, ME)).toBe(false);
  });
});
