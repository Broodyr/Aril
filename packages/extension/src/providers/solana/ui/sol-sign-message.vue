<template>
  <common-popup>
    <template #header>
      <sign-logo class="common-popup__logo" />
    </template>

    <template #content>
      <h2>Sign message</h2>
      <hardware-wallet-msg :wallet-type="account.walletType" />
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
            <p>{{ Options.domain }}</p>
          </div>
        </div>

        <p v-if="isOtherDomain" class="common-popup__message">
          Warning: {{ Options.domain }} is asking you to sign in to
          {{ signInMessage!.domain }}. If that isn't where you meant to log in,
          cancel: this site could use the signature to log in as you.
        </p>
        <p class="common-popup__message">
          {{ message }}
        </p>
      </div>
    </template>

    <template #button-left>
      <base-button title="Cancel" :click="deny" :no-background="true" />
    </template>

    <template #button-right>
      <base-button title="Sign" :click="approve" />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import HardwareWalletMsg from '@/providers/common/ui/verify-transaction/hardware-wallet-msg.vue';
import { getCustomError, getError } from '@/libs/error';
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
import { hexToBuffer, utf8ToHex } from '@enkryptcom/utils';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { createSignInMessageText } from './libs/signin-message';
import { SolSignInResponse } from './types';
import { isUtf8 } from '@polkadot/util';
import { hexToUtf8 } from 'web3-utils';
import { MessageSigner } from './libs/signer';
import { getSolanaAccount } from '../libs/utils';
import { getRTLOLTLOSafeString } from '@/libs/utils/unicode-detection';

const windowPromise = WindowPromiseHandler(3);
const keyring = new PublicKeyRing();
const network = ref<SolanaNetwork>(DEFAULT_SOLANA_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const Options = ref<ProviderRequestOptions>({
  domain: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});

const signInMessage = ref<SolanaSignInInput>({});
const message = ref<string>('');
const reqMethod = ref<'sol_signInMessage' | 'sol_signMessage'>(
  'sol_signInMessage',
);
// Fork: the domain in the message comes from the site, so it can name another.
const isOtherDomain = computed(
  () =>
    reqMethod.value === 'sol_signInMessage' &&
    !!Options.value.domain &&
    !!signInMessage.value?.domain &&
    signInMessage.value.domain !== Options.value.domain,
);
onBeforeMount(async () => {
  const { Request, Resolve, options } = await windowPromise;
  try {
    Options.value = options;
    const [method, params, networkName] = Request.value.params!;
    network.value = (await getNetworkByName(networkName)) as SolanaNetwork;
    reqMethod.value = method;
    const request = JSON.parse(params);
    // Fork: only the wallet's Solana accounts sign here.
    const solAccount = await getSolanaAccount(
      keyring,
      network.value,
      request.address,
    );
    if (!solAccount)
      return Resolve.value({ error: getError(ErrorCodes.unauthorized) });
    const address = network.value.displayAddress(solAccount.address);
    if (method === 'sol_signInMessage') {
      signInMessage.value = { ...request, address } as SolanaSignInInput;
      message.value = createSignInMessageText(signInMessage.value);
    } else {
      message.value = isUtf8(request.message)
        ? getRTLOLTLOSafeString(hexToUtf8(request.message))
        : request.message;
    }
    identicon.value = network.value.identicon(address);
    account.value = solAccount;
  } catch (e) {
    Resolve.value({ error: getCustomError((e as Error).message) });
  }
});

const approve = async () => {
  const { Resolve } = await windowPromise;
  MessageSigner({
    account: account.value,
    network: network.value as SolanaNetwork,
    payload: utf8ToHex(message.value),
  })
    .then(res => {
      if (res.error) return Resolve.value({ error: res.error });
      const resData = JSON.parse(res.result!);
      const response: SolSignInResponse = {
        address: bs58.encode(hexToBuffer(account.value.address)),
        pubkey: account.value.address,
        signature: resData.signature,
        signedMessage: utf8ToHex(message.value),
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
  Resolve.value({
    error: getError(ErrorCodes.userRejected),
  });
};
</script>

<style lang="less" scoped>
@import '@/providers/ethereum/ui/styles/common-popup.less';
</style>
