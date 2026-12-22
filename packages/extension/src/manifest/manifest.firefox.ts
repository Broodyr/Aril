import { defineManifest } from '@crxjs/vite-plugin';
import BaseManifest from './manifest.base';
// AMO refuses a version it has seen, so every upload needs a new one. The
// fourth part counts this fork's releases on top of upstream's version.
const FORK_RELEASE = 2;
const firefoxManifest = {
  ...BaseManifest,
  version: `${BaseManifest.version}.${FORK_RELEASE}`,
  manifest_version: 3,
  commands: {
    _execute_browser_action: {
      suggested_key: {
        windows: 'Alt+Shift+E',
        mac: 'Alt+Shift+E',
        chromeos: 'Alt+Shift+E',
        linux: 'Alt+Shift+E',
      },
    },
  },
  background: {
    scripts: ['src/scripts/firefox/background.ts'],
    type: 'module',
    persistent: true,
  },
  web_accessible_resources: [],
  browser_specific_settings: {
    gecko: {
      id: 'enkrypt-minified@broodyr',
      // 140 is the first desktop Firefox with the built-in data consent
      // that data_collection_permissions drives; AMO requires a custom
      // consent screen for anything older.
      strict_min_version: '140.0',
      data_collection_permissions: {
        required: ['financialAndPaymentInfo'],
      },
    },
    gecko_android: {
      strict_min_version: '142.0',
    },
  },
  content_security_policy: {
    extension_pages:
      "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'",
  },
};

export default defineManifest({
  ...(firefoxManifest as any),
});
