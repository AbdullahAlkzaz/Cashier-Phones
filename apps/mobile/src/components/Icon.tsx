import { Image, Text } from "react-native";
import { ICON_DATA, isIconName, type IconName } from "./iconData";

export { isIconName, type IconName };

/** Vector-style icon from the bundled Lucide set. An unknown name is drawn as plain text. */
export function Icon({
  name,
  size = 22,
  color,
}: {
  name: string;
  size?: number;
  color: string;
}) {
  if (!isIconName(name)) {
    return <Text style={{ fontSize: size * 0.9, color, textAlign: "center" }}>{name}</Text>;
  }
  return (
    <Image
      source={{ uri: ICON_DATA[name] }}
      style={{ width: size, height: size, tintColor: color }}
      resizeMode="contain"
      fadeDuration={0}
      accessible={false}
    />
  );
}
