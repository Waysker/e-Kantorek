export const DEFAULT_OVERRIDES_FETCH_ATTEMPTS = 4;
export const DEFAULT_OVERRIDES_FETCH_BASE_DELAY_MS = 1_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch the instrument overrides row that a configured Supabase must provide.
 *
 * There is deliberately no fallback here: syncing with incomplete overrides
 * publishes mapped members as "Instrument not mapped yet". Transient failures
 * are retried with exponential backoff; if they persist, or the row is missing,
 * this throws so that nothing gets published.
 *
 * `query` resolves to a supabase-js style `{ data, error }` result.
 */
export async function fetchRequiredOverridesRow({
  query,
  attempts = DEFAULT_OVERRIDES_FETCH_ATTEMPTS,
  baseDelayMs = DEFAULT_OVERRIDES_FETCH_BASE_DELAY_MS,
  sleep = defaultSleep,
  warn = console.warn,
}) {
  let lastMessage = "unknown error";

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let result = null;
    try {
      result = await query();
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : String(error);
    }

    if (result && !result.error) {
      if (!result.data?.payload) {
        throw new Error(
          "Supabase has no instrument overrides row. Not syncing, to avoid publishing an incomplete mapping.",
        );
      }
      return result.data;
    }

    if (result?.error) {
      lastMessage = result.error.message ?? String(result.error);
    }

    if (attempt < attempts) {
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      warn(
        `Fetching instrument overrides failed (attempt ${attempt}/${attempts}): ${lastMessage}. Retrying in ${delayMs} ms.`,
      );
      await sleep(delayMs);
    }
  }

  throw new Error(
    `Could not fetch instrument overrides from Supabase after ${attempts} attempts: ${lastMessage}. ` +
      "Not syncing, to avoid publishing an incomplete mapping.",
  );
}

const BUCKETS = ["byUid", "byFullName", "byUsername"];

/**
 * Merge override sources bucket by bucket; later sources win.
 */
export function combineOverrideSources(...sources) {
  return Object.fromEntries(
    BUCKETS.map((bucket) => [
      bucket,
      Object.assign({}, ...sources.map((source) => source?.[bucket] ?? {})),
    ]),
  );
}
