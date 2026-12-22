import { EnkryptAccount } from '@enkryptcom/types';

/** The accounts behind a site's approved addresses, in the order they were
 * approved. Addresses the wallet has no account for are left out. */
export const pickApproved = (
  approved: string[],
  accounts: EnkryptAccount[],
): EnkryptAccount[] =>
  approved.flatMap(address => {
    const account = accounts.find(
      a => a.address.toLowerCase() === address.toLowerCase(),
    );
    return account ? [account] : [];
  });
