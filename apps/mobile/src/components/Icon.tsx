import { Image } from "react-native";
import { ICON_DATA, isIconName, type IconName } from "./iconData";

export { isIconName, type IconName };

/** Vector-style icon from the bundled Lucide set. An unknown name renders nothing. */
export function Icon({
  name,
  size = 22,
  color,
}: {
  name: string;
  size?: number;
  color: string;
}) {
  if (!isIconName(name)) return null;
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
