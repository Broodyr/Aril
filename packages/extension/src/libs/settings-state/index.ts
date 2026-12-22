import Browser from 'webextension-polyfill';
import { InternalStorageNamespace } from '@/types/provider';
import BrowserStorage from '@/libs/common/browser-storage';
import {
  StorageKeys,
  EVMSettingsType,
  SubstrateSettingsType,
  SettingsType,
  PageSettingsType,
  BtcSettingsType,
  EnkryptSettingsType,
  CurrencySettingsType,
} from './types';
import { merge } from 'lodash';

class SettingsState {
  #storage: BrowserStorage;
  constructor() {
    this.#storage = new BrowserStorage(InternalStorageNamespace.settingsState);
  }
  async getEVMSettings(): Promise<EVMSettingsType> {
    const DEFUALT_ETH_TTL = 60 * 60 * 1000;
    const state = await this.getStateByKey(StorageKeys.evmState);
    const settings: EVMSettingsType = {
      inject: { disabled: false, timestamp: 0 },
    };
    const merged: EVMSettingsType = merge(settings, state);
    const currentTime = new Date().getTime();
    merged.inject.disabled =
      merged.inject.timestamp + DEFUALT_ETH_TTL < currentTime
        ? false
        : merged.inject.disabled;
    return merged;
  }
  async getSubstrateSettings(): Promise<SubstrateSettingsType> {
    const state = await this.getStateByKey(StorageKeys.substrateState);
    const settings: SubstrateSettingsType = {
      injectPolkadotjs: false,
    };
    return merge(settings, state);
  }
  async getBtcSettings(): Promise<BtcSettingsType> {
    const state = await this.getStateByKey(StorageKeys.btcState);
    const settings: BtcSettingsType = {
      injectUnisat: false,
    };
    return merge(settings, state);
  }
  async getEnkryptSettings(): Promise<EnkryptSettingsType> {
    const state = await this.getStateByKey(StorageKeys.enkryptState);
    const settings: EnkryptSettingsType = {
      installedTimestamp: 0,
      randomUserID: '',
      isMetricsEnabled: true,
    };
    return merge(settings, state);
  }
  async deleteStateByKey(key: string): Promise<void> {
    await this.#storage.remove(key);
  }
  async deleteAllStates(): Promise<void> {
    return await this.#storage.clear();
  }
  /** changes only the settings given */
  async #change(key: StorageKeys, change: object): Promise<void> {
    await this.#storage.update(key, state => ({ ...state, ...change }));
  }
  async setEVMSettings(change: Partial<EVMSettingsType>): Promise<void> {
    await this.#change(StorageKeys.evmState, change);
  }
  async setEnkryptSettings(
    change: Partial<EnkryptSettingsType>,
  ): Promise<void> {
    await this.#change(StorageKeys.enkryptState, change);
  }
  async setSubstrateSettings(
    change: Partial<SubstrateSettingsType>,
  ): Promise<void> {
    await this.#change(StorageKeys.substrateState, change);
  }
  async setBtcSettings(change: Partial<BtcSettingsType>): Promise<void> {
    await this.#change(StorageKeys.btcState, change);
  }

  async setCurrencySettings(
    change: Partial<CurrencySettingsType>,
  ): Promise<void> {
    await this.#change(StorageKeys.currencyState, change);
  }

  async getCurrencySettings(): Promise<CurrencySettingsType> {
    const state = await this.getStateByKey(StorageKeys.currencyState);
    const settings: CurrencySettingsType = {
      value: 'USD',
    };
    return merge(settings, state);
  }

  async getAllSettings(): Promise<SettingsType> {
    const evmstate = await this.getEVMSettings();
    const substratestate = await this.getSubstrateSettings();
    const btcstate = await this.getBtcSettings();
    const enkryptState = await this.getEnkryptSettings();
    const currencySettingsState = await this.getCurrencySettings();
    return {
      evm: evmstate,
      substrate: substratestate,
      btc: btcstate,
      enkrypt: enkryptState,
      currencySettingsState: currencySettingsState,
      manifestVersion: Browser.runtime.getManifest().manifest_version,
    };
  }
  async getPageSettings(): Promise<PageSettingsType> {
    const { inject } = await this.getEVMSettings();
    const { injectPolkadotjs } = await this.getSubstrateSettings();
    const { injectUnisat } = await this.getBtcSettings();
    return {
      evm: { inject: { disabled: inject.disabled } },
      substrate: { injectPolkadotjs },
      btc: { injectUnisat },
    };
  }
  async getStateByKey(key: string): Promise<any> {
    const state = await this.#storage.get(key);
    if (!state) return {};
    else return state;
  }
}
export default SettingsState;
