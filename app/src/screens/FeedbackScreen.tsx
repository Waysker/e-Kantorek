// Ja → Zgłoś błąd lub pomysł: a short form and the member's own reports with
// the answer they got (Partytura: forms use TextField, Chip, Button, Notice).
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View, useWindowDimensions } from "react-native";

import { loadMyFeedback, submitFeedback, type FeedbackStatus, type MyFeedback } from "../feedback/feedbackApi";
import { tr } from "../i18n";
import { textStyles } from "../theme/text";
import { colors, themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "../ui/Button";
import { Card, listRowStyles } from "../ui/Card";
import { EmptyState } from "../ui/EmptyState";
import { Notice } from "../ui/Notice";
import { TextField } from "../ui/TextField";
import { formatRelativeLabel } from "../utils/format";

export function feedbackStatusLabel(status: FeedbackStatus) {
  if (status === "planned") {
    return tr("W planach", "Planned");
  }
  if (status === "done") {
    return tr("Zrobione", "Done");
  }
  if (status === "declined") {
    return tr("Nie zrobimy", "Won't do");
  }
  return tr("Czeka", "Waiting");
}

const MIN_LENGTH = 5;
const MAX_LENGTH = 2000;

export function FeedbackScreen({ context }: { context: string }) {
  const { width } = useWindowDimensions();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<MyFeedback[] | null>(null);
  const [listFailed, setListFailed] = useState(false);

  const reload = useCallback(() => {
    loadMyFeedback().then(
      (rows) => {
        setMine(rows);
        setListFailed(false);
      },
      () => setListFailed(true),
    );
  }, []);

  useEffect(reload, [reload]);

  const trimmed = body.trim();
  const tooShort = trimmed.length < MIN_LENGTH;

  async function send() {
    if (tooShort || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await submitFeedback(trimmed, context);
      setBody("");
      setSent(true);
      reload();
    } catch (reason) {
      const message = (reason as { message?: string }).message ?? "";
      setError(
        message.includes("too_many")
          ? tr("Za dużo zgłoszeń w ostatniej godzinie. Spróbuj za jakiś czas.", "Too many reports in the last hour. Try again later.")
          : tr("Nie udało się wysłać. Spróbuj jeszcze raz.", "Could not send. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, width >= tokens.breakpoints.desktop && styles.contentDesktop]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>{tr("Zgłoś błąd lub pomysł", "Report a bug or an idea")}</Text>

      <Card>
        <View style={styles.form}>
          <View nativeID="tour-feedback-field">
          <TextField
            label={tr("Twoje zgłoszenie", "Your report")}
            value={body}
            onChangeText={(text) => {
              setBody(text.slice(0, MAX_LENGTH));
              setSent(false);
            }}
            multiline
            numberOfLines={5}
            textAlignVertical="top"
            style={styles.field}
          />
          </View>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {sent ? <Notice tone="success">{tr("Dziękujemy, zgłoszenie poszło.", "Thank you, the report was sent.")}</Notice> : null}
          <View style={styles.actionRow}>
            <Button label={tr("Wyślij", "Send")} onPress={() => void send()} loading={busy} disabled={tooShort} size="lg" />
          </View>
        </View>
      </Card>

      <Text style={styles.sectionTitle}>{tr("Twoje zgłoszenia", "Your reports")}</Text>
      {listFailed ? <Notice tone="error">{tr("Nie udało się wczytać zgłoszeń.", "Could not load the reports.")}</Notice> : null}
      {!mine && !listFailed ? <ActivityIndicator color={colors.brand} /> : null}
      {mine && mine.length === 0 ? (
        <EmptyState>{tr("Jeszcze nic nie zgłosiłeś.", "You have not reported anything yet.")}</EmptyState>
      ) : null}
      {mine && mine.length > 0 ? (
        <Card variant="list">
          {mine.map((item, index) => (
            <View key={item.id} style={[styles.row, index > 0 && listRowStyles.divider]}>
              <View style={styles.rowHead}>
                <Text style={styles.meta}>
                  {`${feedbackStatusLabel(item.status)} · ${formatRelativeLabel(item.createdAt)}`}
                </Text>
              </View>
              <Text style={styles.rowBody}>{item.body}</Text>
              {item.note ? <Text style={styles.answer}>{`${tr("Odpowiedź", "Answer")}: ${item.note}`}</Text> : null}
            </View>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = themedStyles((colors) => ({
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
  sectionTitle: textStyles.sectionTitle,
  form: { gap: tokens.spacing.md },
  field: { alignSelf: "stretch" },
  actionRow: { flexDirection: "row" },
  row: { padding: tokens.spacing.md, gap: tokens.spacing.xs },
  rowHead: { flexDirection: "row", alignItems: "center", gap: tokens.spacing.sm },
  meta: textStyles.meta,
  rowBody: { fontSize: 15, lineHeight: 22, color: colors.ink },
  answer: { fontSize: 14, lineHeight: 20, color: colors.muted },
}));
