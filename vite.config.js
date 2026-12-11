import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  define: { __VERSAO__: JSON.stringify(process.env.VERSAO || 'dev') },
  build: { outDir: 'dist', target: 'es2020' }
});
