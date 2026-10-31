import { GasPriceTypes } from '@/providers/common/types';

// Fork: fee rates (sat/vB) from mempool.space. Upstream used bitcoiner.live and
// fell back to fixed 5-25 sat/vB when it failed, which silently overpays on a
// quiet network. Now a failed fetch throws, and the send screen refuses to
// build a transaction until rates load or a custom rate is entered.

/** Rough confirmation times for each tier, shown in the fee picker. */
export const BTCFeeETAs: Record<GasPriceTypes, string> = {
  [GasPriceTypes.FASTEST]: '~10 mins',
  [GasPriceTypes.FAST]: '~30 mins',
  [GasPriceTypes.REGULAR]: '~1 hour',
  [GasPriceTypes.ECONOMY]: 'hours',
};

export const mempoolFeeHandler =
  (apiBase: string) => async (): Promise<Record<GasPriceTypes, number>> => {
    const res = await fetch(`${apiBase}/v1/fees/recommended`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`fee rates unavailable (HTTP ${res.status})`);
    const json = await res.json();
    const rates = {
      [GasPriceTypes.FASTEST]: Number(json.fastestFee),
      [GasPriceTypes.FAST]: Number(json.halfHourFee),
      [GasPriceTypes.REGULAR]: Number(json.hourFee),
      [GasPriceTypes.ECONOMY]: Number(json.economyFee),
    };
    if (Object.values(rates).some(r => !Number.isFinite(r) || r <= 0)) {
      throw new Error('fee rates unavailable (bad response)');
    }
    return rates;
  };

const BTCFeeHandler = mempoolFeeHandler('https://mempool.space/api');

export default BTCFeeHandler;
