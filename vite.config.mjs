// Keep the first browser navigation stable by prebundling React's JSX runtimes.
export default {
  css: {postcss: {plugins: []}},
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']
  }
};
