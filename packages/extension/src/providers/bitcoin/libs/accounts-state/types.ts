export enum StorageKeys {
  accountsState = 'bitcoin-accounts-state',
}
/** What a site was given: account addresses by network name, latest first. */
export interface IState {
  networks: Record<string, string[]>;
}
