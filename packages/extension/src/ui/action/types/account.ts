import { EnkryptAccount } from '@enkryptcom/types';

export interface AccountsHeaderData {
  selectedAccount: EnkryptAccount | null;
  activeAccounts: EnkryptAccount[];
  inactiveAccounts: EnkryptAccount[];
  activeBalances: string[];
}
