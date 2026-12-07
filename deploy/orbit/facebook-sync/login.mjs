// Logs the bot's Facebook account in once, by hand, and saves the session
// (cookies) for the bot. Run on a PC with a screen:
//
//   node login.mjs <path to the session file, outside the repo>
//
// A browser window opens: log in, pass any check Facebook shows, open the group,
// then come back to the terminal and press Enter. The session file is a secret
// (it works like a password): move it to orbit with /keepass, never commit it.
import { chromium } from "playwright";
import { createInterface } from "node:readline/promises";
import path from "node:path";

const target = process.argv[2];
if (!target) {
  console.error("Usage: node login.mjs <session file, e.g. C:/Users/<you>/.ekantorek/facebook-state.json>");
  process.exit(1);
}
if (path.resolve(target).startsWith(path.resolve(import.meta.dirname, "../../.."))) {
  console.error("Keep the session file outside the repository.");
  process.exit(1);
}

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({ locale: "pl-PL", timezoneId: "Europe/Warsaw" });
const page = await context.newPage();
await page.goto("https://www.facebook.com/");

const rl = createInterface({ input: process.stdin, output: process.stdout });
await rl.question("Log in in the window, open the group, then press Enter here… ");
rl.close();

await context.storageState({ path: target });
await browser.close();
console.log(`Session saved to ${target}`);
