import { createApp } from 'vue';
import App from './App.vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import routes from './routes';
import * as filters from '@action/utils/filters';
import { createPinia } from 'pinia';
import { connectPopup } from '@/libs/window-promise/popup';

global.WeakMap = WeakMap;

if (import.meta.env.DEV) {
  globalThis.__ENKRYPT_DEBUG_LOG_CONF__ = import.meta.env.VITE_DEBUG_LOG;
}

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

const pinia = createPinia();
const app = createApp(App);

app.use(router).use(pinia);

app.config.globalProperties.$filters = filters;

app.mount('#app');
// Fork: a popup has nothing to go back to, so each view replaces the last.
connectPopup(route => router.replace(route));
