import { GasPriceTypes } from '@/providers/common/types';
import { request } from './request';

interface FeeType {
  fast: {
    satsPerKiloByte: number;
  };
  average: {
    satsPerKiloByte: number;
  };
  slow: {
    satsPerKiloByte: number;
  };
}
// Fork: the node's own estimates. Upstream added a flat 10-20 sat/vB to keep the
// tiers apart, which on Litecoin meant 21 sat/vB when the network wanted 1. The
// tiers can now be equal; on a quiet network they are.
const SSFeeHandler = async (
  url: string,
): Promise<Record<GasPriceTypes, number>> => {
  return request(url)
    .then(res => res.json())
    .then((json: FeeType) => {
      // an estimate the node doesn't have is negative: use the next slower one
      const slow = json.slow.satsPerKiloByte;
      const average =
        json.average.satsPerKiloByte < 0 ? slow : json.average.satsPerKiloByte;
      const fast =
        json.fast.satsPerKiloByte < 0 ? average : json.fast.satsPerKiloByte;
      const rates = {
        [GasPriceTypes.FASTEST]: Math.ceil(fast / 1000),
        [GasPriceTypes.FAST]: Math.ceil(fast / 1000),
        [GasPriceTypes.REGULAR]: Math.ceil(average / 1000),
        [GasPriceTypes.ECONOMY]: Math.ceil(slow / 1000),
      };
      // Fork: a malformed response must not become a zero or NaN fee rate;
      // the send screen shows an error and blocks Send instead.
      if (Object.values(rates).some(r => !Number.isFinite(r) || r <= 0)) {
        throw new Error('fee rates unavailable (bad response)');
      }
      return rates;
    });
};

export default SSFeeHandler;
