import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/__tests__/**',
        'src/index.ts',          // wiring only; exercised by the compose smoke test
        'src/health-check.ts',   // process entrypoint
        'src/database/cli.ts',   // operator tool
        'src/types.ts',
      ],
      // A ratchet, not a target: set just below current coverage so a drop
      // fails CI. Raise these as coverage grows; never lower them to go green.
      //
      // Known gap: the Discord interaction handlers (preview, delete, detect,
      // context-menus, setup) are largely uncovered — they need an interaction
      // mocking harness. Everything pure or database-backed is well covered.
      thresholds: {
        lines: 28,
        functions: 57,
        branches: 20,
        statements: 29,
      },
    },
  },
});
