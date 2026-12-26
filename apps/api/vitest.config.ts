import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: {
    alias: { '@lucabot/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) }
  },
  test: {
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? 'postgres://postgres@localhost:5433/lucabot_test',
      NODE_ENV: 'test', WA_TRANSPORT: 'fake', DEV_LOGIN: '1', WEB_URL: 'http://localhost:3000',
      WA_VERIFY_TOKEN: 'test-verify', GEMINI_API_KEY: '', TZ: 'UTC'
    }
  }
});
