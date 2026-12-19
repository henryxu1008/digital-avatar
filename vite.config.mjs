import {uiLanguagePlugin} from './ui-language-plugin.mjs';

// Keep the first browser navigation stable by prebundling React's JSX runtimes.
export default {
  plugins: [uiLanguagePlugin()],
  // Keep unrelated PostCSS configuration in parent directories out of this project.
  css: {postcss: {plugins: []}},
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']
  }
};
