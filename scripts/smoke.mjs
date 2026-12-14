// End-to-end check of a running deployment, through its public surface only.
//
//   node scripts/smoke.mjs https://<deployment-url>
//
// It saves at most one new row (a public encyclopedia article); a second run
// is answered from the table.
const base = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https?:\/\//.test(base)) {
  console.error("Usage: node scripts/smoke.mjs https://<deployment-url>");
  process.exit(1);
}

const ARTICLE = "https://en.wikipedia.org/wiki/Sourdough";
let failed = 0;

function report(ok, name, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function post(url) {
  const response = await fetch(`${base}/api/summarize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

const home = await fetch(`${base}/`);
const homeHtml = await home.text();
report(home.status === 200 && homeHtml.includes("Saved summaries"), "the page loads", `status ${home.status}`);
report(
  !/service_role|sb_secret_|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./.test(homeHtml),
  "the page carries no key-shaped string",
);

const health = await fetch(`${base}/api/health`);
const healthBody = await health.json().catch(() => ({}));
report(health.status === 200 && healthBody.ok === true, "the function reaches the database", `status ${health.status}, ${healthBody.summaries} rows`);

const internal = await post("http://169.254.169.254/latest/meta-data/");
report(internal.status === 400 && internal.body.code === "private_host", "an internal address is refused", `${internal.status} ${internal.body.code}`);

const scheme = await post("ftp://example.com/file");
report(scheme.status === 400 && scheme.body.code === "scheme", "a non-web scheme is refused", `${scheme.status} ${scheme.body.code}`);

const empty = await post("   ");
report(empty.status === 400 && empty.body.code === "empty", "an empty link is refused", `${empty.status} ${empty.body.code}`);

const first = await post(ARTICLE);
const firstOk = (first.status === 200 || first.status === 201) && (first.body.summary?.summary ?? "").length > 80;
report(firstOk, "a real article is summarized and saved", `status ${first.status}, cached ${first.body.cached}`);
if (!firstOk) console.log(`      ${JSON.stringify(first.body).slice(0, 200)}`);

const second = await post(`${ARTICLE}?utm_source=smoke#top`);
report(
  second.status === 200 && second.body.cached === true && second.body.summary?.id === first.body.summary?.id,
  "the same link again is answered from the table",
  `status ${second.status}, cached ${second.body.cached}`,
);

const viaRedirect = await post(ARTICLE.replace("https://", "http://"));
report(
  viaRedirect.status === 200 && viaRedirect.body.cached === true && viaRedirect.body.summary?.id === first.body.summary?.id,
  "another spelling that redirects to it shares the same row",
  `status ${viaRedirect.status}, cached ${viaRedirect.body.cached}`,
);

const after = await (await fetch(`${base}/`)).text();
report(after.includes("en.wikipedia.org"), "the saved summary is listed after a reload");

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
