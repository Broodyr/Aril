import { getCustomError } from '@/libs/error';
import { InternalOnMessageResponse } from '@/types/messenger';

/** The answer to an internal request: what `fn` returns, or why it failed. */
const respond = async (
  fn: () => Promise<unknown>,
): Promise<InternalOnMessageResponse> => {
  try {
    return { result: JSON.stringify((await fn()) ?? true) };
  } catch (e) {
    return { error: getCustomError((e as Error).message) };
  }
};

export default respond;
