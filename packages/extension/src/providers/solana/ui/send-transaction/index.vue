<template>
  <div class="container">
    <!-- Loading State -->
    <div v-if="isLoadingAssets" class="send-transaction__loading">
      <div class="send-transaction__loading-content">
        <div class="send-transaction__loading-spinner"></div>
        <p class="send-transaction__loading-text">Loading...</p>
      </div>
    </div>

    <div v-if="!!selected && !isLoadingAssets" class="send-transaction">
      <send-header
        :is-send-token="isSendToken"
        :is-nft-available="false"
        @close="close"
        @toggle-type="toggleSelector"
      />

      <send-address-input
        ref="addressInputFrom"
        :from="true"
        :value="addressFrom"
        :network="network"
        :disable-direct-input="true"
        @click="toggleSelectContactFrom(true)"
        @update:input-address="inputAddressFrom"
        @toggle:show-contacts="toggleSelectContactFrom"
      />

      <send-from-contacts-list
        :show-accounts="isOpenSelectContactFrom"
        :account-info="accountInfo"
        :address="addressFrom"
        :network="network"
        @selected:account="selectAccountFrom"
        @close="toggleSelectContactFrom"
      />

      <send-address-input
        ref="addressInputTo"
        :value="addressTo"
        :network="network"
        @update:input-address="inputAddressTo"
        @toggle:show-contacts="toggleSelectContactTo"
      />

      <send-contacts-list
        :show-accounts="isOpenSelectContactTo"
        :account-info="accountInfo"
        :address="addressTo"
        :network="network"
        @selected:account="selectAccountTo"
        @update:paste-from-clipboard="
          () => {
            addressInputTo.pasteFromClipboard();
            toggleSelectContactTo(false);
          }
        "
        @close="toggleSelectContactTo"
      />

      <send-token-select
        v-if="isSendToken"
        :token="selectedAsset"
        @update:toggle-token-select="toggleSelectToken"
      />

      <assets-select-list
        v-model="isOpenSelectToken"
        :is-send="true"
        :assets="accountAssets"
        :is-loading="isLoadingAssets"
        @update:select-asset="selectToken"
      />

      <send-nft-select
        v-if="!isSendToken"
        :item="selectedNft"
        :is-sending-disabled="isInputsValid && !isEstimateValid"
        @toggle-select="toggleSelectNft"
      />

      <nft-select-list
        v-if="!isSendToken"
        v-model="isOpenSelectNft"
        :address="addressFrom"
        :network="network"
        :selected-nft="tokenParamData"
        @select-nft="selectNFT"
      />

      <send-input-amount
        v-if="isSendToken"
        :amount="amount"
        :show-max="true"
        :fiat-value="selectedAsset.price"
        :has-enough-balance="hasEnoughBalance"
        @update:input-amount="inputAmount"
        @update:input-set-max="setMaxValue"
      />

      <send-fee-select
        :selected="selectedFee"
        :fee="gasCostValues[selectedFee]"
      />

      <send-alert v-show="errorMsg" :error-msg="errorMsg" />

      <div class="send-transaction__buttons">
        <div class="send-transaction__buttons-cancel">
          <base-button title="Cancel" :click="close" :no-background="true" />
        </div>
        <div class="send-transaction__buttons-send">
          <base-button
            :title="sendButtonTitle"
            :click="sendAction"
            :disabled="!isValidSend"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, PropType, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { debounce } from 'lodash';
