import { BaseToken, SendOptions } from '@/types/base-token';
import { ApiPromise } from '@polkadot/api';
import { SubmittableExtrinsic } from '@polkadot/api/types';
import { ISubmittableResult } from '@polkadot/types/types';

export abstract class SubstrateToken extends BaseToken {
  // Fork: set when `balance` includes funds a send can't move (ORML locks).
  public spendable?: string;

  public abstract send(
    api: ApiPromise,
    to: string,
    amount: string,
    options?: SendOptions,
  ): Promise<SubmittableExtrinsic<'promise', ISubmittableResult>>;
}
