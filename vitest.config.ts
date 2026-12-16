import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/env.ts'],
    fileParallelism: false, // os testes de integração compartilham o mesmo MySQL
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