import SendHeader from '@/providers/common/ui/send-transaction/send-header.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import NftSelectList from '@/providers/common/ui/send-transaction/nft-select-list/index.vue';
import SendTokenSelect from './components/send-token-select.vue';
import SendAlert from './components/send-alert.vue';
import SendNftSelect from '@/providers/common/ui/send-transaction/send-nft-select.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from './components/send-fee-select.vue';
import BaseButton from '@action/components/base-button/index.vue';
import { NFTItemWithCollectionName, NFTItem, NFTType } from '@/types/nft';
import { AccountsHeaderData } from '@action/types/account';
import { numberToHex, toBN } from 'web3-utils';
import { GasPriceTypes, GasFeeType } from '@/providers/common/types';
import { SolanaNetwork, getAddress } from '../../types/sol-network';
import { SOLToken } from '../../types/sol-token';
import BigNumber from 'bignumber.js';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { fromBase, toBase, isValidDecimals } from '@enkryptcom/utils';
import { VerifyTransactionParams, SendTransactionDataType } from '../types';
import {
  formatFloatingPointValue,
  isNumericPositive,
} from '@/libs/utils/number-formatter';
import { routes as RouterNames } from '@/ui/action/router';
import getUiPath from '@/libs/utils/get-ui-path';
import Browser from 'webextension-polyfill';
import { ProviderName } from '@/types/provider';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { GenericNameResolver, CoinType } from '@/libs/name-resolver';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import {
  getAssetWithProof,
  transfer,
  mplBubblegum,
} from '@metaplex-foundation/mpl-bubblegum';
import {
  Transaction as SolTransaction,
  SystemProgram,
  PublicKey,
  ComputeBudgetProgram,
} from '@solana/web3.js';
import {
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountInstruction,
  ACCOUNT_SIZE,
  TokenAccountNotFoundError,
  TokenInvalidAccountOwnerError,
} from '@solana/spl-token';
import getPriorityFees from '../libs/get-priority-fees';
import {
  NATIVE_TRANSFER_COMPUTE_LIMIT,
  breaksRent,
} from '../../libs/send-rules';
import bs58 from 'bs58';
import SolanaAPI from '@/providers/solana/libs/api';
import RecentlySentAddressesState from '@/libs/recently-sent-addresses';
import { parseCurrency } from '@/ui/action/utils/filters';

const props = defineProps({
  network: {
    type: Object as PropType<SolanaNetwork>,
    default: () => ({}),
  },
  accountInfo: {
    type: Object as PropType<AccountsHeaderData>,
    default: () => ({}),
  },
});

const loadingAsset = new SOLToken({
  icon: props.network.icon,
  symbol: 'Loading',
  balance: '0',
  price: '0',
  name: 'loading',
  contract: '0x0',
  decimals: props.network.decimals,
});

const route = useRoute();
const router = useRouter();
const solConnection = ref<SolanaAPI>();

const nameResolver = new GenericNameResolver();
const addressInputTo = ref();
const selected: string = route.params.id as string;
const tokenParamData: NFTItem = JSON.parse(
  route.params.tokenData ? (route.params.tokenData as string) : '{}',
) as NFTItem;
const isSendToken = ref<boolean>(JSON.parse(route.params.isToken as string));
const accountAssets = ref<SOLToken[]>([]);
const selectedAsset = ref<SOLToken>(loadingAsset);
const amount = ref<string>('');
const isEstimateValid = ref(true);
const storageFee = ref(0);
const SolTx = ref<SolTransaction>();
const hasValidDecimals = computed((): boolean => {
  return isValidDecimals(sendAmount.value, selectedAsset.value.decimals!);
});
const hasPositiveSendAmount = computed(() => {
  return isNumericPositive(sendAmount.value);
});

const hasLessThanFees = computed(() => {
  return BigNumber(gasCostValues.value[selectedFee.value].nativeValue).gt(
    fromBase(nativeBalance.value, props.network.decimals),
  );
});

