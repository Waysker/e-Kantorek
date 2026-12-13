import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { setAccountAccess, type AccountRequest } from "../auth/accountRequests";
import { supabaseAuthClient } from "../auth/supabaseAuthClient";
import { compareBySurname, nameKey, suggestForumPerson, type ForumPerson } from "../domain/forumIdentity";
import { tr } from "../i18n";
import { textStyles } from "../theme/text";
import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "../ui/Button";
import { Card, listRowStyles } from "../ui/Card";
import { ConfirmAction } from "../ui/ConfirmAction";
import { Notice } from "../ui/Notice";
import { TextField } from "../ui/TextField";

const CREATED_DATE = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "numeric", timeZone: "Europe/Warsaw" });

type Props = {
  requests: AccountRequest[];
  people: ForumPerson[];
  linkedUids: Set<string>;
  // Forum person an account is already linked to (made before approval existed).
  linkOf: (profileId: string) => ForumPerson | null;
  onDecided: (message: string) => void;
};

// Zarząd → Osoby z forum → Konta, top: who waits to be let in (design system:
// AccountAccess), and accounts without access.
export function AccountRequestsSection({ requests, people, linkedUids, linkOf, onDecided }: Props) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [pickingId, setPickingId] = useState<string | null>(null);
  // The person the board picked instead of the suggestion; null = no forum account.
  const [picked, setPicked] = useState<Record<string, ForumPerson | null>>({});
  const [query, setQuery] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const waiting = requests.filter((request) => request.status === "pending");
  const blocked = requests.filter((request) => request.status === "blocked");
  const saveFailed = tr("Nie udało się zapisać. Spróbuj ponownie.", "Could not save. Try again.");

  async function decide(request: AccountRequest, status: "approved" | "blocked", message: string) {
    setSavingId(request.profileId);
    setErrorMessage(null);
    const error = await setAccountAccess(request.profileId, status);
    setSavingId(null);
    if (error) {
      setErrorMessage(saveFailed);
      return;
    }
    onDecided(message);
  }

  async function approve(request: AccountRequest, person: ForumPerson | null | undefined) {
    setSavingId(request.profileId);
    setErrorMessage(null);
    // undefined: let in without touching the forum link.
    if (person !== undefined && supabaseAuthClient) {
      const { error } = await supabaseAuthClient.rpc("board_set_forum_identity", {
        p_profile_id: request.profileId,
        p_forum_uid: person?.forumUid ?? null,
        p_no_forum_account: person === null,
      });
      if (error) {
        console.warn("[account-access] link", error);
        setSavingId(null);
        setErrorMessage(saveFailed);
        return;
      }
    }
    await decide(request, "approved", tr(`${request.fullName} ma dostęp.`, `${request.fullName} is in.`));
  }

  function renderPicker(request: AccountRequest) {
    const key = nameKey(query);
    const options = people
      .filter((person) => !linkedUids.has(person.forumUid))
      .filter((person) => !key || nameKey(person.fullName).includes(key))
      .sort(compareBySurname)
      .slice(0, 12);
    const choose = (person: ForumPerson | null) => {
      setPicked((current) => ({ ...current, [request.profileId]: person }));
      setPickingId(null);
    };
    return (
      <View style={styles.picker}>
        <TextField
          label={tr("Szukaj osoby z forum", "Search forum people")}
          value={query}
          onChangeText={setQuery}
          placeholder={tr("Nazwisko", "Surname")}
        />
        <View style={styles.pickerList}>
          {options.map((person, index) => (
            <Pressable
              key={person.forumUid}
              accessibilityRole="button"
              onPress={() => choose(person)}
              style={[styles.pickerRow, index > 0 && listRowStyles.divider]}
            >
              <Text style={styles.name}>{person.fullName}</Text>
              {person.instrument ? <Text style={styles.meta}>{person.instrument}</Text> : null}
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={() => choose(null)}
            style={[styles.pickerRow, listRowStyles.divider]}
          >
            <Text style={styles.meta}>{tr("Bez konta na forum", "No forum account")}</Text>
          </Pressable>
        </View>
        <Button variant="secondary" label={tr("Anuluj", "Cancel")} onPress={() => setPickingId(null)} />
      </View>
    );
  }

  function renderWaiting(request: AccountRequest, index: number) {
    const isSaving = savingId === request.profileId;
    const hasPick = request.profileId in picked;
    const current = linkOf(request.profileId);
    const match = suggestForumPerson(
      request.fullName,
      request.instrument,
      people.filter((person) => !linkedUids.has(person.forumUid) || person.forumUid === current?.forumUid),
    );
    const person = hasPick ? picked[request.profileId] : (current ?? match ?? undefined);
    // Somebody with this name already has an account: a second one is suspicious.
    const taken =
      !hasPick && !current
        ? people.find((other) => linkedUids.has(other.forumUid) && nameKey(other.fullName) === nameKey(request.fullName))
        : undefined;
    const created = request.createdAt ? CREATED_DATE.format(new Date(request.createdAt)) : null;
    const personLabel = person ? [person.fullName, person.instrument].filter(Boolean).join(" · ") : "";

    return (
      <View key={request.profileId} style={[styles.row, index > 0 && listRowStyles.divider]}>
        <Text style={styles.name}>{request.fullName}</Text>
        <Text style={styles.meta}>
          {[request.instrument, created ? tr(`założone ${created}`, `created ${created}`) : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {request.email ? <Text style={styles.meta}>{request.email}</Text> : null}
        {taken ? (
          <Notice tone="error">{tr(`${taken.fullName} ma już konto`, `${taken.fullName} already has an account`)}</Notice>
        ) : (
          <Text style={styles.meta}>
            {person
              ? tr(`Na forum: ${personLabel}`, `On the forum: ${personLabel}`)
              : person === null
                ? tr("Bez konta na forum", "No forum account")
                : tr("Nie znaleziono na forum", "Not found on the forum")}
          </Text>
        )}
        {pickingId === request.profileId ? (
          renderPicker(request)
        ) : (
          <View style={styles.actions}>
            {taken ? null : (
              <Button label={tr("Wpuść", "Let in")} loading={isSaving} onPress={() => approve(request, person)} />
            )}
            <Button
              variant="secondary"
              label={person ? tr("Wybierz inną osobę", "Pick another person") : tr("Wybierz osobę", "Pick a person")}
              disabled={isSaving}
              onPress={() => {
                setPickingId(request.profileId);
                setQuery(request.fullName.split(/\s+/).pop() ?? "");
              }}
            />
            <ConfirmAction
              label={tr("Odrzuć", "Reject")}
              question={tr(`Odrzucić konto ${request.fullName}?`, `Reject the account of ${request.fullName}?`)}
              disabled={isSaving}
              onConfirm={() =>
                decide(request, "blocked", tr(`Odrzucono: ${request.fullName}.`, `Rejected: ${request.fullName}.`))
              }
            />
          </View>
        )}
      </View>
    );
  }

  if (requests.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrapper}>
      {errorMessage ? <Notice tone="error">{errorMessage}</Notice> : null}
      {waiting.length > 0 ? (
        <>
          <Text style={styles.kicker}>
            {tr(`Czekają na dostęp · ${waiting.length}`, `Waiting for access · ${waiting.length}`)}
          </Text>
          <Card variant="list">{waiting.map(renderWaiting)}</Card>
        </>
      ) : null}
      {blocked.length > 0 ? (
        <>
          <Text style={styles.kicker}>{tr(`Bez dostępu · ${blocked.length}`, `No access · ${blocked.length}`)}</Text>
          <Card variant="list">
            {blocked.map((request, index) => (
              <View key={request.profileId} style={[styles.row, index > 0 && listRowStyles.divider]}>
                <Text style={styles.name}>{request.fullName}</Text>
                <Text style={styles.meta}>{[request.instrument, request.email].filter(Boolean).join(" · ")}</Text>
                <View style={styles.actions}>
                  <Button
                    variant="secondary"
                    label={tr("Przywróć dostęp", "Restore access")}
                    loading={savingId === request.profileId}
                    onPress={() =>
                      decide(request, "approved", tr(`${request.fullName} ma dostęp.`, `${request.fullName} is in.`))
                    }
                  />
                </View>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </View>
  );
}

const styles = themedStyles((colors) => ({
  wrapper: {
    gap: tokens.spacing.sm,
  },
  kicker: {
    ...textStyles.kicker,
    marginTop: tokens.spacing.xs,
  },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.ink,
  },
  meta: {
    fontSize: 13,
    color: colors.muted,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacing.xs,
    marginTop: 4,
  },
  picker: {
    gap: tokens.spacing.sm,
    marginTop: 4,
  },
  pickerList: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: tokens.radii.md,
    overflow: "hidden",
  },
  pickerRow: {
    minHeight: 44,
    paddingHorizontal: tokens.spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacing.sm,
  },
}));
