import { RouteRecordRaw } from 'vue-router';
import NewWallet from './new-wallet.vue';
import CreateWalletUI from './create-wallet/routes';
import RestoreWalletUI from './restore-wallet/routes';
let uiRoutes: RouteRecordRaw[] = [];
uiRoutes = uiRoutes.concat(CreateWalletUI());
uiRoutes = uiRoutes.concat(RestoreWalletUI());
const routes = [...uiRoutes];
// Fork: telemetry is removed, so there's no analytics opt-in screen; Firefox
// starts at the new-wallet screen like the other browsers.
routes.unshift({ path: '/', component: NewWallet, name: 'new-wallet' });
export default routes;
