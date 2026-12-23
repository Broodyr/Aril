import { computed, reactive, Ref } from 'vue';
import { EnkryptAccount } from '@enkryptcom/types';
import { fromBase } from '@enkryptcom/utils';
import { AccountsHeaderData } from '@action/types/account';
import { isDappAccount } from '@/libs/dapp-accounts';
import { BaseNetwork } from '@/types/base-network';
import { CHECK_PATIENCE } from './patience';

// Fork (WP12): what a connect popup looks up about the accounts, each on its
// own: one that can't be answered says nothing about the others. The popup
// warns before a site gets to an account with funds whose key is still hidden.
// What isn't known is said too, or it would look as if there was nothing to
// warn about.

/** null: it couldn't be found out. Missing: not asked. */
type Found<T> = { value: T | null; isChecking: boolean };

export const useAccountChecks = (options: {
  header: Ref<AccountsHeaderData>;
  network: Ref<BaseNetwork>;
}) => {
  const { header, network } = options;
  const balances = reactive<Record<string, Found<string>>>({});

  /** After the time limit it counts as unknown, until the answer comes. */
  const find = async <T>(
    found: Record<string, Found<T>>,
    address: string,
    ask: () => Promise<T | undefined>,
  ) => {
    // an answer from before stays while it is asked again
    found[address] ??= { value: null, isChecking: true };
    const timer = setTimeout(
      () => (found[address].isChecking = false),
      CHECK_PATIENCE,
    );
    try {
      const value = await ask();
      if (value !== undefined) found[address].value = value as any;
    } catch (e) {
      console.error(e);
    }
    clearTimeout(timer);
    found[address].isChecking = false;
  };

  const loadBalances = () => {
    header.value.activeAccounts.forEach((account, index) =>
      find(balances, account.address, async () => {
        const api = await network.value.api();
        const balance = fromBase(
          await api.getBalance(account.address),
          network.value.decimals,
        );
        header.value.activeBalances[index] = balance;
        return balance;
      }),
    );
  };

  return { balances, find, loadBalances };
};

export const useKeyWarning = (options: {
  header: Ref<AccountsHeaderData>;
  network: Ref<BaseNetwork>;
  dappAddress: Ref<string | null>;
  /** undefined: the network can't tell */
  isKeyOut: (account: EnkryptAccount) => Promise<boolean | undefined>;
  /** how the chain puts it: that no one has seen the account's key, and what
   * happens to it when the site is connected */
  unseen: () => string;
  consequence: () => string;
}) => {
  const { header, network, dappAddress } = options;
  const { balances, find, loadBalances } = useAccountChecks(options);
  const keys = reactive<Record<string, Found<boolean>>>({});

  const checkKey = (account: EnkryptAccount) =>
    find(keys, account.address, () => options.isKeyOut(account));

  const risk = computed(() => {
    const account = header.value.selectedAccount;
    if (!account?.address || isDappAccount(dappAddress.value, account.address))
      return null;
    const key = keys[account.address];
    const balance = balances[account.address];
    if (!key || !balance) return null;
    // either of these is enough
    if (key.value === true) return null;
    if (balance.value !== null && !(Number(balance.value) > 0)) return null;
    return { name: account.name, key, balance };
  });

  const isChecking = computed(
    () =>
      !!risk.value &&
      ((risk.value.key.isChecking && risk.value.key.value === null) ||
        (risk.value.balance.isChecking && risk.value.balance.value === null)),
  );

  const keyWarning = computed(() => {
    if (!risk.value || isChecking.value) return '';
    const { name, key, balance } = risk.value;
    const holds = `${name} holds ${balance.value} ${network.value.currencyName}`;
    const facts =
      balance.value !== null
        ? key.value === false
          ? `${holds}, and ${options.unseen()}.`
          : `${holds}. Whether its public key has been seen before couldn't be checked.`
        : key.value === false
          ? `${name}'s balance couldn't be loaded, and ${options.unseen()}.`
          : `Neither ${name}'s balance nor whether its public key has been seen before could be checked.`;
    const instead = header.value.activeAccounts.find(a =>
      isDappAccount(dappAddress.value, a.address),
    );
    return `${facts} ${options.consequence()} ${
      instead
        ? `Connect ${instead.name}, your dApp account, instead.`
        : 'Use an account set aside for dApps instead: in the account list, ⋯ → Use for dApps.'
    }`;
  });

  return { loadBalances, checkKey, isChecking, keyWarning };
};
