<template>
  <app-dialog
    v-model="openDialog"
    width="360px"
    is-centered
    @close:dialog="toggleDialog"
  >
    <div class="deposit">
      <img class="deposit__logo" :src="network.icon" />

      <h2>Your {{ network.name_long }} address</h2>
      <p>
        {{ depositCopy }}
      </p>

      <div class="deposit__code" :class="{ shown: !!deposit }">
        <qrcode-vue v-if="deposit" :value="qrText" :size="150" level="H" />
        <p v-else class="deposit__looking">Finding an unused address…</p>
      </div>

      <div class="deposit__account">
        <img
          :src="network.identicon(network.displayAddress(account.address))"
        />

        <div class="deposit__account-info">
          <h4>{{ account.name }}</h4>
          <p>{{ deposit?.address ?? '…' }}</p>
        </div>

        <a
          v-if="deposit"
          class="deposit__account-copy"
          @click="copy(deposit.address)"
        >
          <CopyIcon /><span>copy</span>
        </a>

        <notification
          v-if="isCopied"
          :hide="toggleNotification"
          :text="copyText"
          class="deposit__notification"
        />
      </div>

      <div v-if="deposit && !deposit.isChecked" class="deposit__unchecked">
        <p>
          The network didn't answer, so this address may have been used before.
          It is yours, and what you receive there is safe.
        </p>
        <a @click="find">Look for an unused one</a>
      </div>
    </div>
  </app-dialog>
</template>

<script setup lang="ts">
import { PropType, ref, computed, onUnmounted, watch } from 'vue';
import CopyIcon from '@action/icons/header/copy_icon.vue';
import QrcodeVue from 'qrcode.vue';
import { EnkryptAccount } from '@enkryptcom/types';
import Notification from '@action/components/notification/index.vue';
import { BaseNetwork } from '@/types/base-network';
import AppDialog from '@action/components/app-dialog/index.vue';
import {
  findReceiveAddress,
  hasManyAddresses,
  type ReceiveAddress,
} from '@action/utils/receive-address';
import { DEPOSIT_PATIENCE } from '@action/utils/receive-waits';

const isCopied = ref(false);
const props = defineProps({
  network: {
    type: Object as PropType<BaseNetwork>,
    default: () => ({}),
  },
  account: {
    type: Object as PropType<EnkryptAccount>,
    default: () => {
      return {};
    },
  },
  showDeposit: {
    type: Boolean,
    default: () => false,
  },
});
const emit = defineEmits<{
  (e: 'toggle:deposit'): void;
}>();
const copyText = ref('');
const copy = async (address: string) => {
  copyText.value = await navigator.clipboard
    .writeText(address)
    .then(() => 'Address copied')
    .catch(() => "Couldn't copy the address");
  isCopied.value = true;
};

const toggleNotification = () => {
  isCopied.value = false;
};

const depositCopy = computed(() => {
  return `You can send ${props.network.currencyNameLong} to this address using ${props.network.name_long} network.`;
});

/** -------------------
 * Open Close Dialog
 -------------------*/
const openDialog = ref(false);
const toggleDialog = () => {
  emit('toggle:deposit');
};
watch(
  () => props.showDeposit,
  () => {
    openDialog.value = props.showDeposit;
  },
);

// Fork: a BIP-84 Bitcoin account shows its first unused receive address, so
// each payment can land on a fresh one. There is no address until that is
// known, and the one that is shown stays: it may be being copied or scanned.
const deposit = ref<ReceiveAddress | null>(null);
let latest = 0;
const find = async () => {
  const run = ++latest;
  const { account, network } = props;
  deposit.value = null;
  if (!account.address) return;
  if (!hasManyAddresses(network, account)) {
    deposit.value = {
      address: network.displayAddress(account.address),
      isChecked: true,
    };
    return;
  }
  if (!props.showDeposit) return;
  const found = await findReceiveAddress(network, account, DEPOSIT_PATIENCE);
  if (run === latest) deposit.value = found;
};
watch(
  () => [props.account.address, props.network.name, props.showDeposit],
  find,
  { immediate: true },
);
onUnmounted(() => latest++);

const qrText = computed(() => {
  const { uriScheme } = props.network;
  const address = deposit.value?.address ?? '';
  return uriScheme ? `${uriScheme}:${address}` : address;
});
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.deposit {
  padding: 20px;
  h2 {
    font-style: normal;
    font-weight: 700;
    font-size: 20px;
    line-height: 28px;
    letter-spacing: 0.15px;
    color: @primaryLabel;
    margin: 0;
  }

  p {
    font-style: normal;
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    letter-spacing: 0.25px;
    color: @primaryLabel;
    margin: 0 0 24px 0;
  }

  &__logo {
    object-fit: contain;
    display: block;
    height: 32px;
    width: 32px;
    margin-bottom: 4px;
  }

  &__code {
    width: 176px;
    height: 176px;
    background: @primaryBg;
    box-shadow:
      0px 0.25px 1px rgba(0, 0, 0, 0.039),
      0px 0.85px 3px rgba(0, 0, 0, 0.19);
    border-radius: 16px;
    margin: 0 0 24px 71px;
    padding: 14px;
    box-sizing: border-box;

    // scanners need a light edge around the code, in the dark theme too
    &.shown {
      background: #fff;
    }

    img {
      max-width: 148px;
    }
  }

  &__looking {
    height: 100%;
    margin: 0;
    display: flex;
    align-items: center;
    text-align: center;
  }

  &__unchecked {
    margin-top: 16px;
    padding: 10px 14px;
    border-radius: 10px;
    background: @orange01;

    p {
      font-size: 13px;
      line-height: 18px;
      color: @warningText;
      margin: 0 0 4px 0;
    }

    a {
      font-size: 13px;
      line-height: 18px;
      font-weight: 500;
      color: @warningText;
      text-decoration: underline;
      cursor: pointer;
    }
  }

  &__account {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    flex-direction: row;

    img {
      max-width: 32px;
      margin-right: 16px;
      border-radius: 100%;
    }

    &-info {
      margin-right: 16px;

      h4 {
        font-style: normal;
        font-weight: 500;
        font-size: 14px;
        line-height: 20px;
        letter-spacing: 0.25px;
        color: @primaryLabel;
        margin: 0;
      }

      p {
        font-style: normal;
        font-weight: 400;
        font-size: 12px;
        line-height: 16px;
        letter-spacing: 0.5px;
        color: @secondaryLabel;
        margin: 0;
        max-width: 190px;
        word-break: break-all;
      }
    }

    &-copy {
      padding: 4px 8px 4px 4px;
      box-sizing: border-box;
      height: 24px;
      display: block;
      background: @buttonBg;
      border-radius: 6px;
      text-decoration: none;
      font-style: normal;
      font-weight: 500;
      font-size: 11px;
      line-height: 16px;
      letter-spacing: 1.5px;
      text-transform: uppercase;
      color: @primaryLabel;
      display: flex;
      justify-content: flex-start;
      align-items: center;
      flex-direction: row;
      cursor: pointer;
      transition: opacity 300ms ease-in-out;

      &:hover {
        opacity: 0.8;
      }

      svg {
        max-width: 16px;
        margin-right: 4px;
      }
    }
  }

  &__notification {
    position: absolute;
    left: 117px;
    bottom: 16px;
  }
}
</style>
