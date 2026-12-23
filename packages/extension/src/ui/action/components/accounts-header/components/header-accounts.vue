<template>
  <div class="account">
    <a class="account__info" :class="{ active: active }" @click="showAccounts">
      <div class="account__info-images">
        <img
          :src="network.identicon(address)"
          class="account__info-images__identicon"
        />
        <img
          :src="network.icon"
          :alt="`Active network: ${network.name_long}`"
          class="account__info-images__active-network"
        />
      </div>

      <div class="account__info-name">
        <p>{{ name }}</p>
        <span>{{ $filters.replaceWithEllipsis(address, 6, 4) }}</span>
      </div>
      <switch-arrow />
    </a>

    <div class="account__actions">
      <notification
        v-if="notice"
        :key="notice.id"
        :hide="() => (notice = null)"
        :text="notice.text"
        :stay="notice.stay"
        class="account__notification"
      />

      <tooltip v-if="isConnectedDomain" text="Disconnect from current dapp">
        <a class="account__actions--copy" @click="disconnectFromDapp()">
          <icon-disconnect />
        </a>
      </tooltip>

      <tooltip text="View on Blockchain Explorer">
        <a class="account__actions--copy" target="_blank" :href="externalLink">
          <icon-external />
        </a>
      </tooltip>

      <tooltip
        :text="isManyAddresses ? 'Copy an unused address' : 'Copy address'"
      >
        <a class="account__actions--copy" @click="copy">
          <icon-copy />
        </a>
      </tooltip>

      <tooltip text="Account's QR code" is-bottom-right>
        <a
          showDeposit
          class="account__actions--copy"
          @click="$emit('toggle:deposit')"
        >
          <icon-qr />
        </a>
      </tooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import DomainState from '@/libs/domain-state';
