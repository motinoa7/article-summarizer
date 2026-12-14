---
description: Type check, unit tests, production build and client bundle scan. Run before any commit or deploy.
allowed-tools: Bash(npm run verify), Bash(npm run typecheck), Bash(npm test), Bash(npm run build), Bash(npm run check:bundle)
---

Run `npm run verify` and report each of its four steps with its own result:

1. type check
2. unit tests (how many passed)
3. production build
4. client bundle scan (how many files, how many findings)

If a step fails, stop there, show the failing output and fix the cause. Do not go on to commit or
deploy. If the bundle scan finds a server-side identifier in client code, fix the import that
pulled it in; never weaken the scan.
