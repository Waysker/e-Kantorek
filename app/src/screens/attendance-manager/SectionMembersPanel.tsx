import type { DimensionValue } from "react-native";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";

import { tr } from "../../i18n";
import { colors, themedStyles } from "../../theme/theme";
import { tokens } from "../../theme/tokens";
import { Icon } from "../../ui/Icon";

export type SectionMemberCard =
  | {
    kind: "member";
    key: string;
    memberId: string;
    fullName: string;
    mark: 0 | 1 | 0.75 | 0.5 | 0.25;
    nextRatio: 0 | 1 | 0.75 | 0.5 | 0.25;
    isRsvpHinted: boolean;
    hasPendingOverride: boolean;
    isDisabled: boolean;
    isExcluded: boolean;
  }
  | {
    kind: "placeholder";
    key: string;
  };

type SectionMembersPanelProps = {
  sectionLabel: string;
  sectionSummaryText: string;
  cards: SectionMemberCard[];
  hasMembers: boolean;
  memberGridColumns: number;
  isDesktop: boolean;
  desktopTileWidth: DimensionValue;
  selectedSessionKey: string | null;
  pendingChangesCount: number;
  isBatchSaving: boolean;
  onBackToSections: () => void;
  isExcludeView: boolean;
  onToggleExclusion: (memberId: string) => void;
  onSetAttendance: (memberId: string, nextRatio: 0 | 1 | 0.75 | 0.5 | 0.25) => void;
  formatMarkLabel: (mark: 0 | 1 | 0.75 | 0.5 | 0.25) => string;
  formatAttendanceValue: (mark: 0 | 1 | 0.75 | 0.5 | 0.25) => string;
};

function markColors(mark: 0 | 1 | 0.75 | 0.5 | 0.25) {
  if (mark === 1) {
    return { bg: colors.successSurface, fg: colors.successInk };
  }
  if (mark === 0) {
    return { bg: colors.surfaceMuted, fg: colors.muted };
  }
  return { bg: colors.brandTint, fg: colors.successInk };
}

// Splits cards into rows of `columns`, filling the last row with placeholders so
// columns line up (the grid FlatList used to do this with numColumns).
function chunkRows(cards: SectionMemberCard[], columns: number): SectionMemberCard[][] {
  const size = Math.max(1, columns);
  const rows: SectionMemberCard[][] = [];
  for (let index = 0; index < cards.length; index += size) {
    rows.push(cards.slice(index, index + size));
  }
  return rows;
}