import BtcAccountState from '@/providers/bitcoin/libs/accounts-state';
import EvmAccountState from '@/providers/ethereum/libs/accounts-state';
import SolanaAccountState from '@/providers/solana/libs/accounts-state';
import SubstrateAccountState from '@/providers/polkadot/libs/accounts-state';
import { BaseNetwork } from '@/types/base-network';
import Notification from '@action/components/notification/index.vue';
import Tooltip from '@action/components/tooltip/index.vue';
import IconCopy from '@action/icons/header/copy_icon.vue';
import IconDisconnect from '@action/icons/header/disconnect_icon.vue';
import IconExternal from '@action/icons/header/external-icon.vue';
import IconQr from '@action/icons/header/qr_icon.vue';
import SwitchArrow from '@action/icons/header/switch_arrow.vue';
import { PropType, computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { EnkryptAccount } from '@enkryptcom/types';
import {
  findReceiveAddress,
  hasManyAddresses,
} from '@action/utils/receive-address';
import { COPY_PATIENCE } from '@action/utils/receive-waits';
import { replaceWithEllipsis } from '@action/utils/filters';

const domainState = new DomainState();
const isConnectedDomain = ref(false);
const currentDomain = ref('');
const allAccountStates = [
  new EvmAccountState(),
  new BtcAccountState(),
  new SolanaAccountState(),
  new SubstrateAccountState(),
];

const props = defineProps({
  name: {
    type: String,
    default: '',
  },
  address: {
    type: String,
    default: '',
  },
  account: {
    type: Object as PropType<EnkryptAccount>,
    default: () => ({}),
  },
  active: Boolean,
  toggleAccounts: {
    type: Function,
    default: () => ({}),
  },
  network: {
    type: Object as PropType<BaseNetwork>,
    default: () => ({}),
  },
});
defineEmits<{
  (e: 'toggle:deposit'): void;
}>();

// Fork: a Bitcoin account gets a new address for each payment, so this copies
// the one that Deposit would show, and names it: the header shows the first.
const isManyAddresses = computed(() =>
  hasManyAddresses(props.network, props.account),
);
const notice = ref<{ id: number; text: string; stay: number } | null>(null);
let noticeId = 0;
const show = (text: string, stay: number) => {
  notice.value = { id: ++noticeId, text, stay };
};
let latestCopy = 0;
let isCopying = false;
const copy = async () => {
  if (isCopying) return;
  const run = ++latestCopy;
  const isMany = isManyAddresses.value;
  isCopying = true;
  if (isMany) show('Finding an unused address…', 0);
  try {
    const { address, isChecked } = await findReceiveAddress(
      props.network,
      props.account,
      COPY_PATIENCE,
    );
    // another account or network is on screen now
    if (run !== latestCopy) return;
    await navigator.clipboard.writeText(address);
    const name = replaceWithEllipsis(address, 8, 6);
    if (!isMany) show('Address copied', 1000);
    else if (isChecked) show(`Copied ${name}`, 2000);
    else show(`Copied ${name}. It may have been used before.`, 4000);
  } catch (e) {
    console.error(e);
    if (run === latestCopy) show("Couldn't copy the address", 2000);
  } finally {
    if (run === latestCopy) isCopying = false;
  }
};
const stopCopying = () => {
  latestCopy++;
  isCopying = false;
  notice.value = null;
};
watch(() => [props.account.address, props.network.name], stopCopying);
onUnmounted(stopCopying);
const showAccounts = () => {
  props.toggleAccounts();
};
const externalLink = computed(() => {
  return props.network.blockExplorerAddr.replace('[[address]]', props.address);
});
const checkAndSetConnectedDapp = () => {
  Promise.all(
    allAccountStates.map(as => as.isConnected(currentDomain.value)),
  ).then(responses => {
    responses.forEach(res => {
      if (res) isConnectedDomain.value = true;
    });
  });
};

onMounted(async () => {
  currentDomain.value = await domainState.getCurrentDomain();
  checkAndSetConnectedDapp();
});
const disconnectFromDapp = async () => {
  await Promise.all(
    allAccountStates.map(as => as.deleteState(currentDomain.value)),
  );
  isConnectedDomain.value = false;
};
</script>

<style lang="less">
@import '@action/styles/theme.less';

.account {
  border-radius: 12px;
  width: 100%;
  height: 56px;
  display: block;
  text-decoration: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-direction: row;
  position: relative;
  z-index: 104;
  padding: 6px;
  box-sizing: border-box;

  &__info {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    flex-direction: row;
    width: auto;
    text-decoration: none;
    position: relative;
    box-sizing: border-box;
    padding: 6px;
    padding-right: 32px;
    border-radius: 10px;
    height: 44px;
    cursor: pointer;
    transition: background 300ms ease-in-out;
    &-images {
      position: relative;
      &__identicon {
        width: 32px;
        height: 32px;
        margin-right: 12px;
        border-radius: 50%;
        margin-top: 2px;
      }
      &__active-network {
        position: absolute;
        top: -4px;
        left: -4px;
        height: 15px;
        width: 15px;
        background: @primaryBg;
        box-shadow: 0px 1px 3px 0px rgba(0, 0, 0, 0.16);
        padding: 1px;
        border-radius: 50%;
        object-fit: contain;
      }
    }

    &:hover,
    &.active {
      background: @black007;
    }

    &-name {
      p {
        font-style: normal;
        font-weight: 500;
        font-size: 14px;
        line-height: 20px;
        letter-spacing: 0.25px;
        color: @primaryLabel;
        margin: 0;
        white-space: nowrap;
        -ms-text-overflow: ellipsis;
        -o-text-overflow: ellipsis;
        text-overflow: ellipsis;
        overflow: hidden;
        -ms-line-clamp: 1;
        -webkit-line-clamp: 1;
        line-clamp: 1;
        max-width: 230px;
      }

      span {
        display: block;
        font-style: normal;
        font-weight: normal;
        font-size: 12px;
        line-height: 16px;
        color: @secondaryLabel;
        letter-spacing: 0.5px;
      }
    }

    svg {
      position: absolute;
      top: 10px;
      right: 4px;
    }
  }

  &__actions {
    height: 100%;
    width: auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    text-decoration: none;
    font-size: 0;
    padding-left: 4px;
    padding-right: 4px;
    box-sizing: border-box;

    a {
      width: 40px;
      height: 40px;
      display: flex;
      justify-content: center;
      align-items: center;
      border-radius: 8px;
      cursor: pointer;
      transition: background 300ms ease-in-out;
      color: @primaryLabel;

      &:hover {
        background: @black007;
      }
    }
  }

  &__notification {
    position: absolute;
    right: 8px;
    top: 52px;
    z-index: 141;
  }
}
</style>
