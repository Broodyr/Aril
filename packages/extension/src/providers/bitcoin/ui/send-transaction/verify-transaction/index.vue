<template>
  <div class="container">
    <div v-if="!!selectedNetwork" class="verify-transaction">
      <custom-scrollbar
        ref="verifyScrollRef"
        class="verify-transaction__scroll-area"
      >
        <div class="verify-transaction__header">
          <h3>Verify Transaction</h3>
          <a class="verify-transaction__close" @click="close">
            <close-icon />
          </a>
        </div>
        <p class="verify-transaction__description">
          Double check the information and confirm transaction
        </p>
        <div
          class="verify-transaction__info"
          :class="{ border: isHasScroll() }"
        >
          <verify-transaction-network :network="network" />
          <verify-transaction-account
            :name="txData.fromAddressName"
            :address="network.displayAddress(txData.fromAddress)"
            :from="true"
            :network="network"
          />
          <verify-transaction-account
            v-if="!txData.splitOutputs"
            :address="txData.toAddress"
            :network="network"
          />
          <div v-if="txData.splitOutputs" class="verify-transaction__split">
            <p class="verify-transaction__split-title">
              Every output is a fresh address of this account
            </p>
            <div
              v-for="(o, i) in txData.splitOutputs"
              :key="i"
              class="verify-transaction__split-row"
            >
              <p>
                {{ toCoin(o.value) }} {{ network.currencyName }}
                <span>{{
                  o.asset ? `keeps ${o.carries.join(', ')}` : 'plain BTC'
                }}</span>
              </p>
              <p class="verify-transaction__split-address">{{ o.address }}</p>
            </div>
          </div>
          <verify-transaction-amount
            v-if="!txData.splitOutputs"
            :token="txData.toToken"
          />
          <verify-transaction-fee :fee="txData.gasFee" />
          {{ errorMsg }}
        </div>
      </custom-scrollbar>

      <div
        class="verify-transaction__buttons"
        :class="{ border: isHasScroll() }"
      >
        <div class="verify-transaction__buttons-cancel">
          <base-button
            title="Back"
            :click="close"
            :gray="true"
            :disabled="isProcessing"
          />
        </div>
        <div class="verify-transaction__buttons-send">
          <base-button
            title="Confirm and send"
            :click="sendAction"
            :disabled="isProcessing"
          />
        </div>
      </div>
    </div>

    <send-process
      v-if="isProcessing"
      v-model="isProcessing"
      :to-address="txData.toAddress"
      :network="network"
      :token="txData.toToken"
      :is-done="isSendDone"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeMount, ref, ComponentPublicInstance } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CloseIcon from '@action/icons/common/close-icon.vue';