export function SectionMembersPanel({
  sectionLabel,
  sectionSummaryText,
  cards,
  hasMembers,
  memberGridColumns,
  isDesktop,
  selectedSessionKey,
  pendingChangesCount,
  isBatchSaving,
  onBackToSections,
  onSetAttendance,
  formatMarkLabel,
  formatAttendanceValue,
  isExcludeView,
  onToggleExclusion,
}: SectionMembersPanelProps) {
  function renderCard(item: SectionMemberCard) {
        if (item.kind === "placeholder") {
          return <View style={styles.placeholderCell} />;
        }
        const colors = markColors(item.isExcluded ? 0 : item.mark);
        const valueText = item.isExcluded ? "—" : formatAttendanceValue(item.mark);

        return (
          <View style={[styles.cell, memberGridColumns > 1 && styles.cellMultiCol]}>
            <Pressable
              disabled={item.isDisabled}
              onPress={() =>
                isExcludeView ? onToggleExclusion(item.memberId) : onSetAttendance(item.memberId, item.nextRatio)
              }
              accessibilityRole="button"
              accessibilityLabel={`${item.fullName}, ${
                item.isExcluded ? tr("poza bazą", "left out") : formatMarkLabel(item.mark)
              }`}
              accessibilityState={isExcludeView ? { selected: item.isExcluded } : undefined}
              style={(state) => [
                styles.row,
                item.mark === 1 && !item.isExcluded && styles.rowPresent,
                item.isRsvpHinted && item.mark === 0 && styles.rowHinted,
                item.hasPendingOverride && styles.rowPending,
                item.isDisabled && styles.rowDisabled,
                ((state as { hovered?: boolean }).hovered || state.pressed) &&
                  !item.isDisabled &&
                  styles.rowHovered,
              ]}
            >
              <View style={styles.textCol}>
                <Text numberOfLines={2} style={styles.name}>
                  {item.fullName}
                </Text>
                {item.isRsvpHinted || item.hasPendingOverride || item.isExcluded ? (
                  <View style={styles.metaRow}>
                    {item.isRsvpHinted ? (
                      <Text style={styles.hintBadge}>{tr("✓ forum", "✓ forum")}</Text>
                    ) : null}
                    {item.isExcluded ? (
                      <Text style={styles.excludedLabel}>{tr("poza bazą", "left out")}</Text>
                    ) : null}
                    {item.hasPendingOverride ? (
                      <Text style={styles.pendingLabel}>{tr("do zapisu", "unsaved")}</Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
              <View style={[styles.markPill, { backgroundColor: colors.bg }]}>
                <Text style={[styles.markLabel, { color: colors.fg }]}>
                  {valueText}
                </Text>
              </View>
            </Pressable>
          </View>
        );
  }

  return (
    <>
      <View style={styles.header}>
        <Pressable
          onPress={onBackToSections}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={tr("Wróć do sekcji", "Back to sections")}
        >
          <Icon name="chevronLeft" size={18} color={colors.ink} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.title}>{sectionLabel}</Text>
          <Text style={styles.summary}>{sectionSummaryText}</Text>
        </View>
      </View>
      <Text style={styles.hint}>
        {isExcludeView
          ? tr(
              "Kliknięcie od razu zapisuje: tej osobie wydarzenie nie liczy się do frekwencji.",
              "A tap saves at once: the event does not count toward this person's attendance.",
            )
          : tr(
              "Kliknij osobę, aby zmienić punkty: 0 → 1 → 0,75 → 0,5 → 0,25 → 0.",
              "Tap a person to cycle points: 0 → 1 → 0.75 → 0.5 → 0.25 → 0.",
            )}
      </Text>

      {!hasMembers ? (
        <Text style={styles.empty}>
          {tr(
            "Ta sekcja nie ma jeszcze przypisanych muzyków w aktywnym składzie.",
            "This section has no active members assigned yet.",
          )}
        </Text>
      ) : (
        // A plain grid, not FlatList: on the web a FlatList with scrollEnabled={false}
        // gets touch-action: none, so a finger on the list could not scroll the page.
        <View style={[styles.list, isDesktop && styles.listDesktop]}>
          {chunkRows(cards, memberGridColumns).map((row, rowIndex) => (
            <View key={`row-${rowIndex}`} style={memberGridColumns > 1 ? styles.columnWrapper : undefined}>
              {row.map((item) => (
                <Fragment key={item.key}>{renderCard(item)}</Fragment>
              ))}
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const styles = themedStyles((colors) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.spacing.sm,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: tokens.radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.ink,
  },
  summary: {
    fontSize: 12,
    color: colors.muted,
  },
  hint: {
    fontSize: 13,
    color: colors.muted,
  },
  empty: {
    fontSize: 15,
    lineHeight: 22,
    color: colors.muted,
  },
  list: {
    gap: 6,
  },
  listDesktop: {
    gap: 8,
  },
  columnWrapper: {
    gap: 8,
  },
  cell: {
    width: "100%",
  },
  cellMultiCol: {
    flex: 1,
  },
  placeholderCell: {
    flex: 1,
    minHeight: 1,
  },
  row: {
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: tokens.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowPresent: {
    borderColor: colors.successSurface,
    backgroundColor: colors.paper,
  },
  rowHinted: {
    borderStyle: "dashed",
    borderColor: colors.brandDeepAccent,
  },
  rowPending: {
    borderStyle: "solid",
    borderColor: colors.warningBorder,
  },
  rowDisabled: {
    opacity: 0.5,
  },
  rowHovered: {
    backgroundColor: colors.paper,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.ink,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  hintBadge: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.successInk,
  },
  excludedLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.muted,
  },
  pendingLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.warningInk,
  },
  markPill: {
    minWidth: 48,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: tokens.radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  markLabel: {
    fontSize: 15,
    fontWeight: "700",
  },
}));
