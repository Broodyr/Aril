import packageJson from '../../package.json';

const { version } = packageJson;

export default {
  homepage_url: 'https://github.com/Broodyr/Enkrypt-Minified',
  version,
  name: 'Enkrypt Minified',
  short_name: 'Enkrypt Minified',
  description: 'A trimmed-down fork of the Enkrypt multichain wallet',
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
    default_title: 'Enkrypt Minified',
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
