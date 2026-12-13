import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { tr } from "../i18n";
import { themedStyles } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "./Button";

// A quiet text button that asks once before doing something.
export function ConfirmAction(props: {
  label: string;
  question: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [isAsking, setIsAsking] = useState(false);

  if (!isAsking) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={props.disabled}
        onPress={() => setIsAsking(true)}
        style={styles.quiet}
      >
        <Text style={styles.quietLabel}>{props.label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.ask}>
      <Text style={styles.question}>{props.question}</Text>
      <View style={styles.answers}>
        <Button
          variant="secondary"
          label={props.label}
          disabled={props.disabled}
          onPress={() => {
            setIsAsking(false);
            props.onConfirm();
          }}
        />
        <Button variant="secondary" label={tr("Anuluj", "Cancel")} onPress={() => setIsAsking(false)} />
      </View>
    </View>
  );
}

const styles = themedStyles((colors) => ({
  quiet: {
    minHeight: 44,
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  quietLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.muted,
  },
  ask: {
    gap: 6,
    width: "100%",
  },
  question: {
    fontSize: 14,
    color: colors.ink,
  },
  answers: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.spacing.xs,
  },
}));
