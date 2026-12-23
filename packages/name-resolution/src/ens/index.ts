import { ethers, utils } from "ethers";
import { coinNameToTypeMap } from "@ensdomains/address-encoder";
import { dot, ksm, sol } from "@ensdomains/address-encoder/coins";
import { BaseResolver, CoinType } from "../types";
import { ENSOptions } from "./types";
import { getTLD } from "../utils";

/** Fork: coins ethers can't read the address of; it throws for them. */
const coders = [dot, ksm, sol];
/** ENSIP-9: addr(bytes32 node, uint256 coinType) */
const ADDR_OF_COIN = "0xf1cb7e06";

class ENSResolver implements BaseResolver {
  options: ENSOptions;

  name: string;

  ENSProvider: ethers.providers.JsonRpcProvider;

  constructor(options: ENSOptions) {
    this.options = options;
    this.name = "ens";
  }

  public async init(): Promise<void> {
    this.ENSProvider = new ethers.providers.JsonRpcProvider({
      url: this.options.node,
      headers: {
        "user-agent": "enkrypt/name-resolver",
      },
    });
  }

  public async resolveReverseName(address: string): Promise<string | null> {
    const nameAddress = await this.ENSProvider.lookupAddress(address);
    if (nameAddress) return nameAddress;
    return null;
  }

  public async resolveAddress(
    name: string,
    coin: CoinType = "ETH",
  ): Promise<string | null> {
    // Fork: without a type ethers answers with the Ethereum address
    const type = coinNameToTypeMap[coin.toLowerCase()];
    if (type === undefined) return null;
    const resolver = await this.ENSProvider.getResolver(name);
    const coder = coders.find(({ coinType }) => coinType === type);
    if (resolver && coder) {
      const record = await resolver._fetchBytes(
        ADDR_OF_COIN,
        utils.hexZeroPad(utils.hexlify(type), 32),
      );
      if (!record || record === "0x") return null;
      return coder.encode(utils.arrayify(record));
    }
    if (resolver) {
      return resolver.getAddress(type).then((address) => {
        if (address) return address;
        return null;
      });
    }
    return null;
  }

  // eslint-disable-next-line class-methods-use-this
  public isSupportedName(name: string): boolean {
    return getTLD(name).length > 2;
  }
}

export default ENSResolver;
