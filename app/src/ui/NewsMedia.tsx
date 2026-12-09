import { createElement } from "react";
import { Image, Platform, View } from "react-native";

import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import type { NewsMedia as NewsMediaData } from "../news/entries";

// A short clip or picture showing a new feature (GIF, PNG, WebM, MP4). Clips
// play by themselves, muted and looped, like a GIF; people who prefer reduced
// motion get a still first frame with controls instead. Files live in
// app/public/news/ and are given as "/news/<file>".
export function NewsMedia({ media }: { media: NewsMediaData }) {
  const ratio = media.width && media.height ? media.width / media.height : 16 / 9;
  if (media.kind === "video") {
    // Video is web-only; the app is web-first, native shows nothing.
    if (Platform.OS !== "web") {
      return null;
    }
    const reduceMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return (
      <View style={[styles.frame, { aspectRatio: ratio }]}>
        {createElement("video", {
          src: media.src,
          poster: media.poster,
          autoPlay: !reduceMotion,
          loop: true,
          muted: true,
          playsInline: true,
          controls: reduceMotion,
          "aria-label": media.alt,
          style: { width: "100%", height: "100%", objectFit: "contain", display: "block" },
        })}
      </View>
    );
  }
  return (
    <View style={[styles.frame, { aspectRatio: ratio }]}>
      <Image
        source={{ uri: media.src }}
        accessibilityLabel={media.alt}
        resizeMode="contain"
        style={styles.image}
      />
    </View>
  );
}

const styles = themedStyles((colors) => ({
  frame: {
    width: "100%",
    borderRadius: tokens.radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
}));
