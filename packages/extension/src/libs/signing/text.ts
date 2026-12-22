import { Notice } from './types';

export interface DescribedText {
  /** what to show: the text, or the bytes as hex */
  text: string;
  isReadable: boolean;
  notices: Notice[];
}

// Characters that don't show, or that change how the rest is laid out. A
// joiner inside an emoji is part of it.
const HIDDEN =
  /(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D|\u200D(?!\p{Extended_Pictographic})|\r(?!\n)|[^\P{C}\t\n\r\u200D]|[\p{Zl}\p{Zp}\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0]/gu;

const escape = (char: string) =>
  `\\u{${char.codePointAt(0)!.toString(16).toUpperCase()}}`;

/** Text with every hidden character spelled out. */
export const showHidden = (text: string): string =>
  text.replace(HIDDEN, escape);

/**
 * A message as the bytes that get signed: text only if they are exactly that
 * text. Anything else is shown as hex.
 */
export const describeText = (bytes: Uint8Array): DescribedText => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      new Uint8Array(bytes),
    );
  } catch {
    return {
      text: `0x${Buffer.from(bytes).toString('hex')}`,
      isReadable: false,
      notices: [
        {
          level: 'warning',
          text: "This isn't readable text, so its raw bytes are shown. The wallet can't tell what signing it does.",
        },
      ],
    };
  }
  const shown = showHidden(text);
  const notices: Notice[] = [];
  if (!text) notices.push({ level: 'warning', text: 'The message is empty.' });
  if (shown !== text)
    notices.push({
      level: 'warning',
      text: 'This message has hidden characters. They are spelled out here, such as \\u{202E}.',
    });
  return { text: shown, isReadable: true, notices };
};
