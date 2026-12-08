// Zarząd → Powiadomienia (admins only): what was sent, who opened it and who has
// notifications on (Partytura → Patterns → Zarząd → Powiadomienia).
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";

import { tr } from "../i18n";
import { loadPushOverview, type PushOverview } from "../push/activityApi";
import { textStyles } from "../theme/text";
import { colors, themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Card, listRowStyles } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { EmptyState } from "../ui/EmptyState";
import { Notice } from "../ui/Notice";
import { SegmentedControl } from "../ui/SegmentedControl";
import { formatRelativeLabel, stripTitleDatePrefix } from "../utils/format";

type Item = PushOverview["items"][number];
type Mode = "activity" | "people";
type Filter = "all" | "on" | "off";

const bySurname = (a: string, b: string) => {
  const surname = (name: string) => name.trim().split(/\s+/).pop() ?? "";
  return surname(a).localeCompare(surname(b), "pl") || a.localeCompare(b, "pl");
};

function itemTitle(item: Item): string {
  if (item.kind === "event") {
    return item.title ? stripTitleDatePrefix(item.title) : tr("Wydarzenie", "Event");
  }
  const firstLine = (item.text ?? "").split("\n").find((line) => line.trim())?.trim();
  return [item.title, firstLine].filter(Boolean).join(": ");
}

function counts(item: Item): string {
  return [
    item.sent.length ? tr(`wysłane do ${item.sent.length}`, `sent to ${item.sent.length}`) : null,
    item.fromPush.length ? tr(`z powiadomienia ${item.fromPush.length}`, `from push ${item.fromPush.length}`) : null,
    item.opened.length ? tr(`otworzyło ${item.opened.length}`, `opened ${item.opened.length}`) : null,
    item.kind === "post" && item.seen.length ? tr(`widziało ${item.seen.length}`, `seen ${item.seen.length}`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Names({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) {
    return null;
  }
  return (
    <View style={styles.group}>
      <Text style={styles.groupLabel}>{`${label} (${names.length})`}</Text>
      <Text style={styles.body}>{[...names].sort(bySurname).join(", ")}</Text>
    </View>
  );
}

export function PushOverviewScreen() {
  const { width } = useWindowDimensions();
  const [data, setData] = useState<PushOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<Mode>("activity");
  const [filter, setFilter] = useState<Filter>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPushOverview()
      .then((result) => !cancelled && setData(result))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const people = [...(data?.people ?? [])].sort((a, b) => bySurname(a.name, b.name));
  const withPush = people.filter((person) => person.devices.length > 0).length;
  const shown = people.filter((person) => filter === "all" || (filter === "on") === person.devices.length > 0);
  const filters: Array<[Filter, string]> = [
    ["all", tr(`Wszyscy · ${people.length}`, `Everyone · ${people.length}`)],
    ["on", tr(`Włączone · ${withPush}`, `On · ${withPush}`)],
    ["off", tr(`Bez powiadomień · ${people.length - withPush}`, `Off · ${people.length - withPush}`)],
  ];

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, width >= tokens.breakpoints.desktop && styles.contentDesktop]}
    >
      {failed ? (
        <Notice tone="error">{tr("Nie udało się wczytać danych.", "Could not load the data.")}</Notice>
      ) : null}
      {!data && !failed ? <ActivityIndicator color={colors.brand} /> : null}
      {data ? (
        <>
          <Text style={styles.title}>
            {tr(`Powiadomienia włączone: ${withPush} z ${people.length}`, `Notifications on: ${withPush} of ${people.length}`)}
          </Text>
          <SegmentedControl<Mode>
            options={[
              { key: "activity", label: tr("Aktywność", "Activity") },
              { key: "people", label: tr("Kto ma", "Who has them") },
            ]}
            value={view}
            onChange={setView}
          />

          {view === "activity" && data.items.length === 0 ? (
            <EmptyState>
              {tr("Jeszcze nic nie policzyliśmy. Liczymy od teraz.", "Nothing counted yet. Counting starts now.")}
            </EmptyState>
          ) : null}
          {view === "activity" && data.items.length > 0 ? (
            <Card variant="list">
              {data.items.map((item, index) => {
                const key = `${item.kind}:${item.refId}`;
                const expanded = openKey === key;
                const looked = new Set(item.opened);
                return (
                  <View key={key} style={index > 0 && listRowStyles.divider}>
                    <Pressable
                      onPress={() => setOpenKey(expanded ? null : key)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      style={styles.row}
                    >
                      <Text style={styles.name} numberOfLines={2}>
                        {itemTitle(item)}
                      </Text>
                      <Text style={styles.meta}>
                        {`${item.kind === "post" ? tr("Wpis", "Post") : tr("Wydarzenie", "Event")} · ${formatRelativeLabel(item.at)}`}
                      </Text>
                      <Text style={styles.meta}>{counts(item)}</Text>
                    </Pressable>
                    {expanded ? (
                      <View style={styles.details}>
                        <Names label={tr("Z powiadomienia", "From the notification")} names={item.fromPush} />
                        <Names label={tr("Otworzyli", "Opened")} names={item.opened} />
                        {item.kind === "post" ? (
                          <Names
                            label={tr("Widzieli na liście", "Saw in the feed")}
                            names={item.seen.filter((name) => !looked.has(name))}
                          />
                        ) : null}
                        <Names
                          label={tr("Dostali i nie otworzyli", "Got it, did not open")}
                          names={item.sent.filter((name) => !looked.has(name))}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Card>
          ) : null}

          {view === "people" ? (
            <>
              <View style={styles.chips}>
                {filters.map(([key, label]) => (
                  <Chip key={key} label={label} selected={filter === key} onPress={() => setFilter(key)} />
                ))}
              </View>
              <Card variant="list">
                {shown.map((person, index) => (
                  <View key={`${person.name}-${index}`} style={[styles.row, index > 0 && listRowStyles.divider]}>
                    <Text style={styles.name}>{person.name}</Text>
                    <Text style={styles.meta}>
                      {person.devices.length > 0 ? person.devices.join(", ") : tr("bez powiadomień", "no notifications")}
                    </Text>
                  </View>
                ))}
              </Card>
            </>
          ) : null}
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
  row: { padding: tokens.spacing.md, gap: 2, minHeight: 44 },
  name: { fontSize: 15, fontWeight: "600", color: colors.ink },
  meta: { fontSize: 13, color: colors.muted },
  details: { paddingHorizontal: tokens.spacing.md, paddingBottom: tokens.spacing.md, gap: tokens.spacing.sm },
  group: { gap: 2 },
  groupLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
  body: { fontSize: 15, color: colors.ink },
}));
