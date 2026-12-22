import { Errors } from '@enkryptcom/types';

const { AddressExists, Locked } = Errors.KeyringErrors;
const { WrongPassword } = Errors.OtherErrors;

/** What to tell the user when the background refused to change an account. */
export const accountChangeError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes(AddressExists))
    return 'This account has already been added';
  if (message.includes(WrongPassword)) return 'Invalid extension password';
  if (message.includes(Locked))
    return 'The wallet is locked. Unlock it and try again.';
  return 'Something went wrong. Please try again.';
};
