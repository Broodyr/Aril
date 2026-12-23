<template>
  <img :src="LOGO_IMAGE" width="24" height="24" alt="" />
</template>

<script setup lang="ts">
import { LOGO_IMAGE } from '@action/icons/common/logo-image';
</script>

<style scoped>
img {
  display: inline-block;
  vertical-align: middle;
}
</style>
