import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import bitcoin from '../networks/bitcoin';
import testnet from '../networks/bitcoin-testnet';
import litecoin from '../networks/litecoin';
import dogecoin from '../networks/dogecoin';
import { address, curve, payments } from '../libs/bitcoinjs';
import { isAddress, scriptBytesOf, unsafeSegwit } from '../libs/utils';

vi.hoisted(() => {
  // jsdom has its own, which the libraries refuse
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
});
vi.mock('webextension-polyfill', () => ({ default: {} }));

const hex = (text: string) => Buffer.from(text, 'hex');
const [main, test] = [bitcoin.networkInfo, testnet.networkInfo];

// BIP 341, wallet-test-vectors.json: internal key, tweak, output key, address
const TAPROOT = [
  [
    'd6889cb081036e0faefa3a35157ad71086b123b2b144b649798b494c300a961d',
    'b86e7be8f39bab32a6f2c0443abbc210f0edac0e2c53d501b36b64437d9c6c70',
    '53a1f6e454df1aa2776a2814a721372d6258050de330b3c6d10ee8f4e0dda343',
    'bc1p2wsldez5mud2yam29q22wgfh9439spgduvct83k3pm50fcxa5dps59h4z5',
  ],
  [
    '187791b6f712a8ea41c8ecdd0ee77fab3e85263b37e1ec18a3651926b3a6cf27',
    'cbd8679ba636c1110ea247542cfbd964131a6be84f873f7f3b62a777528ed001',
    '147c9c57132f6e7ecddba9800bb0c4449251c92a1e60371ee77557b6620f3ea3',
    'bc1pz37fc4cn9ah8anwm4xqqhvxygjf9rjf2resrw8h8w4tmvcs0863sa2e586',
  ],
  [
    '93478e9488f956df2396be2ce6c5cced75f900dfa18e7dabd2428aae78451820',
    '6af9e28dbf9d6aaf027696e2598a5b3d056f5fd2355a7fd5a37a0e5008132d30',
    'e4d810fd50586274face62b8a807eb9719cef49c04177cc6b76a9a4251d5450e',
    'bc1punvppl2stp38f7kwv2u2spltjuvuaayuqsthe34hd2dyy5w4g58qqfuag5',
  ],
  [
    'ee4fe085983462a184015d1f782d6a5f8b9c2b60130aff050ce221ecf3786592',
    '9e0517edc8259bb3359255400b23ca9507f2a91cd1e4250ba068b4eafceba4a9',
    '712447206d7a5238acc7ff53fbe94a3b64539ad291c7cdbc490b7577e4b17df5',
    'bc1pwyjywgrd0ffr3tx8laflh6228dj98xkjj8rum0zfpd6h0e930h6saqxrrm',
  ],
  [
    'f9f400803e683727b14f463836e1e78e1c64417638aa066919291a225f0e8dd8',
    '639f0281b7ac49e742cd25b7f188657626da1ad169209078e2761cefd91fd65e',
    '77e30a5522dd9f894c3f8b8bd4c4b2cf82ca7da8a3ea6a239655c39c050ab220',
    'bc1pwl3s54fzmk0cjnpl3w9af39je7pv5ldg504x5guk2hpecpg2kgsqaqstjq',
  ],
  [
    'e0dfe2300b0dd746a3f8674dfd4525623639042569d829c7f0eed9602d263e6f',
    'b57bfa183d28eeb6ad688ddaabb265b4a41fbf68e5fed2c72c74de70d5a786f4',
    '91b64d5324723a985170e4dc5a0f84c041804f2cd12660fa5dec09fc21783605',
    'bc1pjxmy65eywgafs5tsunw95ruycpqcqnev6ynxp7jaasylcgtcxczs6n332e',
  ],
  [
    '55adf4e8967fbd2e29f20ac896e60c3b0f1d5b0efa9d34941b5958c7b0a0312d',
    '6579138e7976dc13b6a92f7bfd5a2fc7684f5ea42419d43368301470f3b74ed9',
    '75169f4001aa68f15bbed28b218df1d0a62cbbcf1188c6665110c293c907b831',
    'bc1pw5tf7sqp4f50zka7629jrr036znzew70zxyvvej3zrpf8jg8hqcssyuewe',
  ],
];

