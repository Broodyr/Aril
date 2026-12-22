import { createRouter, createWebHashHistory } from 'vue-router';
import AddNetwork from '@action/views/add-network/index.vue';
import NetworkActivity from '@action/views/network-activity/index.vue';
import NetworkAssets from '@action/views/network-assets/index.vue';
import NetworkDApps from '@action/views/network-dapps/index.vue';
import LockScreen from '@action/views/lock-screen/index.vue';
import Intro from '@action/views/intro/index.vue';
import VerifyTransaction from '@action/views/verify-transaction/index.vue';
import SendTransaction from '@action/views/send-transaction/index.vue';
import Portfolio from '@action/views/portfolio/index.vue';

const routes = {
  intro: {
    path: '/',
    components: {
      view: Intro,
    },
    name: 'intro-screen',
  },
  locked: {
    path: '/locked',
    components: {
      view: LockScreen,
    },
    name: 'lock-screen',
  },
  activity: {
    path: '/activity/:id?',
    components: {
      view: NetworkActivity,
    },
    name: 'activity',
  },
  assets: {
    path: '/assets/:id?',
    components: {
      view: NetworkAssets,
    },
    name: 'assets',
  },
  dapps: {
    path: '/dapps/:id?',
    components: {
      view: NetworkDApps,
    },
    name: 'dapps',
  },
  send: {
    path: '/send/:id/:tokenData?',
    components: {
      view: SendTransaction,
    },
    name: 'send-transaction',
  },
  verify: {
    path: '/verify-transaction/:id?',
    components: {
      view: VerifyTransaction,
    },
    name: 'verify-transaction',
  },
  // Fork (WP7): every pinned network's balances in one list.
  portfolio: {
    path: '/portfolio',
    components: {
      view: Portfolio,
    },
    name: 'portfolio',
  },
  addNetwork: {
    path: '/add-network',
    components: {
      view: AddNetwork,
    },
    name: 'add-network',
  },
};

export default createRouter({
  history: createWebHashHistory(),
  routes: Object.values(routes),
});

export { routes };
