import { useEffect, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import { getApiImageContext } from "../lib/api";
import { colors } from "../theme";

export type ImageContext = { baseUrl: string; headers: Record<string, string> };

export function useImageContext(): ImageContext | null {
  const [ctx, setCtx] = useState<ImageContext | null>(null);
  useEffect(() => {
    let alive = true;
    void getApiImageContext().then((value) => {
      if (alive) setCtx(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return ctx;
}

/** Product photo; an icon tile when there is none (phones have no thumbnail route yet). */
export function ProductThumb({
  ctx,
  productId,
  hasImage,
  icon,
  version,
}: {
  ctx: ImageContext | null;
  productId: number | null;
  hasImage: boolean;
  icon: string;
  /** The stored image path: a new upload gets a new path, so the URL busts the photo cache. */
  version?: string | null;
}) {
  if (ctx && productId !== null && hasImage) {
    const suffix = version ? `&v=${encodeURIComponent(version)}` : "";
    return (
      <Image
        source={{
          uri: `${ctx.baseUrl}/api/v1/products/${productId}/image?variant=thumb${suffix}`,
          headers: ctx.headers,
        }}
        style={styles.thumb}
      />
    );
  }
  return (
    <View style={[styles.thumb, styles.fallback]}>
      <Icon name={icon} size={22} color={colors.muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 52, height: 52, borderRadius: 12 },
  fallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.graySoft,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
});
