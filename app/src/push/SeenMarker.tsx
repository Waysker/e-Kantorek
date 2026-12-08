// Records that a post was on screen in the feed (migration 046). Web only:
// at least half of it visible for a second counts; each post once per visit of
// the app, sent in small batches.
import { useEffect, useRef, type ReactNode } from "react";
import { Platform, View } from "react-native";

import { recordActivity } from "./activityApi";

const done = new Set<string>();
let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function markSeen(postId: string) {
  if (done.has(postId)) {
    return;
  }
  done.add(postId);
  queue.push(postId);
  timer ??= setTimeout(() => {
    recordActivity("post", queue, "seen");
    queue = [];
    timer = null;
  }, 2000);
}

export function SeenMarker({ postId, children }: { postId: string; children: ReactNode }) {
  const ref = useRef<View>(null);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof IntersectionObserver === "undefined" || done.has(postId)) {
      return;
    }
    const node = ref.current as unknown as Element | null;
    if (!node) {
      return;
    }
    let dwell: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        // A post taller than the screen never shows half of itself.
        const visible =
          entry.isIntersecting &&
          (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight / 2);
        if (visible && !dwell) {
          dwell = setTimeout(() => {
            markSeen(postId);
            observer.disconnect();
          }, 1000);
        } else if (!visible && dwell) {
          clearTimeout(dwell);
          dwell = null;
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (dwell) {
        clearTimeout(dwell);
      }
    };
  }, [postId]);

  return <View ref={ref}>{children}</View>;
}
