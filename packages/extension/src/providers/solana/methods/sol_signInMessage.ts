import { getCustomError, getError } from '@/libs/error';
import { MiddlewareFunction } from '@enkryptcom/types';
import { ErrorCodes } from '@/providers/ethereum/types';
import SolanaProvider from '..';
import { WindowPromise } from '@/libs/window-promise';
import { ProviderRPCRequest } from '@/types/provider';
import AccountState from '../libs/accounts-state';
import { getSolanaAccount } from '../libs/utils';
import { SolSignInResponse } from '../ui/types';

const HEX_MESSAGE = /^(0x)?([0-9a-f]{2})*$/i;

/** The address the site asks for, if any; throws on malformed parameters. */
const getRequestedAddress = (
  method: string,
  param: string,
): string | undefined => {
  const request = JSON.parse(param);
  if (typeof request !== 'object') throw new Error('request');
  const { address, message } = request;
  if (address && typeof address !== 'string') throw new Error('address');
  if (method === 'sol_signMessage') {
    if (!address) throw new Error('address');
    if (typeof message !== 'string' || !HEX_MESSAGE.test(message))
      throw new Error('message');
  }
  return address || undefined;
};

const method: MiddlewareFunction = async function (
  this: SolanaProvider,
  payload: ProviderRPCRequest,
  res,
  next,
): Promise<void> {
  if (
    payload.method !== 'sol_signInMessage' &&
    payload.method !== 'sol_signMessage'
  )
    return next();
  let address: string | undefined;
  try {
    address = getRequestedAddress(payload.method, payload.params![0]);
  } catch {
    return res(getCustomError(`${payload.method}: invalid params`));
  }
  try {
    const domain = payload.options?.domain;
    const accountsState = new AccountState();
    const account = await getSolanaAccount(this.KeyRing, this.network, address);
    // A site can ask to sign in before it is connected, but signs messages
    // only with an account it is connected to.
    const isAllowed =
      !!account &&
      (payload.method === 'sol_signInMessage' ||
        (!!domain &&
          (await accountsState.getApprovedAddresses(domain)).includes(
            account.address,
          )));
    if (!isAllowed) return res(getError(ErrorCodes.unauthorized));
    const { error, result } = await new WindowPromise().getResponse(
      this.getUIPath(this.UIRoutes.solSign.path),
      JSON.stringify({
        ...payload,
        params: [payload.method, payload.params![0], this.network.name],
      }),
      true,
    );
    if (error) return res(error);
    const response = JSON.parse(result as string) as SolSignInResponse;
    // Signing in connects the site: wallet-standard hands it the account, and
    // it goes on to sign messages with it.
    if (payload.method === 'sol_signInMessage' && domain)
      await accountsState.addApprovedAddress(response.pubkey, domain);
    res(null, response);
  } catch (e) {
    res(getCustomError(`${payload.method}: ${(e as Error).message}`));
  }
};
export default method;
