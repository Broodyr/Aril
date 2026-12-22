import BackgroundHandler from '@/libs/background';
import { keepAlive } from '@/libs/background/keep-alive';
import { listen } from '@/libs/messenger/background';
import Browser from 'webextension-polyfill';
import openOnboard from '@/libs/utils/open-onboard';

const backgroundHandler = new BackgroundHandler();
listen(Promise.resolve(backgroundHandler));
keepAlive();
backgroundHandler.init();

Browser.runtime.onInstalled.addListener(object => {
  if (object.reason === 'install') {
    openOnboard();
  }
});

if (__IS_OPERA__) {
  Browser.scripting.registerContentScripts([
    {
      id: 'inject-script',
      js: ['scripts/inject.js'],
      persistAcrossSessions: false,
      matches: ['http://*/*', 'https://*/*'],
      runAt: 'document_start',
      world: 'MAIN',
    } as any,
  ]);
}
