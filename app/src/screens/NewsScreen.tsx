// Ja → Wiadomości: every announcement, newest first.
import { Platform, ScrollView, Text, View, useWindowDimensions } from "react-native";

import { appLocaleTag, tr } from "../i18n";
import type { NewsRole } from "../news/audience";
import { getNewsEntries, type NewsEntry } from "../news/entries";
import { textStyles } from "../theme/text";
import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "../ui/Button";
import { Card, listRowStyles } from "../ui/Card";

const DATE = new Intl.DateTimeFormat(appLocaleTag, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function NewsScreen({
  role,
  onOpen,
  onStartTour,
}: {
  role: NewsRole;
  onOpen: (entry: NewsEntry) => void;
  onStartTour?: (entry: NewsEntry) => void;
}) {
  const { width } = useWindowDimensions();
  const entries = [...getNewsEntries(role)].sort((a, b) => b.id - a.id);
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, width >= tokens.breakpoints.desktop && styles.contentDesktop]}
    >
      <Text style={styles.title}>{tr("Wiadomości", "Messages")}</Text>
      <Card variant="list">
        {entries.map((entry, index) => (
          <View key={entry.id} style={[styles.row, index > 0 && listRowStyles.divider]}>
            <Text style={styles.meta}>{DATE.format(new Date(`${entry.date}T00:00:00Z`))}</Text>
            <Text style={styles.rowTitle}>{entry.title}</Text>
            <Text style={styles.muted}>{entry.body}</Text>
            {entry.tour && onStartTour && Platform.OS === "web" ? (
              <View style={styles.actionRow}>
                <Button label={tr("Pokaż jak", "Show me")} variant="secondary" onPress={() => onStartTour(entry)} />
              </View>
            ) : null}
            {entry.action ? (
              <View style={styles.actionRow}>
                <Button label={entry.action.label} variant="secondary" onPress={() => onOpen(entry)} />
              </View>
            ) : null}
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  scroll: { flex: 1 },
  content: { padding: tokens.spacing.md, paddingTop: tokens.spacing.lg, gap: tokens.spacing.md },
  contentDesktop: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: tokens.spacing.xl,
    paddingTop: tokens.spacing.xl,
  },
  title: textStyles.pageTitle,
  row: { padding: tokens.spacing.md, gap: tokens.spacing.xs },
  meta: textStyles.meta,
  rowTitle: textStyles.rowTitle,
  muted: textStyles.muted,
  actionRow: { flexDirection: "row", marginTop: tokens.spacing.xs },
}));
