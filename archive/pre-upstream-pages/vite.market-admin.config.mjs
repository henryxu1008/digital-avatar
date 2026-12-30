import {fileURLToPath} from 'node:url';
import {uiLanguagePlugin} from './ui-language-plugin.mjs';

// Separate build root, with no demo data, Studio assets or teaching bootstrap.
export default {
 root:'market-admin',base:'/admin/',publicDir:false,
 plugins:[uiLanguagePlugin()],
 resolve:{dedupe:['react','react-dom'],alias:{'/src/i18n':fileURLToPath(new URL('./src/i18n.ts',import.meta.url))}},
 css:{postcss:{plugins:[]}},
 build:{outDir:'../dist-admin',emptyOutDir:true,
  rollupOptions:{output:{manualChunks:id=>id.endsWith('/src/ui-translations.ts')?'translations':undefined}}},
};