const hasEnoughBalance = computed((): boolean => {
  if (!hasValidDecimals.value) {
    return false;
  }
  if (!hasPositiveSendAmount.value) {
    return false;
  }
  if (hasLessThanFees.value) return false;

  return toBN(selectedAsset.value.balance ?? '0').gte(
    toBN(toBase(sendAmount.value ?? '0', selectedAsset.value.decimals!)),
  );
});
const sendAmount = computed(() => {
  if (amount.value && amount.value !== '') return amount.value;
  return '0';
});
const isMaxSelected = ref<boolean>(false);
const selectedFee = ref<GasPriceTypes>(GasPriceTypes.ECONOMY);
const gasCostValues = ref<GasFeeType>(defaultGasCostVals);
const addressFrom = ref<string>(
  props.accountInfo.selectedAccount?.address ?? '',
);
const addressTo = ref<string>('');
const isLoadingAssets = ref(true);

const selectedNft = ref<NFTItemWithCollectionName>({
  id: '',
  contract: '',
  image: '',
  name: 'Loading',
  url: '',
  collectionName: '',
  type: NFTType.SolanaToken,
});

// Fork: the exact balance. Upstream read the header's display value, which is
// '~' while loading and read as "not enough funds".
const nativeBalance = computed(
  () =>
    accountAssets.value.find(a => a.contract === NATIVE_TOKEN_ADDRESS)
      ?.balance ?? '0',
);

/** rent minimum of an account holding no data, in lamports */
const rentMinimum = ref(0n);
const loadError = ref('');
const buildError = ref('');
const recipientBelowRent = ref(false);

onMounted(async () => {
  trackSendEvents(SendEventType.SendOpen, { network: props.network.name });
  solConnection.value = (await props.network.api()).api as SolanaAPI;
  fetchAssets().then(setBaseCosts);
  solConnection.value.web3
    .getMinimumBalanceForRentExemption(0)
    .then(rent => (rentMinimum.value = BigInt(rent)))
    .catch(e => console.error(e));
});

const TxInfo = computed<SendTransactionDataType>(() => {
  const value = sendAmount.value
    ? numberToHex(toBase(sendAmount.value, selectedAsset.value.decimals))
    : '0x0';
  const contract = isSendToken.value
    ? selectedAsset.value.contract
    : selectedNft.value.contract;
  return {
    from: addressFrom.value,
    value: isSendToken.value ? value : '0x1',
    to: addressTo.value,
    contract,
  };
});

/**
 * Native balance after the transaction in the base unit of the
 * native currency (eg in WETH, Lamports, Satoshis, ...)
 */
const nativeBalanceAfterTransactionInBaseUnits = computed(() => {
  if (
    isSendToken.value &&
    nativeBalance.value &&
    selectedAsset.value &&
    selectedAsset.value.contract &&
    amount.value !== '' &&
    isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)
  ) {
    let endingAmount = toBN(nativeBalance.value);
    if (selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS) {
      const rawAmount = toBN(
        toBase(amount.value, selectedAsset.value.decimals!),
      );
      endingAmount = endingAmount.sub(rawAmount);
    }
    endingAmount = endingAmount.sub(
      toBN(
        toBase(
          gasCostValues.value[selectedFee.value].nativeValue,
          props.network.decimals,
        ),
      ),
    );
    return endingAmount;
  } else if (
    !isSendToken.value &&
    nativeBalance.value &&
    selectedNft.value.id
  ) {
    let endingAmount = toBN(nativeBalance.value);
    endingAmount = endingAmount.sub(
      toBN(
        toBase(
          gasCostValues.value[selectedFee.value].nativeValue,
          props.network.decimals,
        ),
      ),
    );
    return endingAmount;
  }
  return toBN(0);
});

/**
 * Native balance after the transaction in the human unit of the
 * native currency (eg in ETH, SOL, BTC, ...)
 */
const nativeBalanceAfterTransactionInHumanUnits = computed(() => {
  return fromBase(
    nativeBalanceAfterTransactionInBaseUnits.value.abs().toString(),
    props.network.decimals,
  );
});

const nativeCurrencyUsdPrice = computed(() => {
  return accountAssets.value[0]?.price || '0';
});

