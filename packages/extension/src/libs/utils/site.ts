/** The site a page belongs to, by which approvals are kept: scheme, host and
 * port. Empty for a page without one, such as a local file. */
export const toOrigin = (url: string | undefined): string => {
  if (!url || !URL.canParse(url)) return '';
  const { protocol, origin } = new URL(url);
  return protocol === 'https:' || protocol === 'http:' ? origin : '';
};

/** An origin as people know it: the scheme and port only if they are unusual. */
export const siteName = (origin: string): string =>
  origin.replace(/^https:\/\//, '');
