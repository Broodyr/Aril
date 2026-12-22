/** When something in seconds since 1970 is over, in words. */
export const formatDeadline = (seconds: bigint): string => {
  // later than any date a person would mean
  if (seconds > 32503680000n) return 'Never';
  const date = new Date(Number(seconds) * 1000);
  const text = date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return date.getTime() < Date.now() ? `${text} (already past)` : text;
};