describe('Taproot (BIP 341)', () => {
  it.each(TAPROOT)('key %s', (key, tweak, output, shown) => {
    expect(curve.isXOnlyPoint(hex(key))).toBe(true);
    const tweaked = curve.xOnlyPointAddTweak(hex(key), hex(tweak))!;
    expect(Buffer.from(tweaked.xOnlyPubkey).toString('hex')).toBe(output);
    const script = address.toOutputScript(shown, main);
    expect(script.toString('hex')).toBe(`5120${output}`);
    expect(address.fromOutputScript(script, main)).toBe(shown);
    expect(payments.p2tr({ pubkey: hex(output), network: main }).address).toBe(
      shown,
    );
    expect(isAddress(shown, main)).toBe(true);
    expect(scriptBytesOf(shown, main)).toBe(34);
  });

  it('refuses a key that is no point: nobody could spend from it', () => {
    // BIP 340's vector 5: no point has this x
    const x =
      'eefdea4cdb677750a420fee807eacf21eb9898ae79b9768766e4faa04a2d4a34';
    expect(curve.isXOnlyPoint(hex(x))).toBe(false);
    expect(isAddress(address.toBech32(hex(x), 1, 'bc'), main)).toBe(false);
  });
});

describe('SegWit addresses (BIP 350)', () => {
  const P20 = '751e76e8199196d454941c45d1b3a323f1433bd6';
  it.each([
    ['BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', main, `0014${P20}`],
    [
      'tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7',
      test,
      '00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262',
    ],
    [
      'tb1qqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesrxh6hy',
      test,
      '0020000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433',
    ],
    [
      'tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c',
      test,
      '5120000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433',
    ],
    [
      'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0',
      main,
      '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
    ],
  ])('accepts %s', (text, network, script) => {
    expect(isAddress(text, network)).toBe(true);
    expect(unsafeSegwit(text, network)).toBeUndefined();
    expect(address.toOutputScript(text, network).toString('hex')).toBe(script);
  });

  it.each([
    // valid by BIP 350, but nothing says yet who may spend from them
    ['bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs', 'bc1z'],
    ['BC1SW50QGDZ25J', 'bc1s'],
    [
      'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y',
      'bc1p',
    ],
    // the example in BIP 360
    ['bc1zzmv50jjgxxhww6ve4g5zpewrkjqhr06fyujpm20tuezdlxmfphcqfc80ve', 'bc1z'],
    // pay to anchor
    ['bc1pfeessrawgf', 'bc1p'],
  ])('refuses %s and says why', (text, start) => {
    expect(isAddress(text, main)).toBe(false);
    expect(unsafeSegwit(text, main)).toContain(`start with ${start}`);
    expect(unsafeSegwit(text, main)).toContain('anyone could take');
  });

  it.each([
    'tc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq5zuyut',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd',
    'tb1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqglt7rf',
    'BC1S0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ54WELL',
    'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh',
    'tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47',
    'bc1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4',
    'BC130XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ7ZWS8R',
    'bc1pw5dgrnzv',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v8n0nx0muaewav253zgeav',
    'BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P',
    'tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq47Zagq',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v07qwwzcrf',
    'tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vpggkg4j',
    'bc1gmk9yu',
  ])('refuses %s, which is invalid', text => {
    expect(isAddress(text, main)).toBe(false);
    expect(isAddress(text, test)).toBe(false);
  });

  it('Litecoin has Taproot; Dogecoin has no SegWit at all', () => {
    const key = hex(TAPROOT[0][2]);
    const { networkInfo: ltc } = litecoin;
    const { networkInfo: doge } = dogecoin;
    expect(isAddress(address.toBech32(key, 1, 'ltc'), ltc)).toBe(true);
    expect(isAddress(address.toBech32(key, 2, 'ltc'), ltc)).toBe(false);
    const segwit = address.toBech32(hex(P20), 0, doge.bech32);
    expect(isAddress(segwit, doge)).toBe(false);
    expect(unsafeSegwit(segwit, doge)).toContain('anyone could take');
    expect(isAddress('DBus3bamQjgJULBJtYXpEzDWQRwF5iwxgC', doge)).toBe(true);
  });
});

it('nothing imports bitcoinjs without its curve library', () => {
  const src = join(__dirname, '../../..');
  const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(ts|vue)$/.test(file) && !/[\\/]tests[\\/]/.test(file))
    .filter(file => !file.endsWith('bitcoinjs.ts'))
    .filter(file =>
      /from ['"]bitcoinjs-lib/.test(readFileSync(join(src, file), 'utf8')),
    );
  expect(offenders).toEqual([]);
});
