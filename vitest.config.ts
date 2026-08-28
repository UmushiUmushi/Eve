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
      // Known gap: seven files that orchestrate live discord.js objects —
      // preview, detect, delete, create, context-menus, setup, general. Covering
      // them means hand-building fakes for Interaction, Message, Guild and
      // ThreadChannel, and those fakes encode assumptions about discord.js that
      // can drift from the real library without any test failing. That is a
      // test that reports confidence it does not have.
      //
      // Everything reachable without that harness is covered: util 98%,
      // database 95%, parser 100%, and the pure event modules at 100%.
      thresholds: {
        lines: 37,
        functions: 66,
        branches: 32,
        statements: 37,
      },
    },
  },
});
