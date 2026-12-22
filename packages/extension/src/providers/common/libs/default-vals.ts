import { GasPriceTypes } from '../types';

const defaultGasCostVals = {
  [GasPriceTypes.ECONOMY]: {
    nativeValue: '0',
    fiatValue: undefined,
    nativeSymbol: '~',
    fiatSymbol: 'USD',
  },
  [GasPriceTypes.REGULAR]: {
    nativeValue: '0',
    fiatValue: undefined,
    nativeSymbol: '~',
    fiatSymbol: 'USD',
  },
  [GasPriceTypes.FAST]: {
    nativeValue: '0',
    fiatValue: undefined,
    nativeSymbol: '~',
    fiatSymbol: 'USD',
  },
  [GasPriceTypes.FASTEST]: {
    nativeValue: '0',
    fiatValue: undefined,
    nativeSymbol: '~',
    fiatSymbol: 'USD',
  },
};
export { defaultGasCostVals };
