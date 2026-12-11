import { defineConfig } from 'vite';
export default defineConfig({
  root: 'frontend',
  server: {
    proxy: Object.fromEntries(['/api', '/camera', '/ws'].map(path => [path, {
      target: 'http://127.0.0.1:8080', ws: path === '/ws',
    }])),
  },
  build: { outDir: '../dist', emptyOutDir: true },
});
