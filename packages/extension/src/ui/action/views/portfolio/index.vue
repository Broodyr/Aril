<template>
  <div class="portfolio">
    <div class="portfolio__header">
      <div class="portfolio__summary">
        <p class="portfolio__label">Portfolio</p>
        <h2 class="portfolio__total">
          {{ $filters.formatWorth(total.fiat) }}
        </h2>
        <p v-if="failedNames" class="portfolio__status is-error">
          Not included: {{ failedNames }} (couldn't load)
        </p>
        <p v-else-if="total.loading" class="portfolio__status">
          Loading {{ total.loading }}
          {{ total.loading === 1 ? 'network' : 'networks' }}…
        </p>
        <p v-if="total.pricing" class="portfolio__status">Loading prices…</p>
        <p v-else-if="total.unpriced" class="portfolio__status">
          Leaves out {{ total.unpriced }}
          {{ total.unpriced === 1 ? 'token' : 'tokens' }} without a price
        </p>
        <p v-else-if="!failedNames && !total.loading" class="portfolio__status">
          {{ sources.length }} pinned
          {{ sources.length === 1 ? 'network' : 'networks' }}
        </p>
      </div>
      <button
        class="portfolio__refresh"
        :class="{ 'is-spinning': total.loading > 0 }"
        :disabled="total.loading > 0"
        title="Refresh"
        aria-label="Refresh balances"
        @click="load(true)"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path
            d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>

    <div class="portfolio__toolbar">
      <span>Show zero balances</span>
      <switch-input :is-checked="showZero" @update:check="setShowZero" />
    </div>

    <custom-scrollbar
      class="portfolio__scroll-area"
      :settings="scrollSettings({ suppressScrollX: true })"
    >
      <p v-if="!pinnedNetworks.length" class="portfolio__empty">
        Pin networks in the sidebar to see their balances here.
      </p>
      <p v-else-if="isEmpty" class="portfolio__empty">
        No balances on your pinned networks.
      </p>

      <section
        v-for="group in visibleGroups"
        :key="group.network"
        class="portfolio__group"
      >
        <div class="portfolio__group-header">
          <img :src="networkOf(group.network).icon" alt="" />
          <span class="portfolio__group-name">{{
            networkOf(group.network).name_long
          }}</span>
          <span
            v-if="group.status === 'loading'"
            class="portfolio__spinner"
            role="status"
            aria-label="Loading"
          />
          <span v-if="group.rows.length" class="portfolio__group-fiat"
            >{{ $filters.formatWorth(group.fiat)
            }}<template v-if="group.fiat && group.unpriced">
              + {{ group.unpriced }} unpriced</template
            ></span
          >
        </div>

        <div v-if="group.failedAccounts.length" class="portfolio__group-error">
          <p>
            Couldn't load
            {{
              group.failedAccounts.length === accountCount(group.network)
                ? 'balances'
                : group.failedAccounts.map(a => a.name).join(', ')
            }}<span class="portfolio__group-error-detail"
              >: {{ errorOf(group.network) }}</span
            >
          </p>
          <button @click="retry(group.network)">Retry</button>
        </div>

        <portfolio-row
          v-for="row in group.rows"
          :key="row.key"
          :row="row"
          :network="networkOf(group.network)"
          @open="openRow(row)"
        />
        <p
          v-if="group.status === 'loading' && !group.rows.length"
          class="portfolio__group-loading"
        >
          Loading…
        </p>
      </section>
    </custom-scrollbar>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { NetworkNames } from '@enkryptcom/types';
import CustomScrollbar from '@action/components/custom-scrollbar/index.vue';
import SwitchInput from '@action/components/switch/index.vue';
import scrollSettings from '@/libs/utils/scroll-settings';
import { getAccountsByNetworkName } from '@/libs/utils/accounts';
import { useNetworksStore } from '@action/store/networks-store';
import { BaseNetwork } from '@/types/base-network';
import {
  AccountResult,
  PortfolioRow as Row,
  PortfolioSource,
  PortfolioState,
  assetKey,
  buildGroups,
  fetchPortfolio,
  keepPrices,
  portfolioCache,
  portfolioTotal,
} from '@/libs/portfolio';
import { priceAssets } from '@/libs/market-data/prices';
import PortfolioRow from './components/portfolio-row.vue';

// App passes every view the current network and account; this one doesn't
// use them.
defineOptions({ inheritAttrs: false });

const emit = defineEmits<{
  (e: 'open:asset', network: BaseNetwork, address: string, asset: string): void;
}>();

const { pinnedNetworks } = storeToRefs(useNetworksStore());

const sources = ref<PortfolioSource[]>([]);
const networks = ref(new Map<string, BaseNetwork>());
const state = ref<PortfolioState>({});

const SHOW_ZERO_KEY = 'enkrypt_portfolio_show_zero';
const readShowZero = () => {
  try {
    return localStorage.getItem(SHOW_ZERO_KEY) === 'true';
  } catch {
    return false;
  }
};
const showZero = ref(readShowZero());
const setShowZero = (value: boolean) => {
  showZero.value = value;
  try {
    if (value) localStorage.setItem(SHOW_ZERO_KEY, 'true');
    else localStorage.removeItem(SHOW_ZERO_KEY);
  } catch {
    // only a convenience
  }
};

const groups = computed(() =>
  buildGroups(sources.value, state.value, showZero.value),
);
const total = computed(() => portfolioTotal(groups.value));
// A loaded network with nothing to show is left out; loading and failed
// ones always show.
const visibleGroups = computed(() =>
  groups.value.filter(group => group.status !== 'ready' || group.rows.length),
);
const isEmpty = computed(
  () => sources.value.length > 0 && visibleGroups.value.length === 0,
);
const failedNames = computed(() =>
  groups.value
    .filter(group => group.failedAccounts.length)
    .map(group => networkOf(group.network).name_long)
    .join(', '),
);

const networkOf = (name: string) => networks.value.get(name)!;
const accountCount = (name: string) =>
  sources.value.find(source => source.network === name)?.accounts.length ?? 0;
const errorOf = (name: string) =>
  [
    ...new Set(
      Object.values(state.value[name] ?? {})
        .filter(result => result.status === 'error')
        .map(result => result.error?.slice(0, 120)),
    ),
  ].join('; ');

// Each network remembers which fetch it belongs to, so a superseded fetch
// (refresh, retry, pin change) can't overwrite newer results.
const runs: Record<string, number> = {};
let lastRun = 0;

const setResult = (
  run: number,
  network: string,
  address: string,
  result: AccountResult,
) => {
  if (runs[network] !== run) return;
  const previous = state.value[network]?.[address];
  if (result.status === 'loading' && previous?.status !== 'error')
    result = { ...result, assets: previous?.assets ?? [] };
  else if (previous)
    result = { ...result, assets: keepPrices(result.assets, previous.assets) };
  state.value[network] = { ...state.value[network], [address]: result };
};

const fetchSources = (list: PortfolioSource[], force: boolean) => {
  const run = ++lastRun;
  list.forEach(source => (runs[source.network] = run));
  const byName = networks.value;
  return fetchPortfolio({
    sources: list,
    force,
    cache: portfolioCache,
    fetchAssets: (network, address) =>
      byName.get(network)!.getAllTokenInfo(address),
    priceAssets,
    onResult: (network, address, result) =>
      setResult(run, network, address, result),
  });
};

const load = async (force = false) => {
  const pinned = pinnedNetworks.value;
  const list = await Promise.all(
    pinned.map(async network => ({
      network: network.name,
      accounts: (
        await getAccountsByNetworkName(network.name as NetworkNames)
      ).map(({ address, name }) => ({ address, name })),
    })),
  );
  if (pinned !== pinnedNetworks.value) return;
  networks.value = new Map(pinned.map(network => [network.name, network]));
  sources.value = list;
  fetchSources(list, force);
};

const retry = (network: string) =>
  fetchSources(
    sources.value.filter(source => source.network === network),
    true,
  );

const openRow = (row: Row) =>
  emit(
    'open:asset',
    networkOf(row.network),
    row.account.address,
    assetKey(row.asset),
  );

// The pinned list fills in after the popup opens, and changes when a network
// is pinned or unpinned here.
watch(
  () => pinnedNetworks.value.map(network => network.name).join(),
  () => load(),
);
onMounted(() => load());
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.portfolio {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 600px;
  box-sizing: border-box;
  background: @primaryBg;
  box-shadow: 0px 0px 3px rgba(0, 0, 0, 0.16);

  &__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 20px 20px 12px 24px;
  }

  &__summary {
    min-width: 0;
  }

  &__label {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.5px;
    text-transform: uppercase;
    color: @secondaryLabel;
  }

  &__total {
    margin: 4px 0 2px;
    font-size: 32px;
    font-weight: 700;
    line-height: 40px;
    color: @primaryLabel;
    overflow-wrap: anywhere;
  }

  &__status {
    margin: 0;
    font-size: 13px;
    line-height: 18px;
    color: @secondaryLabel;

    &.is-error {
      color: @dangerText;
    }
  }

  &__refresh {
    display: flex;
    flex-shrink: 0;
    padding: 8px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: @secondaryLabel;
    cursor: pointer;
    transition: background 0.2s ease;

    &:hover:not(:disabled) {
      background: @black007;
    }

    &:disabled {
      cursor: default;
    }

    &.is-spinning svg {
      animation: portfolio-spin 1s linear infinite;
    }
  }

  &__toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 12px;
    padding: 8px 12px;
    border-top: 1px solid @black007;
    border-bottom: 1px solid @black007;
    font-size: 14px;
    color: @secondaryLabel;
  }

  &__scroll-area {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 4px 12px 16px;
    box-sizing: border-box;
  }

  &__empty {
    margin: 48px 24px;
    font-size: 14px;
    line-height: 20px;
    text-align: center;
    color: @secondaryLabel;
  }

  &__group {
    margin-top: 12px;
  }

  &__group-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;

    img {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      object-fit: contain;
    }
  }

  &__group-name {
    font-size: 13px;
    font-weight: 500;
    color: @secondaryLabel;
  }

  &__group-fiat {
    margin-left: auto;
    font-size: 13px;
    color: @secondaryLabel;
  }

  &__spinner {
    width: 12px;
    height: 12px;
    border: 2px solid @black01;
    border-top-color: @primary;
    border-radius: 50%;
    animation: portfolio-spin 0.8s linear infinite;
  }

  &__group-loading {
    margin: 4px 12px 8px 60px;
    font-size: 13px;
    color: @tertiaryLabel;
  }

  &__group-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 4px 0 4px;
    padding: 10px 12px;
    border-radius: 10px;
    background: @error01;

    p {
      margin: 0;
      font-size: 13px;
      line-height: 18px;
      color: @dangerText;
      overflow-wrap: anywhere;
    }

    button {
      flex-shrink: 0;
      padding: 4px 10px;
      border: 1px solid @black01;
      border-radius: 8px;
      background: @primaryBg;
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      color: @primaryLabel;
      cursor: pointer;

      &:hover {
        background: @black004;
      }
    }
  }

  &__group-error-detail {
    color: @secondaryLabel;
  }
}

@keyframes portfolio-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
