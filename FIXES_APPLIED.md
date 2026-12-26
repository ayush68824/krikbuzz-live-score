# Krikbuzz Live — review fixes

This package is a cleaned source distribution. It intentionally excludes local `.env`, `node_modules`, generated frontend output, and local SQLite runtime data. Keep your own `.env` locally; `.env.example` is the safe template to commit.

## Changes in this revision

- Added `.env.example` with placeholders and documented environment variables.
- Strengthened `.gitignore` to ignore `.env` variants while allowing `.env.example` to be committed.
- Removed bundled dependencies, local SQLite database/WAL files, `.env`, and generated build output from the distribution archive.
- Added an Ask the Match per-user limit of 10 questions per minute and a 500-character input limit.
- Added periodic cleanup for in-memory chat rate-limit entries.
- Added API tests for health, signup, login, authenticated profile access, and fan/admin simulator permissions.
- Updated the test command to discover all test files.
- Corrected the README verification log so it does not claim unrun build/smoke/load tests passed.

## Verification performed for this revision

- `node --check` passed for changed server and API test files.
- Existing pure cricket/contract tests passed: 7/7.
- Full `npm test` could not be completed in the authoring environment because the ZIP originally contained a platform-specific native `better-sqlite3` binary. A clean dependency installation timed out in this environment. Run `npm ci` and then `npm test` on your Windows/macOS/Linux development machine to verify the added API integration tests.
- Production build, smoke test, and 50-client WebSocket test remain to be run in the target environment after clean dependency installation.