const balanceAfterInUsd = computed(() => {
  return new BigNumber(
    nativeBalanceAfterTransactionInHumanUnits.value.toString(),
  )
    .times(nativeCurrencyUsdPrice.value ?? '0')
    .toFixed();
});

const rentMinimumText = computed(
  () =>
    `${fromBase(rentMinimum.value.toString(), props.network.decimals)} ${
      props.network.currencyName
    }`,
);

const leavesBelowRent = computed(
  () =>
    !nativeBalanceAfterTransactionInBaseUnits.value.isNeg() &&
    breaksRent(
      BigInt(nativeBalanceAfterTransactionInBaseUnits.value.toString()),
      rentMinimum.value,
    ),
);

const errorMsg = computed(() => {
  if (loadError.value) return loadError.value;
  if (buildError.value) return buildError.value;
  if (hasLessThanFees.value) return `Not enough funds for fees.`;
  if (recipientBelowRent.value)
    return `A new Solana address has to receive at least ${rentMinimumText.value}.`;
  if (leavesBelowRent.value)
    return `Solana doesn't allow leaving less than ${rentMinimumText.value} in an account. Send less, or use Max to send everything.`;

  if (!hasValidDecimals.value) {
    return `Too many decimals.`;
  }

  if (!hasPositiveSendAmount.value) {
    return `Invalid amount.`;
  }

  if (
    !hasEnoughBalance.value &&
    nativeBalanceAfterTransactionInBaseUnits.value.isNeg()
  ) {
    return `Not enough funds. You are
      ~${formatFloatingPointValue(nativeBalanceAfterTransactionInHumanUnits.value).value}
      ${props.network.currencyName} (${parseCurrency(
        balanceAfterInUsd.value,
      )}) short.`;
  }

  if (
    !props.network.isAddress(getAddress(addressTo.value)) &&
    addressTo.value !== ''
  ) {
    return `Invalid to address.`;
  }

  if (
    isSendToken.value &&
    !isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)
  ) {
    return `Invalid decimals for ${selectedAsset.value.symbol}.`;
  }

  if (!isSendToken.value && !selectedNft.value.id) {
    return `Invalid NFT selected.`;
  }

  if (new BigNumber(sendAmount.value).gt(assetMaxValue.value)) {
    return `Not enough balance.`;
  }

  return '';
});

const setTransactionFees = (tx: SolTransaction) => {
  return tx
    .getEstimatedFee(solConnection.value!.web3)
    .then(async fee => {
      const totalFee = fee! + storageFee.value;
      const getConvertedVal = () =>
        fromBase(totalFee.toString(), props.network.decimals);
      const nativeVal = accountAssets.value[0].price || '0';
      gasCostValues.value[GasPriceTypes.ECONOMY] = {
        nativeValue: getConvertedVal(),
        fiatValue: new BigNumber(getConvertedVal())
          .times(nativeVal!)
          .toString(),
        nativeSymbol: props.network.currencyName,
        fiatSymbol: 'USD',
      };
      isEstimateValid.value = true;
    })
    .catch(e => {
      console.error(e);
      isEstimateValid.value = false;
      buildError.value = "Couldn't estimate the network fee.";
    });
};

const setBaseCosts = async () => {
  updateTransactionFees();
};

const fetchAssets = () => {
  accountAssets.value = [];
  selectedAsset.value = loadingAsset;
  isLoadingAssets.value = true;
  loadError.value = '';
  return props.network
    .getAllTokens(addressFrom.value)
    .then(allAssets => {
      accountAssets.value = allAssets as SOLToken[];
      const hasParamData =
        isSendToken.value && tokenParamData && tokenParamData.contract;
      const selectedToken = hasParamData
        ? accountAssets.value.find(
            asset => asset.contract === tokenParamData.contract,
          )
        : undefined;
      selectedAsset.value = (selectedToken ?? allAssets[0]) as SOLToken;
    })
    .catch(e => {
      // Fork: a failed lookup used to leave the loader spinning.
      console.error(e);
      loadError.value =
        "Couldn't load your balance from the network. Close and reopen Send to try again.";
    })
    .finally(() => {
      isLoadingAssets.value = false;
    });
};

