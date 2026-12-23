<template>
  <label class="send-consent" role="alert">
    <input v-model="isAgreed" type="checkbox" />
    <span>{{ text }} {{ agree }}</span>
  </label>
</template>

<script setup lang="ts">
defineProps<{
  /** what is unusual */
  text: string;
  /** what a tick stands for */
  agree: string;
}>();
const isAgreed = defineModel<boolean>();
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.send-consent {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 28px 8px 28px;
  padding: 10px 12px;
  border: 1px solid rgba(245, 158, 11, 0.35);
  border-radius: 10px;
  background: rgba(245, 158, 11, 0.1);
  font-size: 13px;
  line-height: 18px;
  color: @primaryLabel;
  overflow-wrap: anywhere;
  cursor: pointer;

  input {
    flex-shrink: 0;
    margin: 2px 0 0;
  }
}
</style>
