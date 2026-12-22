import { CrxPlugin } from '@crxjs/vite-plugin';

function transFormManifest(): CrxPlugin {
  return {
    name: 'crx:enkrypt:transform-manifest',
    enforce: 'post',
    renderCrxManifest(manifest) {
      manifest.content_scripts = [
        {
          matches: ['file://*/*', 'http://*/*', 'https://*/*'],
          js: ['scripts/contentscript.js'],
          run_at: 'document_start',
          all_frames: false,
        },
      ] as any;
      if (process.env.BROWSER !== 'opera') {
        manifest.content_scripts?.push({
          matches: ['file://*/*', 'http://*/*', 'https://*/*'],
          js: ['scripts/inject.js'],
          run_at: 'document_start',
          all_frames: false,
          world: 'MAIN',
        } as any);
      }
      return manifest;
    },
  };
}
export default transFormManifest;
