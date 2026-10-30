import BrowserStorage from '../common/browser-storage';
import { InternalStorageNamespace } from '@/types/provider';
import { IState, StorageKeys } from './types';

const POPUP_TIME = 2592000000; // 30 days

export default class RateState {
  private storage: BrowserStorage;

  constructor() {
    this.storage = new BrowserStorage(InternalStorageNamespace.rateState);
  }

  // Fork: the "Rate Enkrypt" popup is always off.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async showPopup(_immediate: boolean = false): Promise<boolean> {
    return false;
  }

  async resetPopupTimer(): Promise<void> {
    const state: IState | undefined = await this.storage.get(
      StorageKeys.rateInfo,
    );

    const now = Date.now();
    const popupTime = now + POPUP_TIME;

    if (state) {
      state.popupTime = popupTime;
      await this.storage.set(StorageKeys.rateInfo, state);
    } else {
      const newState: IState = {
        alreadyRated: false,
        popupTime,
        askedAfterActivity: false,
      };

      await this.storage.set(StorageKeys.rateInfo, newState);
    }
  }

  async setRated(): Promise<void> {
    const state: IState | undefined = await this.storage.get(
      StorageKeys.rateInfo,
    );
    const newState: IState = {
      alreadyRated: true,
      popupTime: 0,
      askedAfterActivity: state?.askedAfterActivity || true,
    };

    await this.storage.set(StorageKeys.rateInfo, newState);
  }
}
