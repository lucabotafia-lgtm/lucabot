import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    env: { DATABASE_URL: process.env.DATABASE_URL_TEST ?? 'postgres://postgres@localhost:5433/lucabot_test', TZ: 'UTC' }
  }
});
