import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Animated, type StyleProp, type ViewStyle } from "react-native";

export function FadeIn({
  children,
  delayMs = 0,
  durationMs = 180,
  style,
}: {
  children: ReactNode;
  delayMs?: number;
  durationMs?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let cancelled = false;
    let anim: Animated.CompositeAnimation | null = null;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (cancelled) return;
        if (reduce) {
          opacity.setValue(1);
          return;
        }
        anim = Animated.timing(opacity, {
          toValue: 1,
          duration: durationMs,
          delay: delayMs,
          useNativeDriver: true,
        });
        anim.start();
      })
      .catch(() => {
        if (!cancelled) opacity.setValue(1);
      });
    return () => {
      cancelled = true;
      anim?.stop();
    };
  }, [delayMs, durationMs, opacity]);

  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}
