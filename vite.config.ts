import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.OMASHU_PROXY_TARGET || 'http://127.0.0.1:3000';
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api/lab-benchmarks': { target: env.OMASHU_BENCHMARK_PROXY_TARGET || 'https://omashu-kaveesha-benchmarks.fly.dev', changeOrigin: true, rewrite: path => path.replace('/api/lab-benchmarks', '/api/lab') },
        '/api': { target: apiTarget, changeOrigin: true },
        '/health': { target: apiTarget, changeOrigin: true },
      },
    },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
    },
  };
});
