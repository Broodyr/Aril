import { ProviderRequestOptions } from '@/types/provider';
import { Tabs } from 'webextension-polyfill';
import { siteName, toOrigin } from './site';

/** What the wallet shows and checks about a tab's page. Fork: for a request,
 * `page` is the one that sent it, which the tab may have left since. */
export default (
  tab: Tabs.Tab,
  page: { url: string; origin: string } = {
    url: tab.url || '',
    origin: toOrigin(tab.url),
  },
): ProviderRequestOptions => {
  const isInTab = page.origin === toOrigin(tab.url);
  return {
    origin: page.origin,
    site: siteName(page.origin),
    url: page.url,
    faviconURL: (isInTab && tab.favIconUrl) || '',
    title: (isInTab && tab.title) || '',
    tabId: tab.id || 0,
  };
};
