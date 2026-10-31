import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import {
  ACCOUNT_SIZE,
  AccountLayout,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  VersionedTransaction,
  PublicKey,
  Transaction,
  TransactionVersion,
  AddressLookupTableProgram,
  AddressLookupTableAccount,
} from '@solana/web3.js';
import SolanaAPI from '@/providers/solana/libs/api';
import { SolanaNetwork } from '../../types/sol-network';
import { toBN } from 'web3-utils';
import BigNumber from 'bignumber.js';
import { fromBase } from '@enkryptcom/utils';
import MarketData from '@/libs/market-data';

export interface DecodedTxResponseType {
  contract: string;
  decimals: number;
  icon: string;
  /** in base units; can pass 2^53 */
  change: string;
  isNegative: boolean;
  name: string;
  symbol: string;
  USDval: string;
  price: string;
}
const assetFetch = (
  node: string,
  method: string,
  params: any,
): Promise<any> => {
  return fetch(node, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'rpd-op-123',
      method,
      params,
    }),
  }).then(res => res.json());
};

export async function fetchRelevantAddresses(
  solAPI: SolanaAPI,
  lookupTableKeys: PublicKey[],
  relevantIndexes: Set<number>,
): Promise<PublicKey[]> {
  const relevantAddresses: PublicKey[] = [];

  for (const key of lookupTableKeys) {
    const accountInfo = await solAPI.web3.getAccountInfo(key);
    if (
      accountInfo?.data &&
      accountInfo.owner.equals(AddressLookupTableProgram.programId)
    ) {
      try {
        const lookupTableAccount = AddressLookupTableAccount.deserialize(
          accountInfo.data,
        );
        if (lookupTableAccount && lookupTableAccount.addresses) {
          // FIX: awaited for-loop instead of forEach(async …)
          for (
            let index = 0;
            index < lookupTableAccount.addresses.length;
            index++
          ) {
            const address = lookupTableAccount.addresses[index];
            if (!relevantIndexes.has(index)) continue;

            const addressInfo = await solAPI.web3.getAccountInfo(address);
            if (
              (addressInfo?.owner.toBase58() === TOKEN_PROGRAM_ID.toBase58() ||
                addressInfo?.owner.toBase58() ===
                  TOKEN_2022_PROGRAM_ID.toBase58()) &&
              addressInfo.data.length >= ACCOUNT_SIZE
            ) {
              relevantAddresses.push(address);
            }
          }
        }
      } catch {
        console.error('Failed to deserialize address lookup table account');
      }
    }
  }

  return relevantAddresses;
}

