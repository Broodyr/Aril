import { describe, it, expect, vi } from "vitest";
import NameResolver from "../src";

// These ask nobody: the services are stand-ins.

const create = () => {
  const resolver = new NameResolver({ ens: { node: "http://localhost:1" } });
  resolver.initDone = Promise.resolve([]);
  return resolver;
};
const ZERO = `0x${"0".repeat(40)}`;
const ADDRESS = "0x9d4969d06411d3b319f7204b71000cf874165bb0";

describe("a registered name", () => {
  it.each([
    [ZERO, null],
    [ADDRESS, ADDRESS],
  ])(".rsk that leads to %s", async (answer, expected) => {
    const resolver = create();
    resolver.rns.resolveAddress = async () => answer;
    expect(await resolver.resolveAddress("someone.rsk", "RSK")).toBe(expected);
  });

  describe("on ENS", () => {
    /** the records of a name, by coin type */
    const withRecords = (records: Record<number, string>) => {
      const resolver = create();
      const getAddress = vi.fn(async () => ADDRESS);
      resolver.ens.ENSProvider = {
        getResolver: async () => ({
          getAddress,
          _fetchBytes: async (selector: string, type: string) => {
            expect(selector).toBe("0xf1cb7e06");
            expect(type).toHaveLength(66);
            return records[Number(type)] ?? "0x";
          },
        }),
      } as any;
      return { resolver, getAddress };
    };
    // raffy.eth's record for Solana, read in December 2026
    const KEY =
      "0x1d0416781af61ff2463d0b0e9c0fb35afad022525e10a13bed346e6c9fd5f040";

    it("gives its Solana and Polkadot addresses", async () => {
      const { resolver } = withRecords({ 501: KEY, 354: KEY });
      expect(await resolver.resolveAddress("a.eth", "SOL")).toBe(
        "2xGSS3f7Ctne635GbD1WPELhCtsDRpVavnBiXb2GZ6a3",
      );
      const dot = await resolver.resolveAddress("a.eth", "DOT");
      expect(dot).toMatch(/^1[1-9A-HJ-NP-Za-km-z]{46,47}$/);
      expect(await resolver.resolveAddress("a.eth", "KSM")).toBe(null);
    });

    it("never gives the Ethereum address for a coin it doesn't know", async () => {
      const { resolver, getAddress } = withRecords({});
      expect(await resolver.resolveAddress("a.eth", "Solana" as any)).toBe(
        null,
      );
      expect(getAddress).not.toHaveBeenCalled();
      expect(await resolver.resolveAddress("a.eth", "ETH")).toBe(ADDRESS);
      expect(getAddress).toHaveBeenCalledWith(60);
    });
  });
});
