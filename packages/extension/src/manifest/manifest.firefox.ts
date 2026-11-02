import { defineManifest } from '@crxjs/vite-plugin';
import BaseManifest from './manifest.base';
const firefoxManifest = {
  ...BaseManifest,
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
      strict_min_version: '128.0',
      data_collection_permissions: {
        required: ['financialAndPaymentInfo'],
      },
    },
  },
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  },
};

export default defineManifest({
  ...(firefoxManifest as any),
});
