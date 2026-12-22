import MarketData from '@/libs/market-data';
import { worth } from '@/libs/market-data/prices';
import type { CoinGeckoTokenMarket } from '@/libs/market-data/types';
import { BaseNetwork } from '@/types/base-network';
import { computed, ref, watch, Ref } from 'vue';
import { AccountsHeaderData } from '../types/account';
import { formatFloatingPointValue } from '../utils/filters';
export default (
  network: Ref<BaseNetwork>,
  accountInfo: Ref<AccountsHeaderData>,
) => {
  /** the coin's: null when it has none, undefined until that is known */
  const market = ref<CoinGeckoTokenMarket | null>();

  const cryptoAmountRaw = computed(() => {
    const selectedAccountIdx = accountInfo.value.activeAccounts.findIndex(
      acc => acc.address === accountInfo.value.selectedAccount?.address,
    );
    if (selectedAccountIdx > -1) {
      const balance = accountInfo.value.activeBalances[selectedAccountIdx];
      return balance;
    }
    return '0';
  });

  const cryptoAmount = computed(() => {
    return cryptoAmountRaw.value !== '~'
      ? formatFloatingPointValue(cryptoAmountRaw.value).value
      : cryptoAmountRaw.value;
  });

  const tokenPrice = computed(() => market.value && market.value.current_price);
  const fiatAmount = computed(() =>
    cryptoAmountRaw.value === '~'
      ? undefined
      : worth(cryptoAmountRaw.value, tokenPrice.value),
  );
  const priceChangePercentage = computed(
    () => market.value?.price_change_percentage_24h ?? undefined,
  );
  const sparkline = computed(() => {
    const points = market.value?.sparkline_in_24h?.price;
    return points && JSON.stringify(points);
  });

  watch(
    [() => network.value.coingeckoID, cryptoAmount],
    async ([id], [previousId] = [undefined, '']) => {
      if (id !== previousId) market.value = undefined;
      const [found] = id ? await new MarketData().getMarketData([id]) : [null];
      if (network.value.coingeckoID === id) market.value = found;
    },
    { immediate: true },
  );
  return {
    cryptoAmount,
    fiatAmount,
    tokenPrice,
    priceChangePercentage,
    sparkline,
  };
};
