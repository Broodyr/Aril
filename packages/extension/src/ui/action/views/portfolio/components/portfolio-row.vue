<template>
  <button class="portfolio-row" @click="emit('open')">
    <div class="portfolio-row__icon">
      <img class="portfolio-row__token" :src="row.asset.icon" alt="" />
      <img
        class="portfolio-row__badge"
        :src="network.icon"
        :alt="network.name_long"
        :title="network.name_long"
      />
    </div>
    <div class="portfolio-row__info">
      <div class="portfolio-row__title">
        <span class="portfolio-row__symbol" :title="row.asset.name">{{
          row.asset.symbol
        }}</span>
        <span v-if="row.showAccount" class="portfolio-row__account">{{
          row.account.name
        }}</span>
      </div>
      <p class="portfolio-row__amount">
        {{ row.asset.balancef }}
        <span class="portfolio-row__unit">{{ row.asset.symbol }}</span>
      </p>
    </div>
    <div class="portfolio-row__value">
      <span v-if="hasPrice">{{ $filters.parseCurrency(row.fiat) }}</span>
      <span v-else class="portfolio-row__no-price">No price</span>
    </div>
  </button>
</template>

<script setup lang="ts">
import { computed, PropType } from 'vue';
import BigNumber from 'bignumber.js';
import type { PortfolioRow } from '@/libs/portfolio';
import type { BaseNetwork } from '@/types/base-network';

const props = defineProps({
  row: {
    type: Object as PropType<PortfolioRow>,
    required: true,
  },
  network: {
    type: Object as PropType<BaseNetwork>,
    required: true,
  },
});
const emit = defineEmits<{ (e: 'open'): void }>();

const hasPrice = computed(() => new BigNumber(props.row.asset.value).gt(0));
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.portfolio-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: 12px;
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.2s ease;

  &:hover,
  &:focus-visible {
    background: @black004;
    outline: none;
  }

  &__icon {
    position: relative;
    flex-shrink: 0;
    width: 36px;
    height: 36px;
  }

  &__token {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    object-fit: contain;
    background: @white;
  }

  &__badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    object-fit: contain;
    background: @white;
    box-shadow: 0 0 0 2px @primaryBg;
  }

  &__info {
    flex: 1;
    min-width: 0;
  }

  &__title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  &__symbol {
    font-size: 15px;
    font-weight: 600;
    line-height: 20px;
    color: @primaryLabel;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    // MEW's token API gives lowercase symbols (eth, usdc); the asset views
    // upper-case them the same way.
    text-transform: uppercase;
  }

  &__account {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: 6px;
    background: @primary007;
    color: @primaryText;
    font-size: 11px;
    font-weight: 500;
    line-height: 16px;
    white-space: nowrap;
  }

  &__amount {
    margin: 2px 0 0;
    font-size: 13px;
    line-height: 18px;
    color: @secondaryLabel;
    overflow-wrap: anywhere;
  }

  &__unit {
    text-transform: uppercase;
  }

  &__value {
    flex-shrink: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 20px;
    color: @primaryLabel;
    text-align: right;
  }

  &__no-price {
    font-size: 12px;
    font-weight: 400;
    color: @tertiaryLabel;
  }
}
</style>
