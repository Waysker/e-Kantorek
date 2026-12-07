// Development helper: opens the group with the bot's session and saves what
// Facebook sends (the page HTML and every GraphQL response), so the parser can
// be written and tested against the real structure. The output has members'
// posts and names: keep it out of the repository and delete it afterwards.
//
//   node capture.mjs <session file> <group URL> <output folder> [scrolls=6] [--headed]
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [stateFile, groupUrl, outDir, scrollsArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const headed = process.argv.includes("--headed");
if (!stateFile || !groupUrl || !outDir) {
  console.error("Usage: node capture.mjs <session file> <group URL> <output folder> [scrolls=6] [--headed]");
  process.exit(1);
}
if (!/^https:\/\/www\.facebook\.com\/groups\/[^/?#]+/.test(groupUrl)) {
  console.error("Group URL must look like https://www.facebook.com/groups/<id or name>/");
  process.exit(1);
}
if (path.resolve(outDir).startsWith(path.resolve(import.meta.dirname, "../../.."))) {
  console.error("Keep the output folder outside the repository.");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: !headed });
const context = await browser.newContext({ storageState: stateFile, locale: "pl-PL", timezoneId: "Europe/Warsaw" });
const page = await context.newPage();

let n = 0;
page.on("response", async (response) => {
  if (!response.url().includes("/api/graphql")) return;
  try {
    const body = await response.text();
    const name = response.request().headers()["x-fb-friendly-name"] ?? "unknown";
    n += 1;
    writeFileSync(path.join(outDir, `graphql-${String(n).padStart(3, "0")}-${name}.txt`), body);
  } catch {
    // Response gone (navigation): skip it.
  }
});

const url = new URL(groupUrl);
url.searchParams.set("sorting_setting", "CHRONOLOGICAL");
await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
if (/login|checkpoint/.test(page.url())) {
  console.error(`Facebook asks to log in again (${new URL(page.url()).pathname}). Run login.mjs.`);
  await browser.close();
  process.exit(2);
}
writeFileSync(path.join(outDir, "page.html"), await page.content());

const scrolls = Number(scrollsArg ?? 6);
for (let i = 0; i < scrolls; i += 1) {
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(3000);
}
await page.screenshot({ path: path.join(outDir, "page.png"), fullPage: false });
await browser.close();
console.log(`Saved page.html, page.png and ${n} GraphQL responses to ${outDir}`);
