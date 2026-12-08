// One iCalendar feed with all forum events, for calendar apps
// (docs/ops/calendar-feed.md). Calendar apps cannot send headers, so the secret
// is in the address: GET /functions/v1/calendar_feed?token=…
//
// Env: CALENDAR_FEED_TOKEN.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

import { buildCalendar, type FeedEvent } from "./ical.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
const FEED_TOKEN = Deno.env.get("CALENDAR_FEED_TOKEN");

Deno.serve(async (request) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Use GET.", { status: 405 });
  }
  if (!FEED_TOKEN || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response("Feed is not configured.", { status: 500 });
  }
  if (new URL(request.url).searchParams.get("token") !== FEED_TOKEN) {
    return new Response("Unauthorized.", { status: 401 });
  }

  const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client
    .from("forum_snapshot_cache")
    .select("payload,generated_at")
    .eq("snapshot_key", "forum")
    .maybeSingle();
  const payload = data?.payload as
    | { events?: unknown; eventDetailsById?: Record<string, { description?: unknown; updates?: unknown }> }
    | null;
  const events = payload?.events;
  // An error rather than an empty calendar: subscribers keep what they have.
  if (error || !data || !Array.isArray(events)) {
    return new Response("Events are not available.", { status: 503 });
  }
  // The schedule is in the thread text, which only the details carry.
  const withText = (events as FeedEvent[]).map((event) => {
    const details = payload?.eventDetailsById?.[String(event.id)];
    return { ...event, description: details?.description, updates: details?.updates };
  });

  return new Response(buildCalendar(withText, new Date(data.generated_at)), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    },
  });
});
