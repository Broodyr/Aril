import { computed, ref, shallowRef } from 'vue';
import { getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';

const TIMEOUT = 45_000;

export const errorText = (e: unknown): string => {
  const { message, error } = (e ?? {}) as { message?: unknown; error?: any };
  const text = message ?? error?.message ?? error ?? e;
  return typeof text === 'string' && text ? text : 'Something went wrong';
};

/**
 * Fork: the loading half of an approval popup. There is a description or an
 * error, never both, and only a description can be signed.
 */
export const useDescription = <T>(
  load: () => Promise<T>,
  timeout = TIMEOUT,
) => {
  const description = shallowRef<T>();
  const loadError = ref('');
  let latest = 0;

  const reload = async (): Promise<void> => {
    const run = ++latest;
    description.value = undefined;
    loadError.value = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const loaded = await Promise.race([
        load(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The network took too long to answer')),
            timeout,
          );
        }),
      ]);
      if (run === latest) description.value = loaded;
    } catch (e) {
      console.error(e);
      if (run === latest) loadError.value = errorText(e);
    } finally {
      clearTimeout(timer);
    }
  };

  /** Replaces what is shown; anything still loading is dropped. */
  const show = (next: T | undefined, error = ''): void => {
    latest++;
    description.value = next;
    loadError.value = error;
  };

  return {
    show,
    fail: (e: unknown) => show(undefined, errorText(e)),
    description,
    loadError,
    isLoading: computed(() => !description.value && !loadError.value),
    reload,
    /** What the site is told on Decline: why, if it couldn't be shown. */
    refusal: (): any =>
      loadError.value
        ? new Error(loadError.value)
        : { error: getError(ErrorCodes.userRejected) },
  };
};
