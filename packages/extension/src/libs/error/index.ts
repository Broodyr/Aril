import { ErrorCodes, JSONError } from '@/providers/ethereum/types';
import { ProviderError } from '@enkryptcom/types';
const errors: Record<number, any> = {
  4001: {
    name: 'User Rejected Request',
    description: 'The user rejected the request.',
  },
  4100: {
    name: 'Unauthorized',
    description:
      'The requested method and/or account has not been authorized by the user.',
  },
  4200: {
    name: 'Unsupported Method',
    description: 'The Provider does not support the requested method.',
  },
  4900: {
    name: 'Disconnected',
    description: 'The Provider is disconnected from all chains.',
  },
  4901: {
    name: 'Chain Disconnected',
    description: 'The Provider is not connected to the requested chain.',
  },
  4902: {
    name: 'Unrecognized Chain',
    description: 'The wallet does not have the requested chain.',
  },
};

export const getCustomError = (msg: string, code = 8546): ProviderError => {
  const ret: ProviderError = {
    code,
    message: `${code}: ${msg}`,
  };
  return ret;
};
export const getError = (code: ErrorCodes, data?: unknown): ProviderError => {
  if (!errors[code]) throw new Error('Error code is invalid');
  const ret: ProviderError = {
    code,
    message: `${errors[code].name}: ${errors[code].description}`,
  };
  if (data) ret.data = data;
  return ret;
};

export const getJSONError = (code: ErrorCodes, data?: unknown): JSONError => {
  return {
    error: getError(code, data),
  };
};

/** Fork: whatever was thrown, as an error a site can be given: the code,
 * message and data of a wallet or node error, else an internal error. */
export const toProviderError = (thrown: unknown): ProviderError => {
  const nested = (thrown as { error?: unknown } | null)?.error;
  const cause = (nested || thrown) as Partial<ProviderError> | string | null;
  const { code, message, data }: Partial<ProviderError> =
    typeof cause === 'object' && cause ? cause : { message: cause ?? '' };
  const ret: ProviderError = {
    // a DOMException's code is a number too, but not one of these
    code:
      code && Number.isInteger(code) && !(cause instanceof DOMException)
        ? code
        : ErrorCodes.internal,
    message:
      typeof message === 'string' && message
        ? message
        : "Internal error: the wallet couldn't answer the request.",
  };
  if (data !== undefined) ret.data = data;
  return ret;
};

/** Fork: what a page's request is rejected with (EIP-1193). */
export class ProviderRpcError extends Error {
  code: number;
  data?: unknown;
  constructor(thrown: unknown) {
    const { code, message, data } = toProviderError(thrown);
    super(message);
    this.name = 'ProviderRpcError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

/** What to tell the user of something that was thrown. */
export const errorText = (e: unknown): string => {
  const { message, error } = (e ?? {}) as { message?: unknown; error?: any };
  const text = message ?? error?.message ?? error ?? e;
  return typeof text === 'string' && text ? text : 'Something went wrong';
};
