// Reading "who reacted" on an open post page (used by sync.mjs).
// Clicks only the reaction icons next to the like count, never Like/React.
import { collectReactors } from "./parse.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Opens "who reacted" on the open post and scrolls its "All" list to the end.
// Returns false when the icons are not there (e.g. no reactions).
export async function readReactions(page) {
  const dialogs = page.locator('[role="dialog"]');
  const scope = (await dialogs.count()) ? dialogs.last() : page;
  const icons = scope.locator('[aria-label="See who reacted to this"], [aria-label*="kto zareagowa" i]').first();
  if (!(await icons.count())) return false;
  const icon = (await icons.locator('[role="button"]').count()) ? icons.locator('[role="button"]').first() : icons;
  await icon.scrollIntoViewIfNeeded();
  await pause(800);
  const box = await icon.boundingBox();
  if (!box) return false;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await pause(3000);
  const all = page.locator('[role="tab"]').filter({ hasText: /^(All|Wszystkie)/ }).first();
  if (await all.count()) {
    await all.click();
    await pause(2500);
  }
  return true;
}

export async function scrollReactions(page, reactionDocs) {
  for (let i = 0; i < 15 && collectReactors(reactionDocs).hasMore; i += 1) {
    const before = reactionDocs.length;
    const list = page.locator('[role="dialog"]').last();
    const rows = list.locator('[data-visualcompletion="ignore-dynamic"] [role="button"], a[role="link"]');
    const count = await rows.count();
    if (count) await rows.nth(count - 1).scrollIntoViewIfNeeded().catch(() => {});
    await page.mouse.wheel(0, 2000);
    await pause(2500);
    if (reactionDocs.length === before) break;
  }
}

