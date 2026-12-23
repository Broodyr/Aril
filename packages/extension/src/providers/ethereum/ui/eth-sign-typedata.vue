<template>
  <common-popup>
    <template #header>
      <logo class="common-popup__logo" />
    </template>

    <template #content>
      <!-- DApp Request Header -->
      <div class="sign-typedata__dapp-header">
        <img
          :src="Options.faviconURL"
          class="sign-typedata__dapp-favicon"
          @error="handleFaviconError"
        />
        <div class="sign-typedata__dapp-text">
          <span class="sign-typedata__dapp-label">Signature request from</span>
          <h4 class="sign-typedata__dapp-domain">{{ Options.site }}</h4>
        </div>
      </div>

      <signing-status
        v-if="!shown"
        :error="loadError"
        loading="Loading message..."
        @retry="reload"
      />

      <!-- Main Content -->
      <div v-else class="sign-typedata__main">
        <!-- Security Notice -->
        <div
          class="sign-typedata__security-notice"
          :class="{ 'is-permit': shown.permit }"
        >
          <div class="sign-typedata__security-icon">
            <svg
              v-if="shown.permit"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
            >
              <path
                d="M12 9v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
            <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </div>
          <div class="sign-typedata__security-text">
            <span class="sign-typedata__security-title">
              {{ shown.permit?.title ?? 'Signature Request' }}
            </span>
            <p class="sign-typedata__security-desc">
              {{
                shown.permit?.text ??
                'Only sign if you trust this site. Signing does not cost gas.'
              }}
            </p>
          </div>
        </div>

        <signing-notices :notices="shown.notices" />

        <!-- Signer Account -->
        <div class="sign-typedata__signer-card">
          <div class="sign-typedata__signer-label">Signing with</div>
          <div class="sign-typedata__signer-content">
            <img :src="identicon" class="sign-typedata__signer-avatar" />
            <div class="sign-typedata__signer-info">
              <h5>{{ account.name }}</h5>
              <p>{{ $filters.replaceWithEllipsis(account.address, 6, 4) }}</p>
            </div>
          </div>
        </div>

        <!-- Permit Details (if applicable) -->
        <div v-if="shown.permit" class="sign-typedata__permit-details">
          <template v-for="token in shown.permit.tokens" :key="token.contract">
            <div class="sign-typedata__permit-row">
              <span class="sign-typedata__permit-label">Token</span>
              <span class="sign-typedata__permit-value">{{ token.name }}</span>
            </div>
            <div class="sign-typedata__permit-row">
              <span class="sign-typedata__permit-label">Amount</span>
              <span
                class="sign-typedata__permit-value"
                :class="{ unlimited: token.isUnlimited }"
              >
                {{ token.amount }}
              </span>
            </div>
            <div class="sign-typedata__permit-row stacked">
              <span class="sign-typedata__permit-label">Token contract</span>
              <span class="sign-typedata__permit-value address">{{
                token.contract
              }}</span>
              <small v-if="token.note">{{ token.note }}</small>
            </div>
          </template>
          <div class="sign-typedata__permit-row stacked">
            <span class="sign-typedata__permit-label">Spender</span>
            <span class="sign-typedata__permit-value address">{{
              shown.permit.spender
            }}</span>
          </div>
        </div>
        <signing-rows v-if="shown.permit" :rows="shown.permit.rows" />

        <!-- Message Content -->
        <div class="sign-typedata__message-section">
          <div class="sign-typedata__message-header">
            <span class="sign-typedata__message-title">Message Details</span>
            <span class="sign-typedata__message-type">{{ shown.type }}</span>
          </div>
          <div class="sign-typedata__message-content">
            <JsonTreeView
              :data="shown.fields"
              :max-depth="100"
              :root-key-string="'Signed data'"
            />
          </div>
        </div>
      </div>
    </template>

    <template #button-left>
      <base-button title="Decline" :click="deny" :no-background="true" />
    </template>

    <template #button-right>
      <base-button
        :title="isProcessing ? 'Signing...' : 'Sign'"
        :click="approve"
        :disabled="!shown || isProcessing"
      />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { JsonTreeView } from '@/libs/json-tree-view';
