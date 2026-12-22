import BrowserStorage from '../common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';
import type { Activity } from '@/types/activity';
import {
  addedNetworkName,
  isActiveChainId,
  toHexChainId,
} from '@/providers/ethereum/libs/transaction/chain-id';
import {
  IState as Networks,
  StorageKeys as NetworkKeys,
  StoredNetwork,
} from '../custom-networks-state/types';
import {
  IState as Pinned,
  StorageKeys as PinnedKeys,
} from '../networks-state/types';
import {
  IState as Domain,
  StorageKeys as DomainKeys,
} from '../domain-state/types';
import {
  CustomErc20Token,
  CustomToken,
  StorageKeys as TokenKeys,
} from '../tokens-state/types';
import { IState as RecentlySent } from '../recently-sent-addresses/types';

/**
 * Added networks used to be named after their symbol ("custom-ETH"), so two
 * with the same one shared a name, and with it everything stored by name. Now
 * the name follows from the chain ID. This converts what was stored before.
 *
 * It all happens while the list of networks is locked, and that list, which has
 * the old names, is written last. So one context does it while others wait, and
 * a conversion that was cut short starts over. Each step can be repeated: it
 * adds to what is there under the new name, and removes the old entry only
 * after that. A name without a network, one that was deleted, says nothing
 * about the chain: what is stored under it stays as it is.
 */

/** old name → new name */
type Names = Map<string, string>;

const open = (namespace: InternalStorageNamespace) =>
  new BrowserStorage(namespace);

const isChainId = (chainID: string): boolean =>
  isActiveChainId(chainID, chainID);
const isConverted = ({ name, chainID }: StoredNetwork): boolean =>
  !isChainId(chainID) || name === addedNetworkName(chainID);
/** What a shared name stood for: the first network that had it, since that is
 * the one the wallet found. It never found one with a built-in chain ID. */
const readNames = (
  networks: StoredNetwork[],
  isBuiltIn: (chainID: string) => boolean,
): Names => {
  const names: Names = new Map();
  const old = networks.filter(network => !isConverted(network));
  for (const network of [
    ...old.filter(({ chainID }) => !isBuiltIn(chainID)),
    ...old.filter(({ chainID }) => isBuiltIn(chainID)),
  ])
    if (!names.has(network.name))
      names.set(network.name, addedNetworkName(network.chainID));
  return names;
};

const convertPinned = (names: Names) =>
  open(InternalStorageNamespace.networksState).update<Pinned>(
    PinnedKeys.networkInfo,
    state => {
      if (!state) return undefined;
      const rename = (list: string[]) => [
        ...new Set(list.map(name => names.get(name) ?? name)),
      ];
      const renameItems = <T extends { name: string }>(list?: T[]) =>
        list && rename(list.map(({ name }) => name)).map(name => ({ name }));
      const used = state.newUsedFeatures;
      return {
        ...state,
        networks: renameItems(state.networks)!,
        enabledTestNetworks: renameItems(state.enabledTestNetworks)!,
        newUsedFeatures: used?.networks
          ? { ...used, networks: rename(used.networks) }
          : used,
      };
    },
  );

const convertSites = (names: Names) =>
  open(InternalStorageNamespace.domainState).update<Record<string, Domain>>(
    DomainKeys.providerInfo,
    sites =>
      sites &&
      Object.fromEntries(
        Object.entries(sites).map(([site, state]) => {
          const name = names.get(state.selectedNetwork ?? '');
          return [site, name ? { ...state, selectedNetwork: name } : state];
        }),
      ),
  );

const convertTokens = (names: Names) =>
  open(InternalStorageNamespace.tokensState).update<
    Record<string, CustomToken[]>
  >(TokenKeys.customTokens, tokens => {
    if (!tokens) return undefined;
    const converted = { ...tokens };
    const idOf = (token: CustomToken) =>
      (token as CustomErc20Token).address?.toLowerCase();
    for (const [old, name] of names) {
      if (!tokens[old]) continue;
      const there = converted[name] ?? [];
      const known = new Set(there.map(idOf));
      converted[name] = [
        ...there,
        ...tokens[old].filter(token => !known.has(idOf(token))),
      ];
      delete converted[old];
    }
    return converted;
  });

const convertRecentlySent = async (names: Names) => {
  const store = open(InternalStorageNamespace.recentlySentAddresses);
  for (const [old, name] of names) {
    const sent: RecentlySent | null = await store.get(old);
    if (!sent) continue;
    await store.update<RecentlySent>(name, there => ({
      addresses: [...new Set([...(there?.addresses ?? []), ...sent.addresses])],
    }));
    await store.remove(old);
  }
};

/** Kept by "<address>-<network>", and "<address>-<network>-cachetime" says
 * when the history was last asked for. */
const convertActivity = async (names: Names) => {
  const store = open(InternalStorageNamespace.activityState);
  type Activities = { activity?: Activity[] };
  for (const key of await store.keys()) {
    const address = key.slice(0, key.indexOf('-'));
    const old = key.slice(address.length + 1);
    const name = names.get(old);
    if (!name) {
      if (names.has(old.replace(/-cachetime$/, ''))) await store.remove(key);
      continue;
    }
    const stored: Activities | null = await store.get(key);
    const activity = (stored?.activity ?? []).map(entry => ({
      ...entry,
      network: name as Activity['network'],
    }));
    await store.update<Activities>(`${address}-${name}`, there => {
      const known = new Set(there?.activity?.map(a => a.transactionHash));
      return {
        activity: [
          ...(there?.activity ?? []),
          ...activity.filter(a => !known.has(a.transactionHash)),
        ].sort((a, b) => b.timestamp - a.timestamp),
      };
    });
    await store.remove(key);
  }
};

export const convertNetworkNames = async (
  isBuiltIn?: (chainID: string) => boolean,
): Promise<void> => {
  const store = open(InternalStorageNamespace.customNetworksState);
  const isDone = (state: Networks | null) =>
    !state?.customEvmNetworks || state.customEvmNetworks.every(isConverted);
  if (isDone(await store.get(NetworkKeys.customNetworksInfo))) return;
  await store.update<Networks>(NetworkKeys.customNetworksInfo, async state => {
    if (isDone(state)) return undefined; // another context was first
    if (!isBuiltIn) throw new Error('The built-in networks are not known yet');
    const names = readNames(state!.customEvmNetworks, isBuiltIn);
    await convertPinned(names);
    await convertSites(names);
    await convertTokens(names);
    await convertRecentlySent(names);
    await convertActivity(names);
    return {
      ...state!,
      customEvmNetworks: state!.customEvmNetworks.map(network =>
        isConverted(network)
          ? network
          : {
              ...network,
              name: addedNetworkName(network.chainID),
              chainID: toHexChainId(network.chainID),
            },
      ),
    };
  });
};
