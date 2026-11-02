import BrowserStorage from '../common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';

// Fork: ERC-20 symbols as each token contract's own symbol() gives them (stETH,
// cbBTC), where CoinGecko has them all lower- or upper-case. Kept for good per
// network and contract, since a contract's symbol never changes, so a token
// costs a lookup only the first time it's seen. Failed lookups aren't kept.

type SymbolLookup = (contract: string) => Promise<string | undefined>;

let symbolsStorage: BrowserStorage | undefined;
const storage = () =>
  (symbolsStorage ??= new BrowserStorage(
    InternalStorageNamespace.tokenSymbolsState,
  ));

// Several accounts of one network load at once: look each token up only once.
const inFlight = new Map<string, Promise<string | undefined>>();

// The storage rewrites the whole namespace on every set, so one write at a time.
let lastWrite: Promise<unknown> = Promise.resolve();

const saveSymbols = (
  networkName: string,
  found: Record<string, string>,
): Promise<void> => {
  const write = lastWrite
    .catch(() => undefined)
    .then(async () => {
      const stored: Record<string, string> | null =
        await storage().get(networkName);
      await storage().set(networkName, { ...stored, ...found });
    });
  lastWrite = write;
  return write;
};

/**
 * Symbols by lower-cased contract, for the contracts whose symbol is stored or
 * could be looked up. A contract whose lookup fails or returns nothing is left
 * out, so the caller keeps its own symbol for it.
 */
export const getTokenSymbols = async (
  networkName: string,
  contracts: string[],
  lookup: SymbolLookup,
): Promise<Record<string, string>> => {
  const stored: Record<string, string> =
    (await storage().get(networkName)) ?? {};
  const symbols: Record<string, string> = {};
  const missing: string[] = [];
  for (const contract of new Set(contracts.map(c => c.toLowerCase()))) {
    if (stored[contract]) symbols[contract] = stored[contract];
    else missing.push(contract);
  }
  if (!missing.length) return symbols;

  const found: Record<string, string> = {};
  await Promise.all(
    missing.map(async contract => {
      const key = `${networkName}:${contract}`;
      let pending = inFlight.get(key);
      if (!pending) {
        pending = lookup(contract)
          .catch(() => undefined)
          .finally(() => inFlight.delete(key));
        inFlight.set(key, pending);
      }
      const symbol = await pending;
      if (symbol) found[contract] = symbols[contract] = symbol;
    }),
  );
  if (Object.keys(found).length)
    await saveSymbols(networkName, found).catch(() => undefined);
  return symbols;
};

/**
 * CoinGecko's symbol in the on-chain casing, or upper-cased when there's no
 * on-chain symbol. One that differs in more than case (USDC for USDC.e) keeps
 * CoinGecko's, the curated one: only the casing is taken from the contract.
 */
export const withRealCasing = (
  coingeckoSymbol: string,
  onChainSymbol: string | undefined,
): string =>
  onChainSymbol?.toLowerCase() === coingeckoSymbol.toLowerCase()
    ? onChainSymbol!
    : coingeckoSymbol.toUpperCase();
