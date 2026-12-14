---
description: Check a deployment end to end through its public surface, then read what the function logged.
argument-hint: [deployment URL]
allowed-tools: Bash(node scripts/smoke.mjs:*)
---

Target: `$ARGUMENTS`, or the live URL at the top of `README.md` when no argument is given.

1. Run `node scripts/smoke.mjs <target>` and report every PASS and FAIL line as printed.
2. If the Vercel MCP server is connected, read the runtime logs of the last ten minutes for this
   project and confirm that each request in the smoke run left one JSON line with the expected
   `event` (`refused`, `summarized` or `cache_hit`) and no `internal_error`.
3. If anything failed, say which step, quote the log line by its reference id, and stop. Do not
   redeploy or change data to make the check pass.
