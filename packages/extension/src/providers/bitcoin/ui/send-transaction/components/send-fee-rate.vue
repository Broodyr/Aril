<template>
  <div class="send-fee-rate" :class="{ active }">
    <label class="send-fee-rate__label" for="send-fee-rate-input">
      Custom fee rate
    </label>
    <div class="send-fee-rate__field">
      <input
        id="send-fee-rate-input"
        v-model="model"
        type="number"
        inputmode="decimal"
        min="0"
        step="any"
        :placeholder="presetRate !== null ? String(presetRate) : ''"
        @keyup.enter="apply"
      />
      <span>sat/vB</span>
    </div>
    <button class="send-fee-rate__apply" :disabled="!isValid" @click="apply">
      Use
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

defineProps<{
  /** rate of the selected preset, shown as the placeholder */
  presetRate: number | null;
  /** a valid custom rate is in use, so this row is the selected fee */
  active?: boolean;
}>();
const emit = defineEmits<{ (e: 'apply'): void }>();
const model = defineModel<string>({ default: '' });

const isValid = computed(() => {
  const rate = Number(model.value);
  return model.value !== '' && Number.isFinite(rate) && rate > 0;
});

const apply = () => {
  if (isValid.value) emit('apply');
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.send-fee-rate {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 16px 12px 16px;
  padding: 12px 12px 12px 16px;
  border: 1px solid @gray02;
  border-radius: 12px;

  &.active {
    border-color: @primary;
  }

  &__label {
    flex: 1;
    font-size: 14px;
    line-height: 20px;
    color: @primaryLabel;
  }

  &__field {
    display: flex;
    align-items: center;
    gap: 6px;

    input {
      width: 72px;
      height: 32px;
      padding: 0 8px;
      box-sizing: border-box;
      border: 1px solid @gray02;
      border-radius: 8px;
      background: transparent;
      color: @primaryLabel;
      caret-color: @primary;
      font-size: 14px;
      text-align: right;
      outline: none;
      -moz-appearance: textfield;
      appearance: textfield;

      &:focus {
        border-color: @primary;
      }

      &::placeholder {
        color: @tertiaryLabel;
      }
    }

    span {
      font-size: 12px;
      color: @secondaryLabel;
    }
  }

  &__apply {
    height: 32px;
    padding: 0 14px;
    border: 0;
    border-radius: 8px;
    background: @primary;
    color: @white;
    font-weight: 600;
    font-size: 13px;
    cursor: pointer;

    &:disabled {
      background: @darkBg;
      color: @tertiaryLabel;
      cursor: not-allowed;
    }
  }
}
</style>
