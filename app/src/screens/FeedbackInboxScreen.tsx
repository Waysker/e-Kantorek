// Zarząd → Zgłoszenia (admins only): bugs and ideas from members, with a status
// and an optional answer the member sees in Ja → Zgłoś błąd lub pomysł.
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";

import { loadFeedbackInbox, setFeedbackStatus, type FeedbackStatus, type InboxFeedback } from "../feedback/feedbackApi";
import { tr } from "../i18n";
import { textStyles } from "../theme/text";
import { colors, themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "../ui/Button";
import { Card, listRowStyles } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { EmptyState } from "../ui/EmptyState";
import { Notice } from "../ui/Notice";
import { TextField } from "../ui/TextField";
import { formatRelativeLabel } from "../utils/format";
import { feedbackStatusLabel } from "./FeedbackScreen";

type Filter = "open" | "all";
const STATUSES: FeedbackStatus[] = ["new", "planned", "done", "declined"];

function Row({ item, onChanged }: { item: InboxFeedback; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<FeedbackStatus>(item.status);
  const [note, setNote] = useState(item.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    setBusy(true);
    setError(false);
    try {
      await setFeedbackStatus(item.id, status, note);
      onChanged();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.row}
      >
        <View style={styles.rowHead}>
          <Text style={styles.meta}>
            {`${feedbackStatusLabel(item.status)} · ${item.author} · ${formatRelativeLabel(item.createdAt)}`}
          </Text>
        </View>
        <Text style={styles.body} numberOfLines={open ? undefined : 3}>
          {item.body}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.details}>
          {item.context || item.userAgent ? (
            <Text style={styles.meta}>
              {[item.context, item.userAgent].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
          <View style={styles.chips} accessibilityRole="radiogroup">
            {STATUSES.map((value) => (
              <Chip key={value} role="radio" label={feedbackStatusLabel(value)} selected={status === value} onPress={() => setStatus(value)} />
            ))}
          </View>
          <TextField
            label={tr("Odpowiedź dla autora (opcjonalnie)", "Answer for the author (optional)")}
            value={note}
            onChangeText={(text) => setNote(text.slice(0, 1000))}
            multiline
          />
          {error ? <Notice tone="error">{tr("Nie udało się zapisać.", "Could not save.")}</Notice> : null}
          <View style={styles.actionRow}>
            <Button label={tr("Zapisz", "Save")} onPress={() => void save()} loading={busy} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function FeedbackInboxScreen({ onWaitingChange }: { onWaitingChange?: (waiting: number) => void }) {
  const { width } = useWindowDimensions();
  const [items, setItems] = useState<InboxFeedback[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("open");

  const reload = useCallback(() => {
    loadFeedbackInbox().then(
      (rows) => {
        setItems(rows);
        setFailed(false);
        onWaitingChange?.(rows.filter((item) => item.status === "new").length);
      },
      () => setFailed(true),
    );
  }, [onWaitingChange]);

  useEffect(reload, [reload]);

  const waiting = items?.filter((item) => item.status === "new").length ?? 0;
  const shown = items?.filter((item) => filter === "all" || item.status === "new" || item.status === "planned") ?? [];

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, width >= tokens.breakpoints.desktop && styles.contentDesktop]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>
        {items ? tr(`Zgłoszenia: ${waiting} czeka`, `Reports: ${waiting} waiting`) : tr("Zgłoszenia", "Reports")}
      </Text>
      {failed ? <Notice tone="error">{tr("Nie udało się wczytać zgłoszeń.", "Could not load the reports.")}</Notice> : null}
      {!items && !failed ? <ActivityIndicator color={colors.brand} /> : null}
      {items ? (
        <>
          <View style={styles.chips}>
            <Chip label={tr("Otwarte", "Open")} selected={filter === "open"} onPress={() => setFilter("open")} />
            <Chip label={tr(`Wszystkie · ${items.length}`, `All · ${items.length}`)} selected={filter === "all"} onPress={() => setFilter("all")} />
          </View>
          {shown.length === 0 ? (
            <EmptyState tone="done" title={tr("Brak otwartych zgłoszeń", "No open reports")}>
              {tr("Nowe zgłoszenia pojawią się tutaj.", "New reports will show up here.")}
            </EmptyState>
          ) : (
            <Card variant="list">
              {shown.map((item, index) => (
                <View key={item.id} style={index > 0 && listRowStyles.divider}>
                  <Row item={item} onChanged={reload} />
                </View>
              ))}
            </Card>
          )}
        </>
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
  title: textStyles.sectionTitle,
  chips: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing.sm },
  row: { padding: tokens.spacing.md, gap: tokens.spacing.xs, minHeight: 44 },
  rowHead: { flexDirection: "row", alignItems: "center", gap: tokens.spacing.sm, flexWrap: "wrap" },
  meta: textStyles.meta,
  body: { fontSize: 15, lineHeight: 22, color: colors.ink },
  details: { paddingHorizontal: tokens.spacing.md, paddingBottom: tokens.spacing.md, gap: tokens.spacing.md },
  actionRow: { flexDirection: "row" },
}));
