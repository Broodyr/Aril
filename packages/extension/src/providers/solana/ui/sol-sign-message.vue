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
          <img :src="Options.faviconURL || network.icon" />
          <div class="common-popup__info-info">
            <h4>{{ Options.title }}</h4>
            <p>{{ Options.site }}</p>
          </div>
        </div>

        <p v-if="shown" class="common-popup__message text">{{ shown.text }}</p>
      </div>
      <signing-notices v-if="shown" :notices="notices" />
      <signing-status v-else :error="loadError" @retry="reload" />
    </template>

    <template #button-left>
      <base-button title="Cancel" :click="deny" :no-background="true" />
    </template>

    <template #button-right>
      <base-button title="Sign" :click="approve" :disabled="!canSign" />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import { getError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { computed, onBeforeMount, ref } from 'vue';
import {
  DEFAULT_SOLANA_NETWORK,
  getNetworkByName,
} from '@/libs/utils/networks';
import { ProviderRequestOptions } from '@/types/provider';
import { SolanaNetwork } from '../types/sol-network';
import { EnkryptAccount } from '@enkryptcom/types';
import { SolanaSignInInput } from '@solana/wallet-standard-features';
import bs58 from 'bs58';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import { useDescription } from '@/libs/signing/use-description';
import { Notice } from '@/libs/signing/types';
import { describeMessage } from '../libs/describe-message';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { createSignInMessageText } from './libs/signin-message';
import { SolSignInResponse } from './types';
import { MessageSigner } from './libs/signer';
import { getSolanaAccount } from '../libs/utils';

const windowPromise = WindowPromiseHandler(3);
const keyring = new PublicKeyRing();
const network = ref<SolanaNetwork>(DEFAULT_SOLANA_NETWORK);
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
  const { Request, Resolve, options } = await windowPromise;
  Options.value = options;
  const [method, params, networkName] = Request.value.params!;
  network.value = (await getNetworkByName(networkName)) as SolanaNetwork;
  const request = JSON.parse(params);
  // Fork: only the wallet's Solana accounts sign here.
  const solAccount = await getSolanaAccount(
    keyring,
    network.value,
    request.address,
  );
  if (!solAccount) {
    Resolve.value({ error: getError(ErrorCodes.unauthorized) });
    throw new Error('This account is not in the wallet');
  }
  const address = network.value.displayAddress(solAccount.address);
  identicon.value = network.value.identicon(address);
  account.value = solAccount;
  const bytes =
    method === 'sol_signInMessage'
      ? Buffer.from(
          createSignInMessageText({ ...request, address } as SolanaSignInInput),
          'utf8',
        )
      : hexToBuffer(request.message);
  return describeMessage(bytes, {
    origin: options.origin,
    publicKey: hexToBuffer(solAccount.address),
  });
});
onBeforeMount(reload);

const notices = computed<Notice[]>(() => {
  if (!shown.value) return [];
  const { refusal: why, notices: found } = shown.value;
  return why ? [{ level: 'danger', text: why }, ...found] : found;
});
const canSign = computed(
  () => !!shown.value && !shown.value.refusal && !isProcessing.value,
);

const approve = async () => {
  if (!canSign.value) return;
  isProcessing.value = true;
  const payload = bufferToHex(shown.value!.bytes);
  const { Resolve } = await windowPromise;
  MessageSigner({
    account: account.value,
    network: network.value as SolanaNetwork,
    payload,
  })
    .then(res => {
      if (res.error) return Resolve.value({ error: res.error });
      const resData = JSON.parse(res.result!);
      const response: SolSignInResponse = {
        address: bs58.encode(hexToBuffer(account.value.address)),
        pubkey: account.value.address,
        signature: resData.signature,
        signedMessage: payload,
        signatureType: 'ed25519',
      };
      Resolve.value({
        result: JSON.stringify(response),
      });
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
