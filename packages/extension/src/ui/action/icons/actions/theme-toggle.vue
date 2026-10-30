<template>
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
  >
    <!-- Shows the current theme mode: sun, moon, or half-filled circle. -->
    <g v-if="mode === 'light'">
      <circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.8" />
      <path
        d="M12 2.5V4.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M12 19.5V21.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M2.5 12H4.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M19.5 12H21.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M4.6 4.6L6 6"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M18 18L19.4 19.4"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M18 6L19.4 4.6"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <path
        d="M4.6 19.4L6 18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </g>

    <path
      v-else-if="mode === 'dark'"
      d="M21 14.3C20.2 14.6 19.4 14.8 18.5 14.8C14.9 14.8 12 11.9 12 8.3C12 7.4 12.2 6.6 12.5 5.8C9.6 6.7 7.5 9.4 7.5 12.6C7.5 16.6 10.7 19.8 14.7 19.8C17.9 19.8 20.6 17.7 21.5 14.8C21.3 14.6 21.2 14.5 21 14.3Z"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linejoin="round"
      stroke-linecap="round"
    />
    <g v-else>
      <circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8" />
      <path d="M12 4A8 8 0 0 1 12 20Z" fill="currentColor" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import type { ThemeMode } from '@action/store/theme-store';

defineProps<{
  mode: ThemeMode;
}>();
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

svg {
  display: inline-block;
  vertical-align: baseline;
  color: @primaryLabel;
}
</style>
