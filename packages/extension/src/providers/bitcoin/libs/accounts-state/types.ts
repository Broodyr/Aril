export enum StorageKeys {
  accountsState = 'bitcoin-accounts-state',
}
/** What a site was given: account addresses by network name, latest first. */
export interface IState {
  networks: Record<string, string[]>;
}
/** Fork: approvals used to be one list for all Bitcoin-family networks. */
export interface StoredState extends Partial<IState> {
  approvedAccounts?: string[];
}
