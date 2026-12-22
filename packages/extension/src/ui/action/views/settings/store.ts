import { defineStore } from 'pinia';
import { ref } from 'vue';

import SettingsState from '@/libs/settings-state';
import type { FiatMarket } from '@/libs/market-data/types';

export const useCurrencyStore = defineStore('currencyStore', () => {
  const settingsState = new SettingsState();
  const currentSelectedCurrency = ref<string>('USD');
  const currencyList = ref<FiatMarket[]>([]);

  const pullFromSettingsState = async () => {
    const currencySettings = await settingsState.getCurrencySettings();
    currentSelectedCurrency.value = currencySettings.value;
  };

  const setCurrencyList = (list: FiatMarket[]) => {
    pullFromSettingsState();
    const newList = [];
    for (const currency of list) {
      if (
        currency.fiat_currency === 'USD' ||
        currency.fiat_currency === 'EUR' ||
        currency.fiat_currency === 'JPY' ||
        currency.fiat_currency === 'GBP' ||
        currency.fiat_currency === 'KRW' ||
        currency.fiat_currency === 'CAD'
      ) {
        newList.unshift(currency);
      } else {
        newList.push(currency);
      }
      currencyList.value = newList;
    }
  };

  const setSelectedCurrency = async (currency: string) => {
    currentSelectedCurrency.value = currency;
    await settingsState.setCurrencySettings({ value: currency });
  };

  return {
    currencyList,
    setCurrencyList,
    setSelectedCurrency,
    currentSelectedCurrency,
  };
});