const sendButtonTitle = computed(() => {
  let title = 'Send';
  if (Number(sendAmount.value) > 0)
    title =
      'Send ' +
      formatFloatingPointValue(sendAmount.value).value +
      ' ' +
      selectedAsset.value?.symbol!.toUpperCase();
  if (!isSendToken.value) {
    title = 'Send NFT';
  }
  return title;
});

const isValidSend = computed<boolean>(() => {
  if (!isInputsValid.value) return false;
  if (nativeBalanceAfterTransactionInBaseUnits.value.isNeg()) return false;
  if (!isEstimateValid.value) return false;
  if (gasCostValues.value.ECONOMY.nativeValue === '0') return false;
  if (loadError.value || buildError.value) return false;
  if (recipientBelowRent.value || leavesBelowRent.value) return false;
  // Fork: only the transaction built from what's on screen may be signed.
  return builtFor.value === txKey(TxInfo.value);
});

const isInputsValid = computed<boolean>(() => {
  if (!props.network.isAddress(getAddress(addressTo.value))) return false;
  if (
    isSendToken.value &&
    !isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)
  ) {
    return false;
  }
  if (!isSendToken.value && !selectedNft.value.id) {
    return false;
  }
  const sendAmountBigNumber = new BigNumber(sendAmount.value);
  if (sendAmountBigNumber.isNaN()) return false;
  if (sendAmountBigNumber.gt(assetMaxValue.value)) return false;
  return true;
});

const txKey = (info: SendTransactionDataType) =>
  JSON.stringify([info.from, info.to, info.contract, info.value]);
/** what SolTx was built from */
const builtFor = ref('');
// A slower, older build must not overwrite a newer one: the amount on screen
// would then not be the amount signed.
let latestBuild = 0;
let cachedPriorityFee: Promise<number> | null = null;

const updateTransactionFees = () => {
  const build = ++latestBuild;
  builtFor.value = '';
  return buildTransaction(build).catch(e => {
    if (build !== latestBuild) return;
    console.error(e);
    isEstimateValid.value = false;
    buildError.value = `Couldn't prepare this transaction. ${e?.message ?? e}`;
  });
};

