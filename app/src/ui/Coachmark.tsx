import { createElement, useEffect, useState } from "react";
import { Platform, Pressable, Text, View, useWindowDimensions } from "react-native";

import { tr } from "../i18n";
import type { TourStep } from "../tour/tours";
import { textStyles } from "../theme/text";
import { colors, themedStyles, useTheme } from "../theme/theme";
import { tokens } from "../theme/tokens";
import { Button } from "./Button";

type Rect = { left: number; top: number; width: number; height: number };

type CoachmarkProps = {
  steps: TourStep[];
  index: number;
  /** Next step (tap on the element or "Dalej"); `false` when the element was never found. */
  onNext: (runAction: boolean) => void;
  onSkip: () => void;
};

const STYLE_ID = "coachmark-style";
const PAD = 4;

// Guided tip (Partytura → components/Coachmark): dims the screen, cuts out the
// element, rings it and shows a bubble with the step. Web only; native renders
// nothing. The bubble slides in and the ring pulses, unless reduced motion.
export function Coachmark({ steps, index, onNext, onSkip }: CoachmarkProps) {
  const step = steps[index];
  const { scheme } = useTheme();
  const { width: vw, height: vh } = useWindowDimensions();
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined" || document.getElementById(STYLE_ID)) {
      return;
    }
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent =
      "@keyframes coachHalo{0%{transform:scale(1);opacity:.9}100%{transform:scale(1.14);opacity:0}}" +
      "@keyframes coachRise{0%{transform:translateY(8px);opacity:0}100%{transform:translateY(0);opacity:1}}" +
      ".coach-halo{animation:coachHalo 1.6s ease-out infinite}.coach-bubble{animation:coachRise .28s ease-out both}" +
      "@media (prefers-reduced-motion:reduce){.coach-halo{animation:none;opacity:0}.coach-bubble{animation:none}}";
    document.head.appendChild(style);
  }, []);

  // Finds the element (it may appear a moment after navigating), then keeps its
  // position current. Not found within 3 s: the step is skipped.
  useEffect(() => {
    if (Platform.OS !== "web" || !step) {
      return;
    }
    setRect(null);
    let cancelled = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;

    const measure = (): boolean => {
      const element = document.getElementById(step.targetId);
      if (!element) {
        return false;
      }
      const box = element.getBoundingClientRect();
      setRect((current) =>
        current &&
        current.left === box.left &&
        current.top === box.top &&
        current.width === box.width &&
        current.height === box.height
          ? current
          : { left: box.left, top: box.top, width: box.width, height: box.height },
      );
      return true;
    };
    const find = () => {
      if (cancelled) {
        return;
      }
      if (measure()) {
        document.getElementById(step.targetId)?.scrollIntoView?.({ block: "center" });
        interval = setInterval(measure, 250);
      } else if (++tries > 30) {
        onNext(false);
      } else {
        timer = setTimeout(find, 100);
      }
    };
    find();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onSkip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener("keydown", onKey);
    };
    // onNext / onSkip are recreated every render of the parent; the step is the trigger.
  }, [step?.targetId, index]);

  if (Platform.OS !== "web" || !step || !rect) {
    return null;
  }

  const isLast = index === steps.length - 1;
  const bubbleWidth = Math.min(326, vw - 32);
  const centerX = rect.left + rect.width / 2;
  const left = Math.max(16, Math.min(centerX - bubbleWidth / 2, vw - bubbleWidth - 16));
  const arrowLeft = Math.max(24, Math.min(centerX - left, bubbleWidth - 24)) - 7;
  const below = rect.top + rect.height / 2 < vh / 2;
  const ringColor = scheme === "dark" ? colors.brand : colors.surface;
  const spot = { left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 };
  const fixed = { position: "fixed" } as const;

  return createElement(
    "div",
    { style: { ...fixed, inset: 0, zIndex: 1000 } },
    // Blocks everything outside the element.
    createElement("div", { style: { ...fixed, inset: 0 } }),
    createElement("div", {
      style: { ...fixed, ...spot, borderRadius: 14, boxShadow: `0 0 0 4000px ${colors.scrim}`, pointerEvents: "none" },
    }),
    createElement("div", {
      style: { ...fixed, ...spot, boxSizing: "border-box", borderRadius: 14, border: `2px solid ${ringColor}`, pointerEvents: "none" },
    }),
    createElement("div", {
      className: "coach-halo",
      style: { ...fixed, ...spot, boxSizing: "border-box", borderRadius: 14, border: `2px solid ${ringColor}`, pointerEvents: "none" },
    }),
    // Tapping the element goes on, like "Dalej".
    createElement("button", {
      type: "button",
      "aria-label": isLast ? tr("Gotowe", "Done") : tr("Dalej", "Next"),
      onClick: () => onNext(true),
      style: { ...fixed, ...spot, background: "transparent", border: 0, padding: 0, cursor: "pointer" },
    }),
    createElement(
      "div",
      {
        className: "coach-bubble",
        role: "dialog",
        "aria-label": tr(`Wskazówka ${index + 1} z ${steps.length}`, `Tip ${index + 1} of ${steps.length}`),
        style: {
          ...fixed,
          left,
          width: bubbleWidth,
          ...(below ? { top: rect.top + rect.height + PAD + 14 } : { bottom: vh - rect.top + PAD + 14 }),
          boxSizing: "border-box",
          padding: 16,
          display: "flex",
          flexDirection: "column",
          gap: 8,
          background: colors.surface,
          border: `1px solid ${colors.borderStrong}`,
          borderRadius: tokens.radii.lg,
        },
      },
      createElement("div", {
        style: {
          position: "absolute",
          left: arrowLeft,
          width: 14,
          height: 14,
          background: colors.surface,
          transform: "rotate(45deg)",
          ...(below
            ? { top: -8, borderLeft: `1px solid ${colors.borderStrong}`, borderTop: `1px solid ${colors.borderStrong}` }
            : { bottom: -8, borderRight: `1px solid ${colors.borderStrong}`, borderBottom: `1px solid ${colors.borderStrong}` }),
        },
      }),
      <Text key="kicker" style={styles.kicker}>
        {tr(`Krok ${index + 1} z ${steps.length}`, `Step ${index + 1} of ${steps.length}`)}
      </Text>,
      <Text key="title" style={styles.title}>
        {step.title}
      </Text>,
      <Text key="body" style={styles.body}>
        {step.body}
      </Text>,
      <View key="footer" style={styles.footer}>
        <View style={styles.dots}>
          {steps.map((_, dot) => (
            <View key={dot} style={[styles.dot, dot === index && styles.dotActive]} />
          ))}
        </View>
        <View style={styles.actions}>
          {isLast ? null : (
            <Pressable onPress={onSkip} accessibilityRole="button" style={styles.skip}>
              <Text style={styles.skipLabel}>{tr("Pomiń", "Skip")}</Text>
            </Pressable>
          )}
          <Button label={isLast ? tr("Gotowe", "Done") : tr("Dalej", "Next")} onPress={() => onNext(true)} />
        </View>
      </View>,
    ),
  );
}

const styles = themedStyles((colors) => ({
  kicker: textStyles.kicker,
  title: { fontSize: 16, lineHeight: 22, fontWeight: "700", color: colors.ink },
  body: textStyles.muted,
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 6 },
  dots: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { height: 6, width: 6, borderRadius: 3, backgroundColor: colors.borderStrong },
  dotActive: { width: 18, backgroundColor: colors.brand },
  actions: { flexDirection: "row", alignItems: "center", gap: 6 },
  skip: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center" },
  skipLabel: { fontSize: 14, fontWeight: "600", color: colors.brand },
}));
