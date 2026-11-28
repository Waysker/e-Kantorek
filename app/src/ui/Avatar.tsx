// Partytura → Avatar: a member's photo cut to a circle, or their initials.
// The initials circle stays under the photo while it loads or if it fails.
import { useEffect, useState } from "react";
import { Image, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { themedStyles } from "../theme/theme";

export type AvatarSize = "lg" | "sm";

const SIZES: Record<AvatarSize, { side: number; font: number }> = {
  lg: { side: 64, font: 22 },
  sm: { side: 32, font: 12 },
};

/** "Ania Raczkowska" → "AR"; first letter of the first and the last word. */
export function initialsOf(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ? Array.from(parts[0])[0] : "";
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] : "";
  return (first + last).toLocaleUpperCase("pl-PL") || "?";
}

export function Avatar({
  name,
  url,
  size = "sm",
  style,
}: {
  name: string;
  /** The photo (a signed URL), or none for initials. */
  url?: string | null;
  size?: AvatarSize;
  style?: StyleProp<ViewStyle>;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const { side, font } = SIZES[size];
  const box = { width: side, height: side, borderRadius: side / 2 };

  return (
    <View style={[styles.circle, box, style]} aria-hidden importantForAccessibility="no-hide-descendants">
      <Text style={[styles.initials, { fontSize: font }]} numberOfLines={1}>
        {initialsOf(name)}
      </Text>
      {url && !failed ? (
        <Image
          source={{ uri: url }}
          style={[styles.photo, box]}
          resizeMode="cover"
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : null}
    </View>
  );
}

const styles = themedStyles((colors) => ({
  circle: {
    flexShrink: 0,
    overflow: "hidden",
    backgroundColor: colors.brandDeep,
    alignItems: "center",
    justifyContent: "center",
  },
  initials: {
    fontWeight: "800",
    color: colors.onStrong,
  },
  photo: {
    position: "absolute",
    top: 0,
    left: 0,
  },
}));
