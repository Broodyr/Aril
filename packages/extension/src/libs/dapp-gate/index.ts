import {
  EnkryptAccount,
  MiddlewareFunction,
  ProviderError,
} from '@enkryptcom/types';
import { getError, toProviderError } from '@/libs/error';
import type PublicKeyRing from '@/libs/keyring/public-keyring';
import { WindowPromise } from '@/libs/window-promise';
import { ErrorCodes } from '@/providers/ethereum/types';
import { BaseNetwork } from '@/types/base-network';
import { ProviderRequestOptions, ProviderRPCRequest } from '@/types/provider';

// Fork: the one gate every dApp request passes through. A method declares what
// a site must have before it runs, how to read its parameters and which
// account it names; the gate checks all of that, and always answers.

/** The parts of a provider the gate uses. */
export interface GatedProvider {
  namespace: string;
  KeyRing: PublicKeyRing;
  /** the network of the tab's site; Polkadot has none */
  network?: BaseNetwork;
  getUIPath(page: string): string;
}
type NetworkOf<P extends GatedProvider> = P['network'];

/** Which sites are connected, and to what, for one provider. */
export interface SiteAccess<P extends GatedProvider> {
  isConnected(
    provider: P,
    origin: string,
    network: NetworkOf<P>,
  ): Promise<boolean>;
  /** The wallet's accounts approved for the site on this network, the one in
   * use first. Only accounts that can sign on the network. */
  getAccounts(
    provider: P,
    origin: string,
    network: NetworkOf<P>,
  ): Promise<EnkryptAccount[]>;
  /** Whether a site calls this account by this address. */
  isNamed(
    account: EnkryptAccount,
    address: string,
    network: NetworkOf<P>,
  ): boolean;
}

export interface GateContext<P extends GatedProvider, Params> {
  provider: P;
  method: string;
  params: Params;
  site: ProviderRequestOptions;
  /** the network when the request came in; the provider's can change while a
   * popup is open */
  network: NetworkOf<P>;
  isConnected: () => Promise<boolean>;
  /** the site's approved accounts as of now */
  getAccounts: () => Promise<EnkryptAccount[]>;
  /** whether the page that asked has gone meanwhile */
  isGone: () => boolean;
  /** Opens a popup; throws its error, the user's refusal included. */
  popup: (
    route: { path: string },
    params: unknown[],
    options?: { unlock: boolean },
  ) => Promise<any>;
}

/** Returned by a method that leaves the request to the network's node. */
export const FORWARD = Symbol('forward to node');

interface MethodBase<Params> {
  names: readonly string[];
  /** Reads the parameters a page sent; throws if they can't be used. */
  parse: (params: unknown, method: string) => Params;
}
/** Any page may ask, or only a connected site. */
type SiteNeed = 'nothing' | 'site';
export interface SiteMethod<
  P extends GatedProvider,
  Params,
> extends MethodBase<Params> {
  /** a function when it depends on what is asked */
  needs: SiteNeed | ((params: Params) => Promise<SiteNeed>);
  run: (context: GateContext<P, Params>) => unknown;
}
/** Only a site that was given the account the request names. */
interface AccountMethod<
  P extends GatedProvider,
  Params,
> extends MethodBase<Params> {
  needs: 'account';
  /** `current`: the request names none, so the one the site uses */
  account: 'current' | ((params: Params) => string);
  run: (
    context: GateContext<P, Params> & { account: EnkryptAccount },
  ) => unknown;
}
export type DappMethod<P extends GatedProvider, Params = any> =
  SiteMethod<P, Params> | AccountMethod<P, Params>;

export const unauthorized = () => getError(ErrorCodes.unauthorized);

export const invalidParams = (
  method: string,
  reason: unknown,
): ProviderError => ({
  code: ErrorCodes.invalidParams,
  message: `${method}: invalid params (${(reason as Error)?.message ?? reason})`,
});

const checkDeclaration = (entry: DappMethod<any>): void => {
  const { names, needs, parse, run } = entry;
  const isDeclared =
    ['nothing', 'site', 'account'].includes(needs as string) ||
    typeof needs === 'function';
  const namesAccount =
    needs !== 'account' ||
    entry.account === 'current' ||
    typeof entry.account === 'function';
  if (!names?.length || !isDeclared || !namesAccount || !parse || !run)
    throw new Error(`dapp-gate: ${names} doesn't declare what it needs`);
};

/** The middleware that handles a provider's own methods. Anything else goes
 * on to the node. */
export const createGate = <P extends GatedProvider>(
  provider: P,
  methods: readonly DappMethod<P>[],
  access: SiteAccess<P>,
): MiddlewareFunction => {
  const byName = new Map<string, DappMethod<P>>();
  methods.forEach(entry => {
    checkDeclaration(entry);
    entry.names.forEach(name => {
      if (byName.has(name)) throw new Error(`dapp-gate: ${name} exists twice`);
      byName.set(name, entry);
    });
  });

  const handle = async (
    entry: DappMethod<P>,
    request: ProviderRPCRequest,
  ): Promise<unknown> => {
    const { method } = request;
    const { network } = provider;
    const site = request.options ?? {
      url: '',
      origin: '',
      site: '',
      faviconURL: '',
      title: '',
      tabId: 0,
    };
    // A page without an origin (a local file) can't be told from another, so
    // it is never connected.
    const { origin } = site;
    const isConnected = async () =>
      !!origin && (await access.isConnected(provider, origin, network));
    const getAccounts = async () =>
      origin ? await access.getAccounts(provider, origin, network) : [];

    let params: unknown;
    try {
      params = entry.parse(request.params, method);
    } catch (e) {
      throw invalidParams(method, e);
    }
    const context: GateContext<P, unknown> = {
      provider,
      method,
      params,
      site,
      network,
      isConnected,
      getAccounts,
      isGone: () => !!request.signal?.aborted,
      popup: async (route, popupParams, { unlock } = { unlock: true }) => {
        const { error, result } = await new WindowPromise().getResponse(
          provider.getUIPath(route.path),
          JSON.stringify({ method, options: site, params: popupParams }),
          unlock,
          request.signal,
        );
        if (error) throw error;
        return JSON.parse(result as string);
      },
    };

    if (entry.needs === 'account') {
      const accounts = await getAccounts();
      const { account: named } = entry;
      const account =
        named === 'current'
          ? accounts[0]
          : accounts.find(a => access.isNamed(a, named(params), network));
      if (!account) throw unauthorized();
      return entry.run({ ...context, account });
    }
    const needs =
      typeof entry.needs === 'function'
        ? await entry.needs(params)
        : entry.needs;
    if (needs !== 'nothing' && !(await isConnected())) throw unauthorized();
    return entry.run(context);
  };

  return (request, res, next) => {
    const entry = byName.get(request.method);
    if (!entry) return next();
    handle(entry, request).then(
      result => (result === FORWARD ? next() : res(null, result)),
      e => res(toProviderError(e)),
    );
  };
};
