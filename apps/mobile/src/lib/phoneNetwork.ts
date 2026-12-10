import NetInfo from "@react-native-community/netinfo";

/** The phone's IPv4 on Wi-Fi/Ethernet; undefined on mobile data or when offline. */
export async function getPhoneLanIp(): Promise<string | undefined> {
  const state = await NetInfo.fetch();
  if (state.type !== "wifi" && state.type !== "ethernet") return undefined;
  const ip = (state.details as { ipAddress?: string | null } | null)?.ipAddress;
  return ip ?? undefined;
}
