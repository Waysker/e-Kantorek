import { Text, View } from "react-native";

import { tr } from "../i18n";
import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { AuthLayout } from "../ui/AuthLayout";
import { Button } from "../ui/Button";

type AccessGateScreenProps = {
  blocked: boolean;
  fullName: string;
  instrument: string | null;
  email: string | null;
  isChecking: boolean;
  onCheckAgain: () => void;
  onSignOut: () => void;
};

// What a new account sees until the board lets it in (design system: AccountAccess).
export function AccessGateScreen(props: AccessGateScreenProps) {
  return (
    <AuthLayout>
      <View style={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {props.blocked
            ? tr("To konto nie ma dostępu", "This account has no access")
            : tr("Czekasz na dostęp", "Waiting for access")}
        </Text>
        <Text style={styles.copy}>
          {props.blocked
            ? tr("Jeśli grasz w orkiestrze, napisz do zarządu.", "If you play in the orchestra, write to the board.")
            : tr(
                "Zarząd musi potwierdzić, że należysz do orkiestry.",
                "The board has to confirm that you belong to the orchestra.",
              )}
        </Text>
        {props.blocked ? null : (
          <View style={styles.who}>
            <Text style={styles.name}>{props.fullName}</Text>
            {props.instrument ? <Text style={styles.detail}>{props.instrument}</Text> : null}
            {props.email ? <Text style={styles.detail}>{props.email}</Text> : null}
          </View>
        )}
        {props.blocked ? null : (
          <Button
            label={tr("Sprawdź ponownie", "Check again")}
            loading={props.isChecking}
            onPress={props.onCheckAgain}
          />
        )}
        <Button variant="secondary" label={tr("Wyloguj", "Sign out")} onPress={props.onSignOut} />
      </View>
    </AuthLayout>
  );
}

const styles = themedStyles((colors) => ({
  content: {
    gap: tokens.spacing.sm,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.3,
    color: colors.ink,
  },
  copy: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
  },
  who: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: tokens.radii.md,
    padding: tokens.spacing.sm,
    gap: 2,
  },
  name: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.ink,
  },
  detail: {
    fontSize: 14,
    color: colors.ink,
  },
}));
