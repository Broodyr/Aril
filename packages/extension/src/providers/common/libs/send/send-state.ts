import { GasPriceTypes } from '@/providers/common/types';
import { EnteredAmount, parseAmount } from './amount';
import { Lookup } from './lookup';
import { NAME_WAIT, PATIENCE, TERMS_WAIT } from './waits';

export interface SendToken {
  symbol: string;
  decimals: number;
  /** base units, decimal or 0x */
  balance?: string;
}

/** What is about to be sent, as far as it is known. */
export interface SendQuestion<Token> {
  from: string;
  /** null while there is no valid one */
  to: string | null;
  token: Token;
  /** null while there is none that could be sent */
  amount: bigint | 'max' | null;
}

/** What differs from chain to chain. */
export interface SendRules<Token extends SendToken, Terms> {
  /** an account's tokens, the network's coin first */
  loadTokens: (from: string) => Promise<Token[]>;
  tokenId: (token: Token) => string;
  isAddress: (text: string) => boolean;
  /** why something that looks like an address can't be paid, if there is more
   * to say than that it is invalid */
  whyNot?: (text: string) => string | undefined;
  /** the address a name leads to, or null */
  lookUpName?: (name: string) => Promise<string | null>;
  /**
   * What only the network can say about a send: its fee, or the coins it can
   * spend. An answer belongs to the question it was given for.
   */
  loadTerms: (question: SendQuestion<Token>) => Promise<Terms>;
  /** What in a question the terms depend on; by default, all of it. */
  termsKey?: (question: SendQuestion<Token>) => string;
  onTerms?: (terms: Terms) => void;
  /** how long an answer may take */
  patience?: number;
}

export interface Recipient {
  /** what is in the field */
  text: string;
  address: string | null;
  /** the name that led to the address */
  name?: string;
  isLooking: boolean;
  /** why there is no address, once that is certain */
  problem: string;
}

export interface SendView<Token, Terms> {
  from: string;
  recipient: Recipient;
  tokens: Token[];
  /** the network's own coin */
  coin?: Token;
  token?: Token;
  /** as it was entered */
  amountText: string;
  entered: EnteredAmount;
  isMax: boolean;
  tier: GasPriceTypes;
  isLoading: boolean;
  /** why there are no balances */
  loadError: string;
  /** only what was looked up for exactly what is on screen */
  terms?: Terms;
  termsError: string;
  /** there is a recipient and an amount, so the terms are those of a send */
  isComplete: boolean;
}

const keyOf = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? `${v}n` : v));

/**
 * Fork: everything a send depends on, for all chains. A change makes what
 * depends on it unknown until it has been looked up again, and an answer to an
 * older question is dropped (see Lookup), so whatever `view` holds fits
 * together. Free of Vue: the screens get their part in use-send.ts.
 */
export class SendState<Token extends SendToken, Terms> {
  #from = '';
  #to = '';
  #name: string | undefined;
  #tokenId: string | undefined;
  #amount = '';
  #isMax = false;
  #tier: GasPriceTypes;
  #tokens: Lookup<Token[]>;
  #names: Lookup<{ address: string | null }>;
  #terms: Lookup<Terms>;
  #seenTerms: Terms | undefined;

  constructor(
    private rules: SendRules<Token, Terms>,
    private onChange: () => void,
    private start: {
      from: string;
      to?: string;
      /** the token Send was opened for; without one, the network's coin */
      tokenId?: string;
      isMax?: boolean;
      tier?: GasPriceTypes;
    },
  ) {
    const lookup = <A>(wait?: number) =>
      new Lookup<A>({
        wait,
        patience: rules.patience ?? PATIENCE,
        onChange: () => this.#update(),
      });
    this.#tokens = lookup<Token[]>();
    this.#names = lookup<{ address: string | null }>(NAME_WAIT);
    this.#terms = lookup<Terms>(TERMS_WAIT);
    this.#tier = start.tier ?? GasPriceTypes.REGULAR;
    this.#to = start.to ?? '';
    this.#tokenId = start.tokenId;
    this.#isMax = !!start.isMax;
    this.#from = start.from;
    this.#loadTokens();
  }