const buildTransaction = async (build: number) => {
  const info = TxInfo.value;
  const from = new PublicKey(getAddress(info.from));
  const to = info.to ? new PublicKey(getAddress(info.to)) : from;
  const amount = BigInt(toBN(info.value).toString());
  cachedPriorityFee ??= getPriorityFees(props.network).then(fees => fees.high);
  const priorityFee = await cachedPriorityFee;
  const transaction = new SolTransaction();
  if (priorityFee !== 0) {
    transaction.add(
      ComputeBudgetProgram.setComputeUnitPrice({
        microLamports: priorityFee,
      }),
    );
  }
  let txStorageFee = 0;
  let belowRent = false;

  if (isSendToken.value && info.contract === NATIVE_TOKEN_ADDRESS) {
    // Fork: upstream used a token account's rent and topped up any recipient
    // below it, so sending to a new address quietly paid them that much more,
    // labelled as a fee. A plain account needs less, and the amount sent can
    // cover it.
    const [toBalance, rent] = await Promise.all([
      solConnection.value!.web3.getBalance(to),
      solConnection.value!.web3.getMinimumBalanceForRentExemption(0),
    ]);
    belowRent =
      !!info.to && amount > 0n && breaksRent(BigInt(toBalance) + amount, BigInt(rent));
    transaction.add(
      ComputeBudgetProgram.setComputeUnitLimit({
        units: NATIVE_TRANSFER_COMPUTE_LIMIT,
      }),
    );
    transaction.add(
      SystemProgram.transfer({
        fromPubkey: from,
        toPubkey: to,
        lamports: amount,
      }),
    );
  } else if (
    isSendToken.value ||
    (!isSendToken.value && selectedNft.value.type === NFTType.SolanaToken)
  ) {
    const contract = new PublicKey(info.contract);
    const programId = await solConnection.value!.web3.getAccountInfo(contract);
    // Fork: "checked" makes the chain refuse a wrong decimals value, and
    // Token-2022 mints with extensions accept nothing else. bigint because a
    // token balance can pass 2^53, where upstream's toNumber threw.
    const transferInstruction = (source: PublicKey, destination: PublicKey) =>
      createTransferCheckedInstruction(
        source,
        contract,
        destination,
        from,
        amount,
        isSendToken.value ? selectedAsset.value.decimals! : 0,
        [],
        programId!.owner,
      );
    const associatedTokenTo = getAssociatedTokenAddressSync(
      contract,
      to,
      undefined,
      programId!.owner,
    );
    const associatedTokenFrom = getAssociatedTokenAddressSync(
      contract,
      from,
      undefined,
      programId!.owner,
    );
    const validATA = await getAccount(
      solConnection.value!.web3,
      associatedTokenTo,
      undefined,
      programId!.owner,
    )
      .then(() => true)
      .catch(e => {
        // Fork: a failed lookup isn't "they have no token account".
        if (
          e instanceof TokenAccountNotFoundError ||
          e instanceof TokenInvalidAccountOwnerError
        )
          return false;
        throw e;
      });
    if (validATA) {
      transaction.add(transferInstruction(associatedTokenFrom, associatedTokenTo));
    } else {
      transaction.add(
        createAssociatedTokenAccountInstruction(
          from,
          associatedTokenTo,
          to,
          contract,
          programId!.owner,
        ),
      );
      transaction.add(transferInstruction(associatedTokenFrom, associatedTokenTo));
      txStorageFee =
        await solConnection.value!.web3.getMinimumBalanceForRentExemption(
          ACCOUNT_SIZE,
        );
    }
  } else if (
    !isSendToken.value &&
    selectedNft.value.type === NFTType.SolanaBGUM
  ) {
    const umi = createUmi(solConnection.value!.web3).use(mplBubblegum());
    const assetWithProof = await getAssetWithProof(
      umi,
      new PublicKey(selectedNft.value.contract) as any,
    );
    const txData = transfer(umi, {
      ...assetWithProof,
      leafOwner: from as any,
      newLeafOwner: to as any,
    });
    txData.getInstructions().forEach(i => {
      i.keys = i.keys.map(k => {
        k.pubkey = new PublicKey(k.pubkey) as any;
        return k;
      });
      i.programId = new PublicKey(i.programId) as any;
      transaction.add(i as any);
    });
  }
  transaction.feePayer = from;
  const { blockhash } = await solConnection.value!.web3.getLatestBlockhash();
  if (build !== latestBuild) return;
  transaction.recentBlockhash = blockhash;
  storageFee.value = txStorageFee;
  recipientBelowRent.value = belowRent;
  buildError.value = '';
  await setTransactionFees(transaction);
  if (build !== latestBuild) return;
  SolTx.value = transaction;
  builtFor.value = txKey(info);
  if (isMaxSelected.value) {
    inputAmount(
      new BigNumber(assetMaxValue.value).lt(0) ? '0' : assetMaxValue.value,
    );
  }
};

const isOpenSelectContactFrom = ref<boolean>(false);
const isOpenSelectContactTo = ref<boolean>(false);
const isOpenSelectToken = ref<boolean>(false);
const isOpenSelectNft = ref(false);

watch(
  [isInputsValid, addressTo, selectedAsset, selectedNft, isSendToken],
  () => {
    if (isInputsValid.value) {
      updateTransactionFees();
    }
  },
);

watch([isSendToken], () => {
  inputAmount('0');
});

