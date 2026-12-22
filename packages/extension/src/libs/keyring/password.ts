/** The one place that says which characters of a typed password count: spaces
 * around it never do. The keyring applies it to every password it is given. */
export const normalizePassword = (password: string): string => password.trim();