import BaseButton from '@action/components/base-button/index.vue';
import VerifyTransactionNetwork from '@/providers/common/ui/verify-transaction/verify-transaction-network.vue';
import VerifyTransactionAccount from '@/providers/common/ui/verify-transaction/verify-transaction-account.vue';
import VerifyTransactionAmount from '@/providers/common/ui/verify-transaction/verify-transaction-amount.vue';
import VerifyTransactionFee from '@/providers/common/ui/verify-transaction/verify-transaction-fee.vue';
import SendProcess from '@action/views/send-process/index.vue';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { VerifyTransactionParams } from '../../types';
import { DEFAULT_BTC_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { TransactionSigner } from '../../libs/signer';
import { ActivityStatus, Activity, ActivityType } from '@/types/activity';
import ActivityState from '@/libs/activity-state';
import { EnkryptAccount } from '@enkryptcom/types';
import CustomScrollbar from '@action/components/custom-scrollbar/index.vue';
import { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import BitcoinAPI from '@/providers/bitcoin/libs/api';
import { markHDAddressUsed } from '@/providers/bitcoin/libs/hd-account';
import {
  addAssetSplitTx,
  addLocalAssetCoins,
} from '@/providers/bitcoin/libs/asset-coins';
import { fromBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';

const KeyRing = new PublicKeyRing();
const route = useRoute();
const router = useRouter();
const selectedNetwork: string = route.query.id as string;
const txData: VerifyTransactionParams = JSON.parse(
  Buffer.from(route.query.txData as string, 'base64').toString('utf8'),
);
const isProcessing = ref(false);
const network = ref<BitcoinNetwork>(DEFAULT_BTC_NETWORK);
const isSendDone = ref(false);
const account = ref<EnkryptAccount>();
const verifyScrollRef = ref<ComponentPublicInstance<HTMLElement>>();
const errorMsg = ref('');
defineExpose({ verifyScrollRef });
onBeforeMount(async () => {
  network.value = (await getNetworkByName(selectedNetwork)!) as BitcoinNetwork;
  trackSendEvents(SendEventType.SendVerify, { network: network.value.name });
  account.value = await KeyRing.getAccount(txData.fromAddress);
});
const toCoin = (sats: number) =>
  formatFloatingPointValue(fromBase(String(sats), network.value.decimals))
    .value;

const close = () => {
  router.go(-1);
};

const sendAction = async () => {
  isProcessing.value = true;
  trackSendEvents(SendEventType.SendApprove, {
    network: network.value.name,
  });
  const txActivity: Activity = {
    from: network.value.displayAddress(txData.fromAddress),
    to: txData.toAddress,
    isIncoming: txData.fromAddress === txData.toAddress,
    network: network.value.name,
    status: ActivityStatus.pending,
    timestamp: new Date().getTime(),
    token: {
      decimals: txData.toToken.decimals,
      icon: txData.toToken.icon,
      name: txData.toToken.name,
      symbol: txData.toToken.symbol,
      price: txData.toToken.price,
    },
    type: ActivityType.transaction,
    value: txData.toToken.amount,
    transactionHash: '',
  };
  const activityState = new ActivityState();
  const api = (await network.value.api()) as BitcoinAPI;
  TransactionSigner({
    account: account.value!,
    network: network.value as BitcoinNetwork,
    payload: JSON.parse(txData.TxInfo),
  })
    .then(signedTx => {
      api
        .broadcastTx(signedTx.toHex())
        .then(() => {
          trackSendEvents(SendEventType.SendComplete, {
            network: network.value.name,
          });
          // Fork (WP11): lock the asset outputs before any indexer sees them.
          if (txData.splitOutputs) {
            const txid = signedTx.getId();
            const name = network.value.networkInfo.name;
            addLocalAssetCoins(
              name,
              txData.splitOutputs
                .map((o, i) => (o.asset ? `${txid}:${i}` : ''))
                .filter(Boolean),
            );
            addAssetSplitTx(network.value.name, txid);
          }
          if (txData.changePath && account.value?.extendedPublicKey)
            markHDAddressUsed(
              account.value,
              network.value.networkInfo,
              txData.changePath,
            );
          activityState.addActivities(
            [
              {
                ...txActivity,
                ...{ transactionHash: signedTx.getId() },
              },
            ],
            {
              address: network.value.displayAddress(txData.fromAddress),
              network: network.value.name,
            },
          );
          isSendDone.value = true;
          setTimeout(() => {
            isProcessing.value = false;
            router.go(-2);
          }, 4500);
        })
        .catch(error => {
          trackSendEvents(SendEventType.SendFailed, {
            network: network.value.name,
            error: error.message,
          });
          txActivity.status = ActivityStatus.failed;
          activityState.addActivities([txActivity], {
            address: txData.fromAddress,
            network: network.value.name,
          });
          console.error('ERROR', error);
          // Fork: a failed broadcast used to leave the spinner running forever.
          isProcessing.value = false;
          errorMsg.value = error?.message ?? String(error);
        });
    })
    .catch(error => {
      isProcessing.value = false;
      console.error('error', error);
      errorMsg.value = JSON.stringify(error);
    });
};
const isHasScroll = () => {
  if (verifyScrollRef.value) {
    return verifyScrollRef.value.$el.classList.contains('ps--active-y');
  }

  return false;
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@action/styles/custom-scroll.less';

.verify-transaction__split {
  padding: 8px 16px;
  &-title {
    font-size: 12px;
    line-height: 16px;
    color: @secondaryLabel;
    margin: 0 0 4px 0;
  }
  &-row {
    padding: 6px 0;
    border-top: 1px solid @gray02;
    p {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      color: @primaryLabel;
    }
    span {
      font-size: 12px;
      color: @secondaryLabel;
      margin-left: 4px;
    }
  }
  &-address {
    font-size: 12px !important;
    line-height: 16px !important;
    color: @secondaryLabel !important;
    word-break: break-all;
  }
}

.container {
  width: 100%;
  height: 600px;
  background-color: @primaryBg;
  box-shadow: 0px 0px 3px rgba(0, 0, 0, 0.16);
  margin: 0;
  box-sizing: border-box;
  position: relative;
}

.verify-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  position: relative;

  &__header {
    position: relative;
    padding: 24px 72px 12px 32px;

    h3 {
      font-style: normal;
      font-weight: 700;
      font-size: 24px;
      line-height: 32px;
      color: @primaryLabel;
      margin: 0;
    }
  }

  &__close {
    position: absolute;
    top: 20px;
    right: 24px;
    border-radius: 8px;
    cursor: pointer;
    transition: background 300ms ease-in-out;

    &:hover {
      background: @black007;
    }
  }

  &__description {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    padding: 4px 141px 16px 32px;
    margin: 0;
  }

  &__info {
    border: 1px solid @gray02;
    box-sizing: border-box;
    border-radius: 10px;
    margin: 0 32px 0 32px;
  }

  &__buttons {
    position: absolute;
    left: 0;
    bottom: 0;
    padding: 0 32px 32px 32px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    box-sizing: border-box;

    &.border {
      box-shadow:
        0px 0px 6px rgba(0, 0, 0, 0.05),
        0px 0px 1px rgba(0, 0, 0, 0.25);
    }

    &-cancel {
      width: 170px;
    }

    &-send {
      width: 218px;
    }
  }

  &__scroll-area {
    position: relative;
    margin: auto;
    width: calc(~'100% + 53px');
    height: calc(~'100% - 88px');
    margin: 0;
    padding: 0 53px 0 0 !important;
    margin-right: -53px;
    box-sizing: border-box;

    &.ps--active-y {
      padding-bottom: 0 !important;
    }

    & > .ps__rail-y {
      right: 0 !important;
    }
  }
}
</style>
