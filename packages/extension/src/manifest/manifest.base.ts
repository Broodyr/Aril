import packageJson from '../../package.json';

const { version } = packageJson;

export default {
  homepage_url: 'https://github.com/Broodyr/Enkrypt-Minified',
  version,
  name: 'Aril',
  short_name: 'Aril',
  description: 'A trimmed-down multichain wallet, forked from Enkrypt',
  permissions: [
    'storage',
    'unlimitedStorage',
    'tabs',
    'clipboardRead',
    'clipboardWrite',
  ],
  action: {
    default_icon: {
      '16': 'assets/img/icons/icon16.png',
      '32': 'assets/img/icons/icon32.png',
      '64': 'assets/img/icons/icon64.png',
      '192': 'assets/img/icons/icon192.png',
    },
    default_title: 'Aril',
    default_popup: 'action.html',
  },
  content_scripts: [],
  icons: {
    16: 'assets/img/icons/icon16.png',
    32: 'assets/img/icons/icon32.png',
    64: 'assets/img/icons/icon64.png',
    192: 'assets/img/icons/icon192.png',
  },
};