const close = () => {
  trackSendEvents(SendEventType.SendDecline, {
    network: props.network.name,
  });
  router.go(-1);
};

const assetMaxValue = computed(() => {
  if (!isSendToken.value) {
    return '0';
  }
  if (selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS) {
    return fromBase(
      toBN(selectedAsset.value.balance || '0')
        .sub(
          toBN(
            toBase(
              gasCostValues.value[selectedFee.value].nativeValue,
              selectedAsset.value.decimals!,
            ),
          ),
        )
        .toString(),
      selectedAsset.value.decimals!,
    );
  } else
    return fromBase(
      selectedAsset.value.balance!,
      selectedAsset.value.decimals!,
    );
});
const setMaxValue = () => {
  isMaxSelected.value = true;
  // the same price in both builds of Max, or the fee and the amount won't add up
  cachedPriorityFee = null;
  amount.value = '';
  if (isInputsValid.value) {
    updateTransactionFees();
  }
};
const inputAddressFrom = (text: string) => {
  addressFrom.value = text;
};

const inputAddressTo = async (text: string) => {
  const debounceResolve = debounce(() => {
    nameResolver
      .resolveName(
        text,
        [props.network.name as CoinType, 'ETH'],
        props.network.provider as string,
      )
      .then(resolved => {
        if (resolved) {
          addressTo.value = resolved;
        }
      });
  }, 500);
  debounceResolve();
  addressTo.value = text;
};

const toggleSelectContactFrom = (open: boolean) => {
  isOpenSelectContactFrom.value = open;
};

const toggleSelectContactTo = (open: boolean) => {
  isOpenSelectContactTo.value = open;
};

const toggleSelectToken = () => {
  isOpenSelectToken.value = !isOpenSelectToken.value;
};

const selectAccountFrom = (account: string) => {
  addressFrom.value = account;
  isOpenSelectContactFrom.value = false;
  fetchAssets();
};

const selectAccountTo = (account: string) => {
  addressTo.value = account;
  isOpenSelectContactTo.value = false;
};

const selectToken = (token: SOLToken) => {
  inputAmount('0');
  selectedAsset.value = token;
  isOpenSelectToken.value = false;
};

const inputAmount = (inputAmount: string) => {
  if (inputAmount === '') {
    inputAmount = '0';
  }
  const inputAmountBn = new BigNumber(inputAmount);
  isMaxSelected.value = false;
  amount.value = inputAmountBn.lt(0) ? '0' : inputAmount;
  if (isInputsValid.value) {
    updateTransactionFees();
  }
};

const recentlySentAddresses = new RecentlySentAddressesState();

const sendAction = async () => {
  await recentlySentAddresses.addRecentlySentAddress(
    props.network,
    addressTo.value,
  );

  const keyring = new PublicKeyRing();
  const fromAccountInfo = await keyring.getAccount(
    addressFrom.value.toLowerCase(),
  );
  const txVerifyInfo: VerifyTransactionParams = {
    TransactionData: TxInfo.value,
    isNFT: !isSendToken.value,
    NFTData: !isSendToken.value ? selectedNft.value : undefined,
    toToken: {
      amount: toBase(sendAmount.value, selectedAsset.value.decimals!),
      decimals: selectedAsset.value.decimals!,
      icon: selectedAsset.value.icon as string,
      symbol: selectedAsset.value.symbol || 'unknown',
      valueUSD: new BigNumber(selectedAsset.value.price || '0')
        .times(sendAmount.value)
        .toString(),
      name: selectedAsset.value.name || '',
      price: selectedAsset.value.price || '0',
    },
    fromAddress: fromAccountInfo.address,
    fromAddressName: fromAccountInfo.name,
    gasFee: gasCostValues.value[selectedFee.value],
    gasPriceType: selectedFee.value,
    toAddress: addressTo.value,
    encodedTx: bs58.encode(
      SolTx.value!.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      }),
    ),
  };
  const routedRoute = router.resolve({
    name: RouterNames.verify.name,
    query: {
      id: selected,
      txData: Buffer.from(JSON.stringify(txVerifyInfo), 'utf8').toString(
        'base64',
      ),
    },
  });
  if (fromAccountInfo.isHardware) {
    await Browser.windows.create({
      url: Browser.runtime.getURL(
        getUiPath(
          `sol-hw-verify?id=${routedRoute.query.id}&txData=${routedRoute.query.txData}`,
          ProviderName.solana,
        ),
      ),
      type: 'popup',
      focused: true,
      height: 600,
      width: 460,
    });
    window.close();
  } else {
    router.push(routedRoute);
  }
};

