/** Rejects when a lookup isn't done within `ms`. A node that can't be reached
 * may never answer at all, not even with an error. */
export const inTime = <T>(
  lookup: Promise<T>,
  ms: number,
  message: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([lookup, tooLate]).finally(() => clearTimeout(timer));
};
