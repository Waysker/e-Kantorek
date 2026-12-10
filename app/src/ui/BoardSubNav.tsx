import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import type { BoardSection } from "../navigation/routes";
import { tr } from "../i18n";
import { colors, themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Badge } from "./Badge";
import { Icon } from "./Icon";

type BoardSubNavProps = {
  sections: BoardSection[];
  activeSection: BoardSection;
  badges?: Partial<Record<BoardSection, number>>;
  /** Badge text per section; defaults to "N do przypisania". */
  badgeLabels?: Partial<Record<BoardSection, string>>;
  onSelect: (section: BoardSection) => void;
};

function getSectionLabel(section: BoardSection) {
  if (section === "attendance") {
    return tr("Obecność", "Attendance");
  }
  if (section === "summary") {
    return tr("Punkty", "Points");
  }
  if (section === "roles") {
    return tr("Role", "Roles");
  }
  if (section === "push") {
    return tr("Powiadomienia", "Notifications");
  }
  if (section === "feedback") {
    return tr("Zgłoszenia", "Reports");
  }
  return tr("Osoby z forum", "Forum people");
}

// Second-level navigation inside the "Zarząd" tab: one row. When it does not
// fit, a faded arrow shows there is more (with an amber dot if something waits
// there) and the open section is scrolled into view.
export function BoardSubNav({ sections, activeSection, badges, badgeLabels, onSelect }: BoardSubNavProps) {
  const scrollRef = useRef<ScrollView>(null);
  const items = useRef<Partial<Record<BoardSection, { x: number; width: number }>>>({});
  const [scrollX, setScrollX] = useState(0);
  const [viewWidth, setViewWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [measured, setMeasured] = useState(0);

  useEffect(() => {
    const item = items.current[activeSection];
    if (!item || viewWidth === 0) {
      return;
    }
    if (item.x - ARROW_WIDTH < scrollX || item.x + item.width + ARROW_WIDTH > scrollX + viewWidth) {
      scrollRef.current?.scrollTo({ x: Math.max(0, item.x + item.width / 2 - viewWidth / 2), animated: false });
    }
    // Only when the section or the layout changes, not while the member scrolls.
  }, [activeSection, viewWidth, measured]);

  if (sections.length < 2) {
    return null;
  }

  const hasLeft = scrollX > 4;
  const hasRight = contentWidth - viewWidth - scrollX > 4;
  const waits = (side: "left" | "right") =>
    sections.some((section) => {
      const item = items.current[section];
      if (!item || !badges?.[section]) {
        return false;
      }
      const middle = item.x + item.width / 2;
      return side === "left" ? middle < scrollX : middle > scrollX + viewWidth;
    });
  const step = (direction: -1 | 1) =>
    scrollRef.current?.scrollTo({ x: Math.max(0, scrollX + direction * viewWidth * 0.6), animated: true });

  return (
    <View style={styles.wrapper}>
      <ScrollView
        ref={scrollRef}
        horizontal
        scrollEventThrottle={32}
        onScroll={(event) => setScrollX(event.nativeEvent.contentOffset.x)}
        onLayout={(event) => setViewWidth(event.nativeEvent.layout.width)}
        onContentSizeChange={(width) => setContentWidth(width)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        accessibilityRole="tablist"
      >
        {sections.map((section) => {
          const isActive = section === activeSection;
          const badge = badges?.[section] ?? 0;
          return (
            <Pressable
              key={section}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                items.current[section] = { x, width };
                setMeasured((count) => count + 1);
              }}
              onPress={() => onSelect(section)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              style={[styles.item, isActive && styles.itemActive]}
            >
              <Text style={[styles.label, isActive && styles.labelActive]}>
                {getSectionLabel(section)}
              </Text>
              {badge > 0 ? (
                <Badge variant="soft" value={badgeLabels?.[section] ?? tr(`${badge} do przypisania`, `${badge} to assign`)} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {hasLeft ? <EdgeArrow side="left" dot={waits("left")} onPress={() => step(-1)} /> : null}
      {hasRight ? <EdgeArrow side="right" dot={waits("right")} onPress={() => step(1)} /> : null}
    </View>
  );
}

const ARROW_WIDTH = 36;

function EdgeArrow({ side, dot, onPress }: { side: "left" | "right"; dot: boolean; onPress: () => void }) {
  const left = side === "left";
  const label = left ? tr("Wcześniejsze sekcje", "Earlier sections") : tr("Więcej sekcji", "More sections");
  // Fade drawn as strips: no gradient library, same on web and native.
  const fade = [0.35, 0.65, 0.88].map((opacity) => <View key={opacity} style={[styles.fadeStrip, { opacity }]} />);
  return (
    <View style={[styles.edge, left ? styles.edgeLeft : styles.edgeRight]} pointerEvents="box-none">
      {left ? null : fade}
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.arrow}>
        <Icon name={left ? "chevronLeft" : "chevronRight"} size={18} color={colors.muted} />
        {dot ? <View style={styles.dot} /> : null}
      </Pressable>
      {left ? [...fade].reverse() : null}
    </View>
  );
}

const styles = themedStyles((colors) => ({
  wrapper: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  edge: { position: "absolute", top: 0, bottom: 0, flexDirection: "row" },
  edgeLeft: { left: 0 },
  edgeRight: { right: 0 },
  fadeStrip: { width: 8, backgroundColor: colors.background },
  arrow: { width: ARROW_WIDTH, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  dot: { position: "absolute", top: 10, right: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.warningStrong },
  row: {
    paddingHorizontal: tokens.spacing.lg,
    gap: tokens.spacing.lg,
  },
  item: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing.xs,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  itemActive: {
    borderBottomColor: colors.brand,
  },
  label: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.muted,
  },
  labelActive: {
    color: colors.ink,
  },
}));
