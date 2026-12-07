// Copies the Facebook group into Kantorek (docs/ops/kantorek-feed.md →
// Automatyczna kopia z Facebooka). Opens the group with the bot account's
// session, reads the newest posts, opens a post when Facebook counts more
// comments than the feed showed, and sends each post to sync_facebook_post.
//
// Env: FACEBOOK_STATE_FILE (session from login.mjs; refreshed cookies are saved
// back), FACEBOOK_GROUP_ID, FACEBOOK_SYNC_SINCE (ISO date: older posts are left
// alone), SUPABASE_URL, SUPABASE_SECRET_KEY (service_role).
// Optional: FACEBOOK_SYNC_SCROLLS (default 3), FACEBOOK_SYNC_COMMENT_DAYS (30).
//
//   node sync.mjs            sends to Supabase
//   node sync.mjs --dry-run  prints the posts instead (no Supabase env needed)
//
// Exit codes: 0 ok, 1 error, 3 Facebook wants the bot to log in again (the
// bot stops; it never tries to get past a check or CAPTCHA).
import { chromium } from "playwright";

import { collectComments, collectPosts, docsFromGraphql, docsFromHtml } from "./lib/parse.mjs";

const EXIT_LOGIN = 3;
const dryRun = process.argv.includes("--dry-run");

function env(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === "") {
    console.error(`Missing ${name}`);
    process.exit(1);
  }
  return value;
}

const stateFile = env("FACEBOOK_STATE_FILE");
const groupId = env("FACEBOOK_GROUP_ID");
const since = new Date(env("FACEBOOK_SYNC_SINCE"));
const scrolls = Number(env("FACEBOOK_SYNC_SCROLLS", "3"));
const commentDays = Number(env("FACEBOOK_SYNC_COMMENT_DAYS", "30"));
if (!/^\d+$/.test(groupId) || Number.isNaN(since.getTime())) {
  console.error("FACEBOOK_GROUP_ID must be the numeric group id and FACEBOOK_SYNC_SINCE an ISO date");
  process.exit(1);
}
const supabaseUrl = dryRun ? "" : env("SUPABASE_URL").replace(/\/$/, "");
const supabaseKey = dryRun ? "" : env("SUPABASE_SECRET_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class LoginRequired extends Error {}

function assertLoggedIn(page) {
  const { pathname } = new URL(page.url());
  if (/^\/(login|checkpoint|recover|two_step_verification)/.test(pathname)) {
    throw new LoginRequired(`Facebook shows ${pathname}`);
  }
}

async function openAndCollect(page, url, docs, scrollCount) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await pause(4000);
  assertLoggedIn(page);
  docs.push(...docsFromHtml(await page.content()));
  for (let i = 0; i < scrollCount; i += 1) {
    await page.mouse.wheel(0, 4000);
    await pause(2500);
  }
}

async function sendPost(post) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/sync_facebook_post`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p: post }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState: stateFile, locale: "pl-PL", timezoneId: "Europe/Warsaw" });
  const page = await context.newPage();
  const docs = [];
  let capture = docs;
  page.on("response", async (response) => {
    if (!response.url().includes("/api/graphql")) return;
    const target = capture;
    try {
      target.push(...docsFromGraphql(await response.text()));
    } catch {
      // Response gone (navigation): skip it.
    }
  });

  try {
    await openAndCollect(
      page,
      `https://www.facebook.com/groups/${groupId}/?sorting_setting=CHRONOLOGICAL`,
      docs,
      scrolls,
    );
    const posts = collectPosts(docs, groupId).filter((post) => new Date(post.createdAt) >= since);
    if (collectPosts(docs, groupId).length === 0) {
      // Logged in pages always show posts; none at all means Facebook changed
      // the page or the bot lost access to the group.
      throw new Error("No posts found in the group feed");
    }

    const commentsSince = Date.now() - commentDays * 86_400_000;
    for (const post of posts) {
      if (post.commentTotal <= post.comments.length || new Date(post.createdAt).getTime() < commentsSince) continue;
      const postDocs = [];
      capture = postDocs;
      await openAndCollect(page, post.externalUrl ?? `https://www.facebook.com/groups/${groupId}/posts/${post.externalId}/`, postDocs, 1);
      capture = docs;
      const known = new Set(post.comments.map((comment) => comment.externalId));
      for (const { postId, ...comment } of collectComments(postDocs)) {
        if ((postId === null || postId === post.externalId) && !known.has(comment.externalId)) {
          post.comments.push(comment);
          known.add(comment.externalId);
        }
      }
      post.comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }

    // Oldest first, so the app (and push) sees them in the order they were written.
    posts.reverse();
    const summary = { created: 0, updated: 0, skipped: 0, newComments: 0, failed: 0 };
    for (const { commentTotal, ...post } of posts) {
      if (dryRun) {
        console.log(JSON.stringify(post));
        continue;
      }
      try {
        const result = await sendPost(post);
        summary[result.status] += 1;
        summary.newComments += result.newComments ?? 0;
      } catch (error) {
        summary.failed += 1;
        console.error(`Post ${post.externalId} (${post.createdAt}): ${error.message}`);
      }
    }
    await context.storageState({ path: stateFile });
    console.log(`Facebook sync: ${posts.length} post(s) since ${since.toISOString().slice(0, 10)}`, dryRun ? "(dry run)" : summary);
    return summary.failed ? 1 : 0;
  } finally {
    await browser.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof LoginRequired) {
    console.error(`${error.message}: log the bot account in again (login.mjs) and replace the session file.`);
    process.exitCode = EXIT_LOGIN;
  } else {
    console.error(error);
    process.exitCode = 1;
  }
}
