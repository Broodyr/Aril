import { ProviderRequestOptions } from '@/types/provider';
import { Tabs } from 'webextension-polyfill';
import URL from 'url-parse';

const getDomain = (url?: string): string => (url ? new URL(url).hostname : '');

/** What the wallet shows and checks about a tab's page. Fork: for a request,
 * `url` is the page that sent it, which the tab may have left since. */
export default (
  tab: Tabs.Tab,
  url: string | undefined = tab.url,
): ProviderRequestOptions => {
  const domain = getDomain(url);
  const isInTab = domain === getDomain(tab.url);
  return {
    domain,
    url: url || '',
    faviconURL: (isInTab && tab.favIconUrl) || '',
    title: (isInTab && tab.title) || '',
    tabId: tab.id || 0,
  };
};
