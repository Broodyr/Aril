import { NetworkNames } from '@enkryptcom/types';

// Fork: Nova Wallet's public history indexers. Subscan, upstream's source, now
// refuses requests without an API key, and has dropped Acala, Karura, Unique
// and Bifrost Kusama altogether. `prefix` is the address format the indexer
// stores, set where it isn't the network's own.
const HistoryEndpoints: Partial<
  Record<NetworkNames, { url: string; prefix?: number }>
> = {
  [NetworkNames.Polkadot]: {
    url: 'https://subquery-history-polkadot-prod.novasama-tech.org',
  },
  [NetworkNames.Kusama]: {
    url: 'https://subquery-history-kusama-prod.novasama-tech.org',
  },
  [NetworkNames.Westend]: {
    url: 'https://subquery-history-westend-prod.novasama-tech.org',
  },
  [NetworkNames.Astar]: {
    url: 'https://subquery-history-astar-prod.novasama-tech.org',
  },
  [NetworkNames.Bifrost]: {
    url: 'https://subquery-history-bifrost-polkadot-prod.novasama-tech.org',
    prefix: 0,
  },
  [NetworkNames.Vara]: {
    url: 'https://subquery-history-vara-prod.novasama-tech.org',
  },
  [NetworkNames.AssetHubDOT]: {
    url: 'https://subquery-history-polkadot-ah-prod.novasama-tech.org',
  },
  [NetworkNames.AssetHubKSM]: {
    url: 'https://subquery-history-kusama-ah-prod.novasama-tech.org',
  },
};

export { HistoryEndpoints };
