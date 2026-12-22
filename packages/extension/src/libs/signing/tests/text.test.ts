import { describe, expect, it } from 'vitest';
import { describeText, showHidden } from '../text';

const read = (text: string) => describeText(Buffer.from(text, 'utf8'));

describe('text to sign', () => {
  it('shows plain text as it is, line breaks and emoji included', () => {
    for (const text of ['Hello\nthere\r\n\tyou', '¿Qué? 日本語', '👨‍👩‍👧 👍🏽‍🔥'])
      expect(read(text)).toEqual({ text, isReadable: true, notices: [] });
  });

  it('spells out what would not show', () => {
    expect(showHidden('\0a\u202Eb\u200Bc\uFEFF\rd')).toBe(
      '\\u{0}a\\u{202E}b\\u{200B}c\\u{FEFF}\\u{D}d',
    );
    expect(read('\0hello\0').notices).toHaveLength(1);
    expect(read('a\u200Db').text).toBe('a\\u{200D}b');
  });

  it('shows bytes that are not text as hex, with a warning', () => {
    const shown = describeText(Uint8Array.of(0xff, 0x01));
    expect(shown).toMatchObject({ text: '0xff01', isReadable: false });
    expect(shown.notices[0].level).toBe('warning');
  });
});
