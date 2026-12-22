import Browser from 'webextension-polyfill';
import { keepAlive } from '@/libs/background/keep-alive';
import { listen } from '@/libs/messenger/background';
import openOnboard from '@/libs/utils/open-onboard';

// Everything that listens to the browser comes first, before the rest loads.
listen(
  import('@/libs/background').then(({ default: BackgroundHandler }) => {
    const backgroundHandler = new BackgroundHandler();
    backgroundHandler.init();
    return backgroundHandler;
  }),
);
keepAlive();

Browser.runtime.onInstalled.addListener(object => {
  if (object.reason === 'install') {
    openOnboard();
  }
});