  /** Clears Max: "everything" would be another account's everything. The token
   * goes back to the one Send was opened for. */
  setFrom(from: string): void {
    if (from === this.#from) return;
    this.#from = from;
    this.#isMax = false;
    if (this.#tokenId !== this.start.tokenId) this.#amount = '';
    this.#tokenId = this.start.tokenId;
    this.#loadTokens();
  }

  setToken(token: Token): void {
    const id = this.rules.tokenId(token);
    if (id === this.#idOfToken()) return;
    this.#tokenId = id;
    this.#isMax = false;
    this.#amount = '';
    this.#update();
  }

  setAmount(text: string): void {
    this.#isMax = false;
    this.#amount = text;
    this.#update();
  }

  setMax(): void {
    this.#isMax = true;
    this.#amount = '';
    this.#update();
  }

  setTier(tier: GasPriceTypes): void {
    this.#tier = tier;
    this.#update();
  }

  /** An address, or a name to look up. */
  setRecipient(text: string): void {
    const entered = text.trim();
    this.#to = this.rules.isAddress(entered) ? entered : text;
    this.#name = undefined;
    this.#lookUpName();
    this.#update();
  }

  /** Try again: the balances, or the terms if only they are missing. */
  retry(): void {
    if (this.view().loadError) this.#tokens.again();
    else if (this.#terms.error) this.#terms.again();
  }

  changeTerms(edit: (terms: Terms) => Terms): void {
    this.#terms.change(edit);
  }

  /** The terms are out of date although nothing on screen has changed. */
  reloadTerms(): void {
    this.#terms.again();
  }

  stop(): void {
    this.#tokens.stop();
    this.#names.stop();
    this.#terms.stop();
  }

  #loadTokens(): void {
    const from = this.#from;
    this.#tokens.ask(from, () => this.rules.loadTokens(from));
  }

  #lookUpName(): void {
    const name = this.#to.trim();
    const { lookUpName, isAddress } = this.rules;
    // names have a dot, and no address has one
    if (!lookUpName || !name.includes('.') || isAddress(name))
      return this.#names.ask(undefined);
    this.#names.ask(name, async () => ({ address: await lookUpName(name) }));
  }

  /** A name's answer takes its place in the field, with the name beside it. */
  #applyName(): void {
    const address = this.#names.value?.address;
    if (!address || !this.rules.isAddress(address)) return;
    this.#name = this.#to.trim();
    this.#to = address;
    this.#names.ask(undefined);
  }

  #recipient(): Recipient {
    const text = this.#to;
    const entered = text.trim();
    const isLooking = this.#names.isWaiting;
    const address = entered && this.rules.isAddress(entered) ? entered : null;
    return {
      text,
      address,
      name: this.#name,
      isLooking,
      problem:
        !entered || address || isLooking
          ? ''
          : (this.rules.whyNot?.(entered) ??
            (this.#names.value
              ? `No address was found for ${entered}.`
              : 'Invalid to address.')),
    };
  }

  #token(): Token | undefined {
    const tokens = this.#tokens.value;
    if (this.#tokenId === undefined) return tokens?.[0];
    return tokens?.find(t => this.rules.tokenId(t) === this.#tokenId);
  }
  #idOfToken(): string | undefined {
    const token = this.#token();
    return token && this.rules.tokenId(token);
  }

  #entered(token = this.#token()): EnteredAmount {
    return token ? parseAmount(this.#amount, token) : { error: '' };
  }

  #question(): SendQuestion<Token> | undefined {
    const token = this.#token();
    if (!token) return undefined;
    const { base } = this.#entered(token);
    const isSendable =
      base !== undefined && base > 0n && base <= BigInt(token.balance ?? 0);
    return {
      from: this.#from,
      to: this.#recipient().address,
      token,
      amount: this.#isMax ? 'max' : isSendable ? base : null,
    };
  }

  #update(): void {
    this.#applyName();
    const question = this.#question();
    if (!question) this.#terms.ask(undefined);
    else {
      const { termsKey, tokenId, loadTerms } = this.rules;
      const key =
        termsKey?.(question) ??
        keyOf({ ...question, token: tokenId(question.token) });
      this.#terms.ask(key, () => loadTerms(question));
    }
    const terms = this.#terms.value;
    if (terms !== this.#seenTerms) {
      this.#seenTerms = terms;
      if (terms !== undefined) this.rules.onTerms?.(terms);
    }
    this.onChange();
  }

  view(): SendView<Token, Terms> {
    const token = this.#token();
    const tokens = this.#tokens.value ?? [];
    const question = this.#question();
    return {
      from: this.#from,
      recipient: this.#recipient(),
      tokens,
      coin: tokens[0],
      token,
      amountText: this.#amount,
      entered: this.#entered(token),
      isMax: this.#isMax,
      tier: this.#tier,
      isLoading: this.#tokens.isWaiting,
      loadError:
        this.#tokens.error ||
        (this.#tokens.value && !token
          ? 'This token is missing from the answer'
          : ''),
      terms: this.#terms.value,
      termsError: this.#terms.error,
      isComplete: !!question?.to && question.amount !== null,
    };
  }
}
