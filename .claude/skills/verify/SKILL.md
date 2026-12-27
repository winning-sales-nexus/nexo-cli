---
name: verify
description: Verify a change to the Nexo CLI before opening or merging a PR with the static gate, build, and compiled binary checks.
---

# Verify — nexo-cli

Run from the repository root once the change settles.

1. **Static gate and build:**
   - `npm run check && npm run build` (formatting, ESLint including `local/no-hand-command`, typecheck, Vitest, and compiled `dist/main.js`).
   - `node dist/main.js --version` to confirm the built entry point starts cleanly.
   - When commands, flags, or descriptions changed: `npm run reference -- --out /tmp/nexo-reference.json` (remove the temp file afterwards) because `prepublishOnly` generates `reference.json` for the published package and downstream docs.
2. **Exercise the built CLI and try to break it** (skip binary runs for docs-only or test-only edits):
   - Isolate credentials with `XDG_CONFIG_HOME=$(mktemp -d)` so real tokens in `~/.config/nexo/credentials.json` stay untouched, and remove the temporary directory when done.
   - For commands that call the API, point `NEXO_API_URL=http://127.0.0.1:<port>` (loopback HTTP is allowed; remote URLs require HTTPS) and a dummy `NEXO_TOKEN` at a disposable local HTTP server so you test the real HTTP client, catalog loading, and error formatting without touching production.
   - Pick three to five attacks this diff invites:
     - unknown or malformed flags and commands (expect exit code `2`, plus the catalog hint for unknown commands)
     - `--json` with piped stdout/stderr (stdout stays valid JSON; notices and `problem+json` errors stay on stderr)
     - missing credentials and HTTP status mapping (`401` → `3`, `403` → `4`, `404` → `5`, `429` → `6`)
     - non-TTY or cancelled interactive flows (empty stdin, aborted confirmation, missing required reason)
     - running the same mutating/profile command twice, odd or huge input, or `--profile` / `NEXO_PROFILE` overrides
3. **Report what you ran and what it showed:**
   - List the commands run, observed output/exit codes, and anything left unchecked (such as live OAuth browser login or production endpoints).
   - If the build or binary fails to start, report the exact error instead of falling back to unit tests alone.
