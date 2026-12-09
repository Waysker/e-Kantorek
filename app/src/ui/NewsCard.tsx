import { Text, View } from "react-native";

import { tr } from "../i18n";
import type { NewsEntry } from "../news/entries";
import { themedStyles } from "../theme/theme";
import { textStyles } from "../theme/text";
import { tokens } from "../theme/tokens";
import { Button } from "./Button";
import { Card } from "./Card";
import { NewsMedia } from "./NewsMedia";

type NewsCardProps = {
  entries: NewsEntry[];
  onDismiss: () => void;
  onOpen: (entry: NewsEntry) => void;
};

// What is new in the app, on Start. Neutral card: nothing here waits for a
// reaction, so no amber. "Rozumiem" hides it until the next announcement.
export function NewsCard({ entries, onDismiss, onOpen }: NewsCardProps) {
  if (entries.length === 0) {
    return null;
  }
  return (
    <Card>
      <View style={styles.stack}>
        <Text style={styles.kicker}>{tr("Nowość w aplikacji", "New in the app")}</Text>
        {entries.map((entry) => (
          <View key={entry.id} style={styles.entry}>
            <Text style={styles.title}>{entry.title}</Text>
            <Text style={styles.body}>{entry.body}</Text>
            {entry.media ? <NewsMedia media={entry.media} /> : null}
            {entry.action ? (
              <View style={styles.actionRow}>
                <Button label={entry.action.label} variant="secondary" onPress={() => onOpen(entry)} />
              </View>
            ) : null}
          </View>
        ))}
        <View style={styles.actionRow}>
          <Button label={tr("Rozumiem", "Got it")} onPress={onDismiss} />
        </View>
      </View>
    </Card>
  );
}

const styles = themedStyles((colors) => ({
  stack: { gap: tokens.spacing.md },
  kicker: textStyles.kicker,
  entry: { gap: tokens.spacing.xs },
  title: textStyles.sectionTitle,
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  actionRow: { flexDirection: "row" },
}));
