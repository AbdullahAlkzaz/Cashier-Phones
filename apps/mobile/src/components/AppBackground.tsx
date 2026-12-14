import { memo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { appBackground } from "../theme";

type Blob = { top: number; size: number; color: string; left?: number; right?: number };

const BackgroundBlobs = memo(function BackgroundBlobs() {
  const blobs = appBackground.blobs as readonly Blob[];
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={styles.base} />
      {blobs.map((blob, index) => (
        <View
          key={index}
          style={{
            position: "absolute",
            top: blob.top,
            left: blob.left,
            right: blob.right,
            width: blob.size,
            height: blob.size,
            borderRadius: blob.size / 2,
            backgroundColor: blob.color,
          }}
        />
      ))}
    </View>
  );
});

/**
 * Static soft background (no blur/animation): near-white base + soft low-opacity
 * blue blobs near the top. Colors/sizes live in theme tokens.
 */
export function AppBackground({ children }: { children: ReactNode }) {
  return (
    <View style={styles.root}>
      <BackgroundBlobs />
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: appBackground.base },
  base: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: appBackground.base },
  content: { flex: 1 },
});