const toggleSelector = (isTokenSend: boolean) => {
  isSendToken.value = isTokenSend;
};

const toggleSelectNft = (open: boolean) => {
  isOpenSelectNft.value = open;
};

const selectNFT = (item: NFTItemWithCollectionName) => {
  selectedNft.value = item;
  isOpenSelectNft.value = false;
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@action/styles/custom-scroll.less';

.container {
  width: 100%;
  height: 600px;
  background-color: @primaryBg;
  box-shadow: 0px 0px 3px rgba(0, 0, 0, 0.16);
  margin: 0;
  box-sizing: border-box;
  position: relative;
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 200px;
    pointer-events: none;
    z-index: 0;
  }
}

.send-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  padding-bottom: 88px;
  overflow-y: auto;
  overflow-x: hidden;
  z-index: 1;
  animation: fadeInUp 300ms ease-out;

  @keyframes fadeInUp {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  &::-webkit-scrollbar {
    width: 4px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background: @black01;
    border-radius: 4px;
  }

  &__buttons {
    position: absolute;
    left: 0;
    bottom: 0;
    padding: 16px 24px 24px 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    box-sizing: border-box;
    gap: 12px;
    z-index: 10;
    background: @primaryBg;

    &-cancel {
      flex: 1;
      min-width: 0;

      :deep(.base-button) {
        border: 1.5px solid @black01;
        border-radius: 12px;
        font-weight: 600;
        transition: all 200ms ease-in-out;

        &:hover {
          border-color: @black02;
          background: @black002;
        }
      }
    }

    &-send {
      flex: 1.3;
      min-width: 0;

      :deep(.base-button) {
        border-radius: 12px;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(98, 126, 234, 0.3);
        transition: all 200ms ease-in-out;

        &:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 16px rgba(98, 126, 234, 0.4);
        }

        &:active:not(:disabled) {
          transform: translateY(0);
        }

        &:disabled {
          background: @darkBg;
          box-shadow: none;
        }
      }
    }
  }

  &__loading {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;

    &-content {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
    }

    &-spinner {
      width: 48px;
      height: 48px;
      border: 3px solid rgba(98, 126, 234, 0.15);
      border-top-color: #627eea;
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }

    &-text {
      font-size: 15px;
      font-weight: 500;
      color: @secondaryLabel;
      margin: 0;
      letter-spacing: 0.1px;
    }

    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  }

  // Staggered animation for child elements
  & > *:nth-child(1) {
    animation-delay: 0ms;
  }
  & > *:nth-child(2) {
    animation-delay: 30ms;
  }
  & > *:nth-child(3) {
    animation-delay: 60ms;
  }
  & > *:nth-child(4) {
    animation-delay: 90ms;
  }
  & > *:nth-child(5) {
    animation-delay: 120ms;
  }
  & > *:nth-child(6) {
    animation-delay: 150ms;
  }
  & > *:nth-child(7) {
    animation-delay: 180ms;
  }
  & > *:nth-child(8) {
    animation-delay: 210ms;
  }

  & > * {
    animation: elementFadeIn 250ms ease-out backwards;
  }

  @keyframes elementFadeIn {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
}
</style>
