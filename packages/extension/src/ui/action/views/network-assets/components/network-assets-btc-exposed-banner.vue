<template>
  <div v-if="exposed && exposed.sats > 0" class="btc-exposed-banner">
    <h5>
      {{ amount }} {{ network.currencyName }} sits on
      {{
        exposed.addresses === 1
          ? 'an address'
          : `${exposed.addresses} addresses`
      }}
      whose public key is out
    </h5>
    <p>
      Spending from an address puts its public key on the chain, and a site that
      read the key or had you sign with it holds it too. Coins on an address
      that never spent are behind a hash, which a future break of elliptic-curve
      keys (quantum or otherwise) doesn't reach.
      <template v-if="!exposed.hasFreshAddresses">
        This account has only one address, so send them to a Bitcoin account
        made by this wallet.
      </template>
    </p>
    <router-link
      :to="{
        name: 'send-transaction',
        params: { id: route.params.id, isToken: 'true' },
        query: { move: 'exposed' },
      }"
      class="btc-exposed-banner__button"
    >
      {{ exposed.hasFreshAddresses ? 'Move to a fresh address' : 'Send them' }}
    </router-link>
  </div>
  <p v-else-if="exposed && exposed.unchecked > 0" class="btc-exposed-unchecked">
    Couldn't check whether
    {{
      exposed.unchecked === 1 ? 'an address' : `${exposed.unchecked} addresses`
    }}
    holding coins has spent before (public key on the chain).
  </p>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, type PropType } from 'vue';
import { useRoute } from 'vue-router';
import { fromBase } from '@enkryptcom/utils';
import { BaseNetwork } from '@/types/base-network';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import type { ExposedFunds } from '@/providers/bitcoin/libs/api';

// Fork: coins whose address has already spent (see getExposedFunds), with a
// one-click move to a fresh address of the same account.
const props = defineProps({
  network: {
    type: Object as PropType<BaseNetwork>,
    required: true,
  },
  address: {
    type: String,
    required: true,
  },
});

const route = useRoute();
const exposed = ref<ExposedFunds | null>(null);

const amount = computed(() =>
  exposed.value
    ? formatFloatingPointValue(
        fromBase(exposed.value.sats.toString(), props.network.decimals),
      ).value
    : '',
);

const load = async () => {
  const network = props.network.name;
  const address = props.address;
  exposed.value = null;
  if (!address) return;
  try {
    const api = (await props.network.api()) as BitcoinAPI;
    const result = await api.getExposedFunds(address);
    if (props.network.name === network && props.address === address)
      exposed.value = result;
  } catch (e) {
    // the balance lookup fails the same way, and the assets view shows that
    console.warn('Bitcoin: public-key check failed', e);
  }
};

onMounted(load);
watch(() => [props.network.name, props.address], load);
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.btc-exposed-banner {
  margin: 0 12px 12px 12px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid @warningText;
  background: color-mix(in srgb, @warningText 8%, transparent);

  h5 {
    margin: 0 0 4px 0;
    font-weight: 600;
    font-size: 14px;
    line-height: 20px;
    color: @warningText;
  }

  p {
    margin: 0 0 10px 0;
    font-size: 12px;
    line-height: 16px;
    color: @secondaryLabel;
  }

  &__button {
    display: inline-block;
    padding: 6px 14px;
    border-radius: 10px;
    background: @primary;
    color: @white;
    font-weight: 600;
    font-size: 13px;
    line-height: 18px;
    text-decoration: none;

    &:hover {
      opacity: 0.9;
    }
  }
}

.btc-exposed-unchecked {
  margin: 0 16px 12px 16px;
  font-size: 12px;
  line-height: 16px;
  color: @secondaryLabel;
}
</style>
