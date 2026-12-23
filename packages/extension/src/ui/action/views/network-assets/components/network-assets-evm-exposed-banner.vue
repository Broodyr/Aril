<template>
  <div v-if="state" class="evm-exposed-banner">
    <h5>{{ accountName }}'s public key is out</h5>
    <p>
      It has sent or signed before, or given a site its encryption key. That
      gives the key away for every EVM chain at once. A never-used account keeps
      its key behind the address until it sends.
      <template v-if="!isPriced">
        Prices can't be loaded right now, and without them this can't tell which
        tokens are worth moving. If you move them yourself, move
        {{ network.currencyName }} last, since this account pays the fees.
      </template>
      <template v-else-if="state.target">
        Move each asset to {{ state.target.name }}: tokens first,
        {{ network.currencyName }} last, since this account pays the fees.
        <template v-if="state.unpriced">
          Tokens without a price ({{ state.unpriced }}) stay; they're often
          spam.
        </template>
      </template>
      <template v-else-if="accountInfo.activeAccounts.length > 1">
        Every other account here has sent, signed or is set aside for dApps. Add
        one in the account list, then come back here.
      </template>
      <template v-else>
        This is the only account here: add one in the account list, then come
        back here.
      </template>
    </p>
    <router-link
      v-if="isPriced && state.target && state.next"
      :to="moveRoute"
      class="evm-exposed-banner__button"
    >
      Move {{ state.next.symbol }} to {{ state.target.name }}
    </router-link>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, type PropType } from 'vue';
import { useRoute } from 'vue-router';
import { EnkryptAccount, NetworkNames } from '@enkryptcom/types';
import { BaseNetwork } from '@/types/base-network';
import { AssetsType } from '@/types/provider';
import { AccountsHeaderData } from '@action/types/account';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import type EvmAPI from '@/providers/ethereum/libs/api';
import { getNetworkByName } from '@/libs/utils/networks';
import { isKeyExposed } from '@/libs/exposed-keys';
import {
  findUnseenAccount,
  nextAssetToMove,
} from '@/libs/exposed-keys/evm-move';
import {
  dappAccountKey,
  getDappAccount,
  isDappAccount,
} from '@/libs/dapp-accounts';

// Fork (WP12): an EVM account whose public key is out (it sent on this chain,
// or signed anything in this wallet) and still holds priced assets here. Moves
// them one by one to a never-used account of the same seed. Not shown for the
// account set aside for dApps: its key is expected to be out.
const props = defineProps({
  network: {
    type: Object as PropType<BaseNetwork>,
    required: true,
  },
  accountInfo: {
    type: Object as PropType<AccountsHeaderData>,
    required: true,
  },
  assets: {
    type: Array as PropType<AssetsType[]>,
    required: true,
  },
  /** whether a token without a price really has none */
  isPriced: {
    type: Boolean,
    default: false,
  },
});

const route = useRoute();

interface BannerState {
  target: EnkryptAccount | null;
  next: AssetsType | null;
  unpriced: number;
}
const state = ref<BannerState | null>(null);

const accountName = computed(
  () => props.accountInfo.selectedAccount?.name ?? 'This account',
);

const isNative = (a: AssetsType) =>
  !a.contract || a.contract.toLowerCase() === NATIVE_TOKEN_ADDRESS;

/** Whether an account's key looks unseen: nothing signed in this wallet, no
 * send on this chain or on Ethereum. Other chains can't be asked cheaply. */
const looksUnseen = async (
  address: string,
  apis: EvmAPI[],
): Promise<boolean> => {
  if (await isKeyExposed(address)) return false;
  for (const api of apis) if (await api.hasSent(address)) return false;
  return true;
};

const moveRoute = computed(() => {
  const next = state.value?.next;
  return {
    name: 'send-transaction',
    params: {
      id: route.params.id,
      ...(next && !isNative(next)
        ? { tokenData: JSON.stringify({ contract: next.contract }) }
        : {}),
    },
    query: { moveTo: state.value?.target?.address ?? '', max: '1' },
  };
});

let run = 0;
const load = async () => {
  const mine = ++run;
  state.value = null;
  const account = props.accountInfo.selectedAccount;
  // not before the prices are in, or failed to come
  if (!account?.address || props.assets.some(a => a.price === undefined))
    return;
  const { next, unpriced } = nextAssetToMove(
    props.assets,
    NATIVE_TOKEN_ADDRESS,
  );
  if (!next) return;
  try {
    const key = dappAccountKey(props.network);
    const dapp = key ? await getDappAccount(key) : null;
    if (isDappAccount(dapp, account.address)) return;
    const api = (await props.network.api()) as EvmAPI;
    const apis = [api];
    if (props.network.name !== NetworkNames.Ethereum) {
      const eth = await getNetworkByName(NetworkNames.Ethereum);
      if (eth) apis.push((await eth.api()) as EvmAPI);
    }
    if (await looksUnseen(account.address, [api])) return;
    const target = await findUnseenAccount(
      props.accountInfo.activeAccounts,
      account.address,
      address => isDappAccount(dapp, address),
      address => looksUnseen(address, apis),
    );
    if (mine !== run) return;
    state.value = { target, next, unpriced };
  } catch (e) {
    console.warn('EVM: public-key check failed', e);
  }
};

onMounted(load);
watch(
  () => [
    props.network.name,
    props.accountInfo.selectedAccount?.address,
    props.assets,
  ],
  load,
);
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.evm-exposed-banner {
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
</style>
