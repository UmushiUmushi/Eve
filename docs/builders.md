# Notes for builders

- The "Dependency audit" check has two halves: `npm audit --audit-level=high` for the bot and `pip-audit -r nlp-service/requirements.txt` for the sidecar. `pip-audit` has no severity threshold, so any finding fails it.
- `vitest` and `@vitest/coverage-v8` pin each other to the exact same version. `npm audit fix` and `npm update` leave them behind without an error; install both in one command instead.
- A workflow that GitHub has already switched off cannot switch itself back on, and a merge does not do it either. Someone with write access runs `gh workflow enable audit.yml` first; from then on its `keep-active` job renews it weekly.
