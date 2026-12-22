<template>
  <common-popup>
    <template #header>
      <sign-logo class="common-popup__logo" />
    </template>

    <template #content>
      <h2>Sign message</h2>

      <div class="common-popup__block">
        <div class="common-popup__account">
          <img :src="networks.polkadot.identicon(account.address)" />
          <div class="common-popup__account-info">
            <h4>{{ account.name }}</h4>
            <p>
              {{
                $filters.replaceWithEllipsis(
                  account.address
                    ? networks.polkadot.displayAddress(account.address)
                    : '',
                  6,
                  4,
                )
              }}
            </p>
          </div>
        </div>
      </div>
      <div class="common-popup__block">
        <div class="common-popup__info">
          <img :src="Options.faviconURL" />
          <div class="common-popup__info-info">
            <h4>{{ Options.site }}</h4>
          </div>
        </div>

        <p v-if="shown" class="common-popup__message text">{{ shown.text }}</p>
      </div>
      <signing-notices v-if="shown" :notices="shown.notices" />
      <signing-status v-else :error="loadError" @retry="reload" />
    </template>

    <template #button-left>
      <base-button title="Cancel" :click="deny" :no-background="true" />
    </template>

    <template #button-right>
      <base-button
        title="Sign"
        :click="approve"
        :disabled="!shown || isProcessing"
      />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import { useDescription } from '@/libs/signing/use-description';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { onBeforeMount, ref } from 'vue';
import networks from '../networks';
import { ProviderRequestOptions } from '@/types/provider';
import { EnkryptAccount } from '@enkryptcom/types';
import { MessageSigner } from './libs/signer';
import { describeRaw } from '../libs/describe-raw';

const windowPromise = WindowPromiseHandler(0);

const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
const isProcessing = ref(false);
const account = ref({ address: '' } as EnkryptAccount);

const {
  description: shown,
  loadError,
  reload,
  refusal,
} = useDescription(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  account.value = Request.value.params![1] as EnkryptAccount;
  return describeRaw(Request.value.params![0]);
});
onBeforeMount(reload);

const approve = async () => {
  if (!shown.value || isProcessing.value) return;
  isProcessing.value = true;
  const { bytes } = shown.value;
  const { Resolve } = await windowPromise;
  MessageSigner({ account: account.value, payload: bytes })
    .then(Resolve.value)
    .catch(Resolve.value);
};
const deny = async () => {
  const { Resolve } = await windowPromise;

  Resolve.value(refusal());
};
</script>

<style lang="less" scoped>
@import '@/providers/ethereum/ui/styles/common-popup.less';

.common-popup__message.text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
