import { defineConfig } from 'vitest/config';

// DB-backed tests: Node environment, real local Supabase stack, no React Native runtime.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/integration/**/*.test.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
