<template>
  <common-popup>
    <template #header>
      <sign-logo class="common-popup__logo" />
    </template>

    <template #content>
      <h2>Sign message</h2>
      <div class="common-popup__block">
        <div class="common-popup__account">
          <img :src="identicon" />
          <div class="common-popup__account-info">
            <h4>{{ account.name }}</h4>
            <p>
              {{
                $filters.replaceWithEllipsis(
                  account.address
                    ? network.displayAddress(account.address)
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
            <h4>{{ Options.title }}</h4>
            <p>{{ Options.site }}</p>
          </div>
        </div>

        <!-- Fork: line breaks are kept, as signed -->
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
import { describeText } from '@/libs/signing/text';
import { useDescription } from '@/libs/signing/use-description';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { onBeforeMount, ref } from 'vue';
import { DEFAULT_BTC_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { ProviderRequestOptions } from '@/types/provider';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { EnkryptAccount } from '@enkryptcom/types';
import { MessageSigner } from './libs/signer';
import { recordExposedKey } from '@/libs/exposed-keys';

const windowPromise = WindowPromiseHandler(4);
const network = ref<BitcoinNetwork>(DEFAULT_BTC_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});

const isProcessing = ref(false);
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
  )) as BitcoinNetwork;
  account.value = Request.value.params![2] as EnkryptAccount;
  identicon.value = network.value.identicon(account.value.address);
  const bytes = Buffer.from(Request.value.params![0] as string, 'utf8');
  return {
    ...describeText(bytes),
    bytes,
    type: Request.value.params![1] as string,
  };
});
onBeforeMount(reload);

const approve = async () => {
  if (!shown.value || isProcessing.value) return;
  isProcessing.value = true;
  const { bytes, type } = shown.value;
  const { Resolve } = await windowPromise;
  MessageSigner({
    account: account.value,
    network: network.value as BitcoinNetwork,
    payload: bytes,
    type,
  })
    .then(async res => {
      // Fork (WP12): the signature gives the key away (WP4-G counts it)
      if (!res.error)
        await recordExposedKey(
          network.value.displayAddress(account.value.address),
          'message',
          Options.value.site,
        );
      Resolve.value(res);
    })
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
