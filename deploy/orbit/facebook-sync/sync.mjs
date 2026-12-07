// Copies the Facebook group into Kantorek (docs/ops/kantorek-feed.md →
// Automatyczna kopia z Facebooka). Opens the group with the bot account's
// session and reads the newest posts. A post is opened when Facebook counts
// more comments than the feed showed, or when its likes or poll voters have to
// be read (never read yet, or fresh and the count changed). Then each post goes
// to sync_facebook_post, each list of likes to sync_facebook_reactions, each
// poll's voters to sync_facebook_poll_voters, and members linked to Facebook
// without a photo get their Facebook photo.
//
// Env: FACEBOOK_STATE_FILE (session from login.mjs; refreshed cookies are saved
// back), FACEBOOK_GROUP_ID, FACEBOOK_SYNC_SINCE (ISO date: older posts are left
// alone), SUPABASE_URL, SUPABASE_SECRET_KEY (service_role).
// Optional: FACEBOOK_SYNC_SCROLLS (3), FACEBOOK_SYNC_COMMENT_DAYS (30),
// FACEBOOK_SYNC_LIKE_DAYS (14: until then a changed count is read again),
// FACEBOOK_SYNC_POST_VISITS (6 posts opened per run), FACEBOOK_SYNC_AVATARS (2
// profiles per run).
//
//   node sync.mjs            sends to Supabase
//   node sync.mjs --dry-run  prints the posts instead (no Supabase env needed;
//                            reads no likes or photos)
//
// Exit codes: 0 ok, 1 error, 3 Facebook wants the bot to log in again (the
// bot stops; it never tries to get past a check or CAPTCHA).
//
// The bot only reads. It clicks two things: the reaction icons next to a post's
// like count ("See who reacted to this"), never "Like"/"React" buttons, and the
// percentage next to a poll option (its list of voters), never the option.
import { chromium } from "playwright";

import { readPollVoters } from "./lib/polls.mjs";
import { readReactions, scrollReactions } from "./lib/reactions.mjs";
import {
  collectComments,
  collectPeople,
  collectPosts,
  collectReactors,
  docsFromGraphql,
  docsFromHtml,
  profilePhotoUrl,
} from "./lib/parse.mjs";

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
const likeDays = Number(env("FACEBOOK_SYNC_LIKE_DAYS", "14"));
const postVisits = Number(env("FACEBOOK_SYNC_POST_VISITS", "6"));
const avatarVisits = Number(env("FACEBOOK_SYNC_AVATARS", "2"));
if (!/^\d+$/.test(groupId) || Number.isNaN(since.getTime())) {
  console.error("FACEBOOK_GROUP_ID must be the numeric group id and FACEBOOK_SYNC_SINCE an ISO date");
  process.exit(1);
}
const supabaseUrl = dryRun ? "" : env("SUPABASE_URL").replace(/\/$/, "");
const supabaseKey = dryRun ? "" : env("SUPABASE_SECRET_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DAY = 86_400_000;

class LoginRequired extends Error {}

function assertLoggedIn(page) {
  const { pathname } = new URL(page.url());
  if (/^\/(login|checkpoint|recover|two_step_verification)/.test(pathname)) {
    throw new LoginRequired(`Facebook shows ${pathname}`);
  }
}

async function open(page, url, docs, scrollCount = 0) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await pause(4000);
  assertLoggedIn(page);
  docs.push(...docsFromHtml(await page.content()));
  for (let i = 0; i < scrollCount; i += 1) {
    await page.mouse.wheel(0, 4000);
    await pause(2500);
  }
}

