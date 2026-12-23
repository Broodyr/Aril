import {
  address,
  initEccLib,
  payments,
  Psbt,
  Transaction,
} from 'bitcoinjs-lib';
import { secp256k1 } from 'ethereum-cryptography/secp256k1';

// Fork: bitcoinjs reads and writes Taproot addresses only with a curve library
// it is given. This file gives it the one the wallet has anyway, so nothing
// else may import bitcoinjs-lib: a page that did would refuse every bc1p
// address. A test sees to that.

const { ProjectivePoint: Point, CURVE } = secp256k1;

/** The point with this x and an even y (BIP 340); throws if there is none. */
const liftX = (x: Uint8Array) =>
  Point.fromHex(Uint8Array.from([2, ...x])) as InstanceType<typeof Point>;

export const curve = {
  isXOnlyPoint: (x: Uint8Array): boolean => {
    try {
      liftX(x).assertValidity();
      return x.length === 32;
    } catch {
      return false;
    }
  },
  /** the key with a tweak in it (BIP 341), or null if there is none */
  xOnlyPointAddTweak: (x: Uint8Array, tweak: Uint8Array) => {
    const t = BigInt(`0x${Buffer.from(tweak).toString('hex')}`);
    if (t >= CURVE.n) return null;
    const point = t ? liftX(x).add(Point.BASE.multiply(t)) : liftX(x);
    if (point.equals(Point.ZERO)) return null;
    const [sign, ...xOnly] = point.toRawBytes(true);
    return {
      parity: (sign === 2 ? 0 : 1) as 0 | 1,
      xOnlyPubkey: Uint8Array.from(xOnly),
    };
  },
};
// checks it with vectors of its own first, and throws if one fails
initEccLib(curve);

export { address, payments, Psbt, Transaction };
