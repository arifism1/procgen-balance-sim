import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: { input: { main: 'index.html', lab: 'lab.html' } },
  },
  server: { port: 5104, strictPort: true },
  preview: { port: 5204, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
});
