// Fork: address poisoning. A scammer sends a tiny amount (or nothing) from an
// address whose start and end match one you've sent to, hoping you copy it from
// your history next time. Wallets shorten addresses to their ends, so those are
// the only parts people check.

const EDGE = 4;

// Hex and bech32 addresses are case-insensitive, and their fixed prefixes
// ("0x", "bc1q", …) are the same for everyone, so they don't count as a match.
const core = (address: string): string => {
  const a = address.trim();
  if (/^0x[0-9a-f]+$/i.test(a)) return a.slice(2).toLowerCase();
  const bech = /^(bc|tb)1[a-z0-9]/i.exec(a);
  if (bech) return a.slice(bech[0].length).toLowerCase();
  return a;
};

export const isLookAlike = (a: string, b: string): boolean => {
  const x = core(a);
  const y = core(b);
  // Solana addresses are 43 or 44 characters, so lengths may differ.
  if (x === y || x.length < EDGE * 2 + 1 || y.length < EDGE * 2 + 1)
    return false;
  return (
    x.slice(0, EDGE) === y.slice(0, EDGE) && x.slice(-EDGE) === y.slice(-EDGE)
  );
};

/**
 * Addresses among `candidates` that look like one of `known` without being it.
 * `known` is what you've really sent to (and your own address).
 */
export const lookAlikes = (
  candidates: Iterable<string>,
  known: Iterable<string>,
): Set<string> => {
  const knownList = Array.from(new Set(Array.from(known).map(core))).filter(
    Boolean,
  );
  const out = new Set<string>();
  for (const c of candidates) {
    if (!c) continue;
    const k = core(c);
    if (knownList.some(n => n !== k && isLookAlike(n, k))) out.add(c);
  }
  return out;
};
