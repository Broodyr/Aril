<template>
  <dl v-if="rows.length" class="signing-rows">
    <div
      v-for="(row, index) in rows"
      :key="index"
      class="signing-rows__row"
      :class="{ code: row.isCode }"
    >
      <dt>{{ row.label }}</dt>
      <dd>
        {{ row.value }}
        <small v-if="row.note">{{ row.note }}</small>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { PropType } from 'vue';
import type { DetailRow } from '@/libs/signing/types';

defineProps({
  rows: { type: Array as PropType<DetailRow[]>, default: () => [] },
});
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.signing-rows {
  width: 100%;
  margin: 12px 0;
  padding: 0 12px;
  box-sizing: border-box;
  border: 1px solid @gray01;
  border-radius: 12px;
  background: @primaryBg;
  text-align: left;

  &__row {
    padding: 8px 0;
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    line-height: 18px;

    & + & {
      border-top: 1px solid @gray01;
    }

    // addresses are shown whole, so they get their own line
    &.code {
      flex-direction: column;
      gap: 2px;

      dd {
        text-align: left;
        font-family: 'Roboto Mono', monospace;
        font-size: 12px;
      }
    }
  }

  dt {
    flex-shrink: 0;
    color: @secondaryLabel;
  }

  dd {
    margin: 0;
    min-width: 0;
    text-align: right;
    color: @primaryLabel;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  small {
    display: block;
    font-family: 'Roboto', sans-serif;
    font-size: 12px;
    line-height: 16px;
    color: @secondaryLabel;
  }
}
</style>
