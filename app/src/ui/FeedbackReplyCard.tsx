import { Text, View } from "react-native";

import type { MyFeedback } from "../feedback/feedbackApi";
import { tr } from "../i18n";
import { feedbackStatusLabel } from "../screens/FeedbackScreen";
import { textStyles } from "../theme/text";
import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "./Button";
import { Card } from "./Card";

type FeedbackReplyCardProps = {
  replies: MyFeedback[];
  onOpen: () => void;
  onDismiss: () => void;
};

// An answer to the member's own report, on Start. Neutral like NewsCard:
// nothing here waits for a reaction.
export function FeedbackReplyCard({ replies, onOpen, onDismiss }: FeedbackReplyCardProps) {
  const reply = replies[0];
  if (!reply) {
    return null;
  }
  return (
    <Card>
      <View style={styles.stack}>
        <Text style={styles.kicker}>{tr("Odpowiedź na zgłoszenie", "Answer to your report")}</Text>
        <Text style={styles.title}>{feedbackStatusLabel(reply.status)}</Text>
        <Text style={styles.body} numberOfLines={3}>
          {reply.note ?? reply.body}
        </Text>
        {replies.length > 1 ? (
          <Text style={styles.meta}>{tr(`Jeszcze: ${replies.length - 1}`, `More: ${replies.length - 1}`)}</Text>
        ) : null}
        <View style={styles.actionRow}>
          <Button label={tr("Zobacz", "Open")} onPress={onOpen} />
          <Button label={tr("Rozumiem", "Got it")} variant="secondary" onPress={onDismiss} />
        </View>
      </View>
    </Card>
  );
}

const styles = themedStyles((colors) => ({
  stack: { gap: tokens.spacing.sm },
  kicker: textStyles.kicker,
  title: textStyles.sectionTitle,
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  meta: textStyles.meta,
  actionRow: { flexDirection: "row", gap: tokens.spacing.sm },
}));
