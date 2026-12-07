// Reading who voted for each option of the poll on an open post page (used by
// sync.mjs). Clicks only the percentage next to an option ("<option>, 37% of
// the votes"), which opens its list of voters; never the option itself (that
// would vote).
import { collectPollVoters } from "./parse.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VOTERS_BUTTON = '[aria-label$="of the votes"], [aria-label*="głosów" i], [aria-label*="głosy" i]';

async function closeTopDialog(page) {
  const close = page.locator('[role="dialog"]').last().locator('[aria-label="Close"], [aria-label="Zamknij"]').first();
  if (await close.count()) await close.click().catch(() => {});
  else await page.keyboard.press("Escape");
  await pause(1200);
}

/**
 * Opens the voters of every option with votes and scrolls each list to its
 * end. pollDocs collects the voter responses (sync.mjs routes them there).
 * Returns { options, complete }: complete is false when an option with votes
 * could not be opened or read to its end.
 * options: [{ label, votes }] from the post, to skip options without votes.
 */
export async function readPollVoters(page, pollDocs, options) {
  const dialogs = page.locator('[role="dialog"]');
  const scope = (await dialogs.count()) ? dialogs.last() : page;
  // Long polls hide options under "See All (4)".
  const seeAll = scope.locator('[role="button"]').filter({ hasText: /^(See All|Zobacz wszystkie)\b/ }).first();
  if (await seeAll.count()) {
    await seeAll.scrollIntoViewIfNeeded().catch(() => {});
    await seeAll.click().catch(() => {});
    await pause(2000);
  }
  const buttons = scope.locator(VOTERS_BUTTON);
  const count = await buttons.count();
  const withVotes = options.filter((option) => option.votes > 0);
  let opened = 0;
  for (let i = 0; i < count; i += 1) {
    const button = buttons.nth(i);
    const label = (await button.getAttribute("aria-label")) ?? "";
    const option = withVotes.find((o) => label.startsWith(`${o.label},`));
    if (!option) continue;
    await button.scrollIntoViewIfNeeded().catch(() => {});
    await pause(600);
    const box = await button.boundingBox();
    if (!box) continue;
    const before = pollDocs.length;
    // The right end of the row is the percentage, away from the checkbox.
    await page.mouse.click(box.x + box.width - 8, box.y + box.height / 2);
    await pause(3000);
    if (pollDocs.length === before) {
      await closeTopDialog(page);
      continue;
    }
    opened += 1;
    for (let j = 0; j < 15 && collectPollVoters(pollDocs).hasMore; j += 1) {
      const loaded = pollDocs.length;
      const list = page.locator('[role="dialog"]').last();
      const listBox = await list.boundingBox();
      if (listBox) await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height * 0.7);
      await page.mouse.wheel(0, 2500);
      await pause(2500);
      if (pollDocs.length === loaded) break;
    }
    const stillMore = collectPollVoters(pollDocs).hasMore;
    await closeTopDialog(page);
    if (stillMore) return { options: [], complete: false };
  }
  // Facebook may hide a voter or two (privacy), so the lists are complete when
  // every option with votes was opened and read to its end.
  return { options: collectPollVoters(pollDocs).options, complete: opened === withVotes.length };
}
