<template>
  <svg
    :height="height"
    viewBox="0 0 92 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label="Aril"
  >
    <image :href="LOGO_IMAGE" width="32" height="32" />
    <g
      stroke="var(--enkrypt-primaryText)"
      stroke-width="4.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M43 26L51 6.5L59 26M46.4 19.4H55.6" />
      <path d="M67 26V13.5M67 19.5C67 15.6 69.4 13.4 73.2 13.5" />
      <path d="M79.6 26V13.5" />
      <path d="M88 26V6.5" />
    </g>
    <path
      d="M78.8 2.6C81.6 3.7 83 6 82.3 8C81.8 9.4 80.3 10 79 9.5C76.9 8.8 76.8 5.6 78.8 2.6Z"
      fill="var(--enkrypt-seed)"
    />
  </svg>
</template>

<script setup lang="ts">
import { LOGO_IMAGE } from '@action/icons/common/logo-image';

withDefaults(defineProps<{ height?: number }>(), { height: 22 });
</script>

<style scoped>
svg {
  display: inline-block;
  vertical-align: baseline;
}
</style>
