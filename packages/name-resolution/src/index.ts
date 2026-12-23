import ENSResolver from "./ens";
import type { CoinType, NameResolverOptions } from "./types";
import UDResolver from "./ud";
import RNSResolver from "./rns";

class NameResolver {
  ens: ENSResolver;

  rns: RNSResolver;

  ud: UDResolver;

  initDone: Promise<void[]>;

  constructor(options: NameResolverOptions) {
    this.ens = new ENSResolver(options.ens);
    this.rns = new RNSResolver();
    this.ud = new UDResolver();
    this.initDone = Promise.all([
      this.ens.init(),
      this.rns.init(),
      this.ud.init(),
    ]);
  }

  public async resolveReverseName(address: string): Promise<string | null> {
    return this.initDone.then(() =>
      Promise.all([
        this.ens.resolveReverseName(address),
        this.rns.resolveReverseName(address),
        this.ud.resolveReverseName(address),
      ]).then((results) => {
        // eslint-disable-next-line no-restricted-syntax
        for (const name of results) {
          if (name !== null) return name;
        }
        return null;
      }),
    );
  }

  public async resolveAddress(
    name: string,
    coin: CoinType = "ETH",
  ): Promise<string | null> {
    await this.initDone;
    const resolver = [this.rns, this.ud, this.ens].find((r) =>
      r.isSupportedName(name),
    );
    const address = await resolver?.resolveAddress(name, coin);
    // Fork: a registered name without an address leads to the zero address
    return !address || /^0x0+$/.test(address) ? null : address;
  }
}
export { ENSResolver, UDResolver, CoinType };
export default NameResolver;