async function rpc(name, args) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function storage(method, path, body) {
  const response = await fetch(`${supabaseUrl}/storage/v1/object/avatars/${path}`, {
    method,
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      ...(body ? { "Content-Type": "image/jpeg", "x-upsert": "false" } : {}),
    },
    body,
  });
  if (!response.ok) throw new Error(`storage ${method} ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState: stateFile, locale: "pl-PL", timezoneId: "Europe/Warsaw" });
  const page = await context.newPage();
  let capture = [];
  let reactionCapture = null;
  let pollCapture = null;
  page.on("response", async (response) => {
    if (!response.url().includes("/api/graphql")) return;
    const target = capture;
    const friendlyName = response.request().headers()["x-fb-friendly-name"] ?? "";
    const reactions = /Reactions/i.test(friendlyName) ? reactionCapture : null;
    const polls = /PollVoter/i.test(friendlyName) ? pollCapture : null;
    try {
      const docs = docsFromGraphql(await response.text());
      target.push(...docs);
      reactions?.push(...docs);
      polls?.push(...docs);
    } catch {
      // Response gone (navigation): skip it.
    }
  });

  try {
    const feedDocs = [];
    capture = feedDocs;
    await open(page, `https://www.facebook.com/groups/${groupId}/?sorting_setting=CHRONOLOGICAL`, feedDocs, scrolls);
    const allPosts = collectPosts(feedDocs, groupId);
    if (allPosts.length === 0) {
      // Logged in pages always show posts; none at all means Facebook changed
      // the page or the bot lost access to the group.
      throw new Error("No posts found in the group feed");
    }
    const posts = allPosts.filter((post) => new Date(post.createdAt) >= since);

    const likeState = new Map();
    const pollState = new Map();
    if (!dryRun) {
      const ids = { p_external_ids: posts.map((p) => p.externalId) };
      for (const row of await rpc("facebook_likes_state", ids)) likeState.set(row.external_id, row);
      for (const row of await rpc("facebook_poll_state", ids)) pollState.set(row.external_id, row);
    }
    const now = Date.now();
    const reactorLists = new Map();
    const voterLists = new Map();
    let visits = 0;
    for (const post of posts) {
      const age = now - new Date(post.createdAt).getTime();
      const state = likeState.get(post.externalId);
      const likesStale = !state?.likes_synced_at || (state.likes_synced_count !== post.likeCount && age < likeDays * DAY);
      if (!dryRun && likesStale && post.likeCount === 0) reactorLists.set(post.externalId, []);
      const needLikes = !dryRun && likesStale && post.likeCount > 0;
      const needComments = post.commentTotal > post.comments.length && age < commentDays * DAY;
      const votes = (post.poll?.options ?? []).reduce((sum, option) => sum + option.votes, 0);
      const polled = pollState.get(post.externalId);
      const votersStale = Boolean(post.poll)
        && (!polled?.poll_voters_synced_at || (polled.poll_voters_synced_count !== votes && age < likeDays * DAY));
      if (!dryRun && votersStale && votes === 0) voterLists.set(post.externalId, { votes, options: [] });
      const needVoters = !dryRun && votersStale && votes > 0;
      if (!needLikes && !needComments && !needVoters) continue;
      if (visits >= postVisits) continue;
      visits += 1;

      const postDocs = [];
      capture = postDocs;
      await open(page, post.externalUrl ?? `https://www.facebook.com/groups/${groupId}/posts/${post.externalId}/`, postDocs);
      const known = new Set(post.comments.map((comment) => comment.externalId));
      for (const { postId, ...comment } of collectComments(postDocs)) {
        if ((postId === null || postId === post.externalId) && !known.has(comment.externalId)) {
          post.comments.push(comment);
          known.add(comment.externalId);
        }
      }
      post.comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      if (needVoters) {
        const pollDocs = [];
        pollCapture = pollDocs;
        const { options, complete } = await readPollVoters(page, pollDocs, post.poll.options);
        pollCapture = null;
        // Not saved when incomplete: read again next time.
        if (complete) voterLists.set(post.externalId, { votes, options });
        else console.error(`Post ${post.externalId}: poll voters not read (${options.length} option(s))`);
      }

      if (needLikes) {
        const reactionDocs = [];
        reactionCapture = reactionDocs;
        if (await readReactions(page)) await scrollReactions(page, reactionDocs);
        reactionCapture = null;
        const { reactors, hasMore } = collectReactors(reactionDocs);
        // Not saved when incomplete or empty: read again next time.
        if (reactors.length && !hasMore) reactorLists.set(post.externalId, reactors);
        else console.error(`Post ${post.externalId}: likes not read (${reactors.length} of ${post.likeCount}${hasMore ? ", more left" : ""})`);
      }
    }
    capture = [];

    // Oldest first, so the app (and push) sees them in the order they were written.
    posts.reverse();
    const summary = { created: 0, updated: 0, skipped: 0, newComments: 0, likeLists: 0, voterLists: 0, avatars: 0, failed: 0 };
    for (const { commentTotal, ...post } of posts) {
      if (dryRun) {
        console.log(JSON.stringify(post));
        continue;
      }
      try {
        const result = await rpc("sync_facebook_post", { p: post });
        summary[result.status] += 1;
        summary.newComments += result.newComments ?? 0;
        const reactors = reactorLists.get(post.externalId);
        if (reactors && result.status !== "skipped") {
          await rpc("sync_facebook_reactions", { p_external_id: post.externalId, p_like_count: post.likeCount, p_reactors: reactors });
          summary.likeLists += 1;
        }
        const voters = voterLists.get(post.externalId);
        if (voters && result.status !== "skipped") {
          await rpc("sync_facebook_poll_voters", { p_external_id: post.externalId, p_vote_count: voters.votes, p_options: voters.options });
          summary.voterLists += 1;
        }
      } catch (error) {
        summary.failed += 1;
        console.error(`Post ${post.externalId} (${post.createdAt}): ${error.message}`);
      }
    }

    if (!dryRun && avatarVisits > 0) {
      const people = collectPeople(posts, [
        ...reactorLists.values(),
        ...[...voterLists.values()].flatMap((list) => list.options.map((option) => option.voters)),
      ]);
      const candidates = await rpc("facebook_avatar_candidates", { p_people: people });
      for (const { fb_user_id: fbId, profile_id: profileId } of candidates.slice(0, avatarVisits)) {
        try {
          const profileDocs = [];
          capture = profileDocs;
          await open(page, `https://www.facebook.com/profile.php?id=${fbId}`, profileDocs);
          capture = [];
          const url = profilePhotoUrl(profileDocs);
          let path = null;
          if (url) {
            const image = await fetch(url);
            if (image.ok && (image.headers.get("content-type") ?? "").startsWith("image/jpeg")) {
              path = `${profileId}/facebook-${Date.now()}.jpg`;
              await storage("POST", path, Buffer.from(await image.arrayBuffer()));
            }
          }
          const applied = await rpc("apply_facebook_avatar", { p_profile_id: profileId, p_path: path });
          if (path && !applied) await storage("DELETE", path).catch(() => {});
          if (applied) summary.avatars += 1;
        } catch (error) {
          if (error instanceof LoginRequired) throw error;
          summary.failed += 1;
          console.error(`Avatar for ${profileId}: ${error.message}`);
        }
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
