// Proves the rule "no API keys in the client": scans every file the browser
// can download after `next build` for anything that belongs on the server.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = path.join(import.meta.dirname, "..", ".next", "static");

const FORBIDDEN = [
  [/supabase/i, "a Supabase reference"],
  [/service_role|sb_secret_|sb_publishable_/i, "a Supabase key marker"],
  [/ai-gateway\.vercel\.sh|AI_GATEWAY|OIDC_TOKEN/i, "an AI Gateway reference"],
  [/chat\/completions|SUMMARY_MODEL/i, "a model call reference"],
  [/postgres(ql)?:\/\//i, "a database connection string"],
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, "a JWT-shaped string"],
];

async function* walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

let scanned = 0;
const findings = [];

try {
  for await (const file of walk(root)) {
    if (!/\.(js|mjs|css|json|map|txt)$/.test(file)) continue;
    scanned++;
    const text = await readFile(file, "utf8");
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(text)) findings.push(`${path.relative(root, file)}: ${label}`);
    }
  }
} catch (error) {
  console.error(`Could not read ${root}. Run \`npm run build\` first. (${error.code ?? error.message})`);
  process.exit(1);
}

if (scanned === 0) {
  console.error("No client files were found to scan. Run `npm run build` first.");
  process.exit(1);
}

console.log(`client bundle: ${scanned} files scanned, ${findings.length} findings`);
for (const finding of findings) console.error(`  ${finding}`);
process.exit(findings.length === 0 ? 0 : 1);
