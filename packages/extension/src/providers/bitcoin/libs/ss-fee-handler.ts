import { GasPriceTypes } from '@/providers/common/types';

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
const SSFeeHandler = async (
  url: string,
): Promise<Record<GasPriceTypes, number>> => {
  return fetch(url)
    .then(res => res.json())
    .then((json: FeeType) => {
      if (json.fast.satsPerKiloByte < 0)
        json.fast.satsPerKiloByte = json.average.satsPerKiloByte;
      if (json.average.satsPerKiloByte < 0)
        json.average.satsPerKiloByte = json.slow.satsPerKiloByte;
      const rates = {
        [GasPriceTypes.FASTEST]:
          Math.ceil(json.fast.satsPerKiloByte / 1024) + 20,
        [GasPriceTypes.FAST]: Math.ceil(json.fast.satsPerKiloByte / 1024) + 12,
        [GasPriceTypes.REGULAR]:
          Math.ceil(json.average.satsPerKiloByte / 1024) + 10,
        [GasPriceTypes.ECONOMY]: Math.ceil(json.slow.satsPerKiloByte / 1024),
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
