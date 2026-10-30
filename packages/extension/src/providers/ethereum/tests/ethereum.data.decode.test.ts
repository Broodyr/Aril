import { describe, it, expect } from 'vitest';
import DataDecode from '../libs/transaction/data-decoder';
import { toBN } from 'web3-utils';
import { numberToHex } from 'web3-utils';
describe('Test Ethereum data decoding', () => {
  it('should decode correct token transfer info', async () => {
    const dataDecoder = new DataDecode({
      data: '0xa9059cbb00000000000000000000000092eefc435008af9dfc428e9f84c2a6c0fd385e8f0000000000000000000000000000000000000000000000000000000017442ab1',
      value: '0x0',
    });
    expect(dataDecoder.functionSig).to.eq('0xa9059cbb');
    expect(dataDecoder.decode().decoded).to.eq(true);
    expect(dataDecoder.decode().isToken).to.eq(true);
    expect(dataDecoder.decode().values[0]).to.eq(
      '0x92eefc435008af9dfc428e9f84c2a6c0fd385e8f',
    );
    expect(dataDecoder.decode().values[1]).to.eq(
      numberToHex(toBN('390343345')),
    );
  });
  it('should keep leading zero bytes of decoded addresses', async () => {
    const dataDecoder = new DataDecode({
      data: '0x095ea7b30000000000000000000000000000ab12cd34ef56ab12cd34ef56ab12cd34ef560000000000000000000000000000000000000000000000000000000000000064',
      value: '0x0',
    });
    expect(dataDecoder.decode().values[0]).to.eq(
      '0x0000ab12cd34ef56ab12cd34ef56ab12cd34ef56',
    );
    expect(dataDecoder.decode().values[1]).to.eq('0x64');
  });
  it('should not decode unknown data', async () => {
    const dataDecoder = new DataDecode({
      data: '0xa9058cbb0000000000',
      value: '0x0',
    });
    expect(dataDecoder.functionSig).to.eq('0xa9058cbb');
    expect(dataDecoder.decode().decoded).to.eq(false);
    expect(dataDecoder.decode().isToken).to.eq(false);
  });
});
