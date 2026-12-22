<template>
  <div class="provider-pages__container">
    <div class="provider-pages__wrap">
      <router-view />
    </div>
  </div>
</template>

<style lang="less">
@import '@action/styles/theme.less';
@import '@action/styles/theme-vars.less';
@import '@action/styles/roboto.less';

body {
  width: 100vw;
  height: 100vh;
  margin: 0;
  overflow: hidden;
  font-family: 'Roboto', sans-serif;
  background: @actionBg;
  color: @primaryLabel;
}
.provider-pages {
  &__container {
    width: 100vw;
    height: 100vh;
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
  }
  &__wrap {
    max-width: 460px;
    max-height: 600px;
    width: 100%;
    height: 100%;
    background: @primaryBg;
    box-sizing: border-box;
    position: relative;
    overflow: hidden;
    overflow-wrap: break-word;
  }
}
</style>