const decodeTransaction = async (
  tx: VersionedTransaction | Transaction,
  from: PublicKey,
  network: SolanaNetwork,
  version: TransactionVersion,
) => {
  const solAPI = (await network.api()).api as SolanaAPI;
  const allBalances = await network.getAllTokenInfo(from.toBase58());
  const marketData = new MarketData();
  let accounts: string[] = [];
  if (version !== 'legacy') {
    const relevantIndexes = new Set<number>();

    // Retrieve addresses from the LUTs and the message
    const addressTableLookupKeys = (
      tx as VersionedTransaction
    ).message.addressTableLookups.map(
      lookup => new PublicKey(lookup.accountKey),
    );

    (tx as VersionedTransaction).message.addressTableLookups.forEach(lookup => {
      lookup.writableIndexes.forEach(index => relevantIndexes.add(index));
      lookup.readonlyIndexes.forEach(index => relevantIndexes.add(index));
    });

    const lookupTableAccounts = await fetchRelevantAddresses(
      solAPI,
      addressTableLookupKeys,
      relevantIndexes,
    );

    accounts = [
      ...(tx as VersionedTransaction).message.staticAccountKeys.map(k =>
        k.toBase58(),
      ),
      ...lookupTableAccounts.map(k => k.toBase58()),
    ];
  } else {
    // what simulateTransaction reports for a legacy transaction, in this order
    accounts = (tx as Transaction)
      .compileMessage()
      .nonProgramIds()
      .map(k => k.toBase58());
  }
  const isTokenAccount = (a: { owner: string; data: string[] } | null) =>
    !!a &&
    (a.owner === TOKEN_PROGRAM_ID.toBase58() ||
      a.owner === TOKEN_2022_PROGRAM_ID.toBase58()) &&
    Buffer.from(a.data[0], 'base64').length >= ACCOUNT_SIZE;
  return (
    version !== 'legacy'
      ? solAPI.web3.simulateTransaction(tx as VersionedTransaction, {
          accounts: {
            addresses: accounts,
            encoding: 'base64',
          },
        })
      : solAPI.web3.simulateTransaction(tx as Transaction, undefined, true)
  ).then(async result => {
    if (result.value.err) return null;
    // Fork: upstream read accounts[1], some other account: the SOL row showed
    // that account's balance against yours.
    const simulated = result.value.accounts!;
    const nativeChange = {
      contract: NATIVE_TOKEN_ADDRESS,
      amount: BigInt(simulated[accounts.indexOf(from.toBase58())]?.lamports ?? 0),
    };
    const balanceChanges: { contract: string; amount: bigint }[] = simulated
      .filter(isTokenAccount)
      .map(a => {
        const data = Buffer.from(a!.data[0], 'base64');
        return AccountLayout.decode(data);
      })
      .filter(val => val.owner.toBase58() === from.toBase58())
      .map(val => {
        return {
          contract: val.mint.toBase58(),
          amount: val.amount,
        };
      });
    // Fork: a token account that ends up closed or no longer yours is gone from
    // that list, which hid the whole balance leaving (send it away, then close).
    for (const { contract } of allBalances) {
      if (!contract || contract === NATIVE_TOKEN_ADDRESS) continue;
      const mint = new PublicKey(contract);
      const isGone = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some(program => {
        const index = accounts.indexOf(
          getAssociatedTokenAddressSync(
            mint,
            from,
            undefined,
            program,
          ).toBase58(),
        );
        if (index < 0) return false;
        if (!isTokenAccount(simulated[index])) return true;
        return !AccountLayout.decode(
          Buffer.from(simulated[index]!.data[0], 'base64'),
        ).owner.equals(from);
      });
      if (isGone) balanceChanges.push({ contract, amount: 0n });
    }
    const getTokenInfoPromises = await Promise.all(
      balanceChanges.map(val => {
        return solAPI.getTokenInfo(val.contract).then(info => {
          return {
            ...info,
            ...val,
          };
        });
      }),
    );
    getTokenInfoPromises.unshift({
      amount: nativeChange.amount,
      cgId: network.coingeckoID,
      contract: NATIVE_TOKEN_ADDRESS,
      decimals: network.decimals,
      icon: network.icon,
      name: network.currencyNameLong,
      symbol: network.currencyName,
    });
    const retVal: DecodedTxResponseType[] = [];
    for (const token of getTokenInfoPromises) {
      const res: DecodedTxResponseType = {
        change: '0',
        contract: token.contract,
        decimals: token.decimals,
        icon: token.icon || '',
        isNegative: false,
        name: token.name,
        symbol: token.symbol,
        price: '0',
        USDval: '0',
      };
      const balInfo = allBalances.find(b => b.contract === token.contract);
      if (balInfo) {
        const curBalance = toBN(balInfo.balance);
        const newBalance = toBN(token.amount.toString());
        const diff = newBalance.sub(curBalance);
        res.change = diff.abs().toString();
        res.isNegative = diff.isNeg();
        res.USDval = new BigNumber(balInfo.value)
          .times(fromBase(res.change, res.decimals))
          .toString();
        res.price = balInfo.value;
      } else {
        res.change = token.amount.toString();
        res.isNegative = false;
        if (token.cgId) {
          const val = await marketData.getMarketData([token.cgId]);
          res.USDval = new BigNumber(val[0]!.current_price ?? 0)
            .times(fromBase(res.change, res.decimals))
            .toString();
          res.price = (val[0]!.current_price ?? 0).toString();
        }
      }
      if (token.decimals === 0) {
        const assetDetails = await assetFetch(network.node, 'getAsset', {
          id: token.contract,
        }).catch(() => {
          return null;
        });
        if (assetDetails?.result?.content) {
          res.icon =`https://img.mewapi.io/?image=${assetDetails.result.content.links.image}`;
          res.name = assetDetails.result.content.metadata.name;
          res.symbol = assetDetails.result.content.metadata.symbol;
        }
      }
      retVal.push(res);
    }
    retVal.sort((a, b) => Number(b.isNegative) - Number(a.isNegative));
    return retVal;
  });
};

export default decodeTransaction;