import Logo from '@action/icons/common/logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import SigningRows from '@action/views/common-popup/signing-rows.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import { useDescription } from '@/libs/signing/use-description';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { onBeforeMount, ref } from 'vue';
import { DEFAULT_EVM_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { ProviderRequestOptions } from '@/types/provider';
import { lookUpToken } from '../libs/transaction/token-info';
import { describeTypedData } from '../libs/typed-data/describe';
import { EvmNetwork } from '../types/evm-network';
import { EnkryptAccount } from '@enkryptcom/types';
import { TypedMessageSigner } from './libs/signer';

const network = ref<EvmNetwork>(DEFAULT_EVM_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const windowPromise = WindowPromiseHandler(4);
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
const isProcessing = ref<boolean>(false);
// Handle favicon load errors
const handleFaviconError = (e: Event) => {
  const img = e.target as HTMLImageElement;
  img.src = network.value.icon;
};

const {
  description: shown,
  loadError,
  reload,
  refusal,
} = useDescription(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  network.value = (await getNetworkByName(
    Request.value.params![3],
  )) as EvmNetwork;
  account.value = Request.value.params![1] as EnkryptAccount;
  identicon.value = network.value.identicon(account.value.address);
  return describeTypedData(
    Request.value.params![0],
    Request.value.params![2] as string,
    {
      network: network.value,
      from: account.value.address,
      lookUpToken: contract =>
        lookUpToken(network.value as EvmNetwork, contract),
    },
  );
});
onBeforeMount(reload);

const approve = async () => {
  if (isProcessing.value || !shown.value) return;
  isProcessing.value = true;
  const { data, version } = shown.value;
  const { Resolve } = await windowPromise;
  TypedMessageSigner({
    account: account.value,
    network: network.value,
    version: version as any,
    typedData: data,
  })
    .then(Resolve.value)
    .catch(Resolve.value);
};

const deny = async () => {
  const { Resolve } = await windowPromise;
  Resolve.value(refusal());
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@/providers/ethereum/ui/styles/common-popup.less';

.sign-typedata {
  // Main Content
  &__main {
    width: 100%;
    animation: fadeIn 0.3s ease;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  // DApp Header
  &__dapp-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    background: linear-gradient(
      135deg,
      color-mix(in srgb, @primary 8%, transparent) 0%,
      color-mix(in srgb, @primary 3%, transparent) 100%
    );
    border-radius: 10px;
    width: 100%;
    box-sizing: border-box;
    margin-bottom: 12px;
  }

  &__dapp-favicon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  &__dapp-text {
    flex: 1;
    min-width: 0;
  }

  &__dapp-label {
    font-size: 11px;
    color: @secondaryLabel;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  &__dapp-domain {
    font-size: 14px;
    font-weight: 600;
    color: @primaryLabel;
    margin: 0;
    // whole, since the end is what tells sites apart
    overflow-wrap: anywhere;
  }

  // Security Notice
  &__security-notice {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    background: rgba(34, 197, 94, 0.06);
    border: 1px solid rgba(34, 197, 94, 0.15);
    border-radius: 10px;
    margin-bottom: 12px;

    &.is-permit {
      background: rgba(245, 158, 11, 0.06);
      border-color: rgba(245, 158, 11, 0.2);

      .sign-typedata__security-icon {
        background: rgba(245, 158, 11, 0.12);
        color: @warningText;
      }

      .sign-typedata__security-title {
        color: @warningText;
      }
    }
  }

  &__security-icon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: rgba(34, 197, 94, 0.1);
    color: @successText;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  &__security-text {
    flex: 1;
    min-width: 0;
  }

  &__security-title {
    font-size: 13px;
    font-weight: 600;
    color: @successText;
    display: block;
    margin-bottom: 2px;
  }

  &__security-desc {
    font-size: 11px;
    color: @secondaryLabel;
    margin: 0;
    line-height: 1.4;
  }

  // Signer Card
  &__signer-card {
    background: @lightBg;
    border: 1px solid @gray01;
    border-radius: 10px;
    padding: 10px 12px;
    margin-bottom: 12px;
  }

  &__signer-label {
    font-size: 10px;
    font-weight: 500;
    color: @secondaryLabel;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 6px;
  }

  &__signer-content {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  &__signer-avatar {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  }

  &__signer-info {
    flex: 1;
    min-width: 0;

    h5 {
      font-size: 14px;
      font-weight: 600;
      color: @primaryLabel;
      margin: 0 0 2px 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    p {
      font-size: 12px;
      font-family: 'SF Mono', 'Roboto Mono', monospace;
      color: @secondaryLabel;
      margin: 0;
    }
  }

  // Message Section
  &__message-section {
    background: @lightBg;
    border: 1px solid @gray01;
    border-radius: 10px;
    overflow: hidden;
    margin-bottom: 12px;
  }

  &__message-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: @black002;
    border-bottom: 1px solid @gray01;
  }

  &__message-title {
    font-size: 11px;
    font-weight: 600;
    color: @secondaryLabel;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  &__message-type {
    font-size: 10px;
    font-weight: 500;
    color: @primaryText;
    background: color-mix(in srgb, @primary 10%, transparent);
    padding: 2px 8px;
    border-radius: 4px;
  }

  &__message-content {
    padding: 8px 12px;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  // Permit Details
  &__permit-details {
    background: rgba(245, 158, 11, 0.04);
    border: 1px solid rgba(245, 158, 11, 0.12);
    border-radius: 10px;
    padding: 10px 12px;
    margin-bottom: 12px;
  }

  &__permit-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 0;

    &:not(:last-child) {
      border-bottom: 1px solid rgba(245, 158, 11, 0.08);
    }

    // addresses are shown whole, so they get their own line
    &.stacked {
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
    }

    small {
      font-size: 12px;
      line-height: 16px;
      color: @secondaryLabel;
    }
  }

  &__permit-label {
    font-size: 12px;
    color: @secondaryLabel;
  }

  &__permit-value {
    font-size: 12px;
    font-weight: 600;
    color: @primaryLabel;
    min-width: 0;
    margin-left: 12px;
    overflow-wrap: anywhere;

    .stacked & {
      margin-left: 0;
    }

    &.address {
      font-family: 'SF Mono', 'Roboto Mono', monospace;
      font-weight: 500;
    }

    &.unlimited {
      color: @dangerText;
      font-weight: 700;
    }
  }
}

// Override common-popup for this component
.common-popup {
  &__content {
    padding: 0 20px !important;
    max-width: 100% !important;
  }
}
</style>
