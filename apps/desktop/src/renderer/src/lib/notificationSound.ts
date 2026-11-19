export type SoundKind = "success" | "error" | "warning" | "info";
export type SoundSettings = { enabled: boolean; volume: number };
const KEY = "cashier.notification.sound";
const defaults: SoundSettings = { enabled: true, volume: 0.25 };
export function getSoundSettings(): SoundSettings {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(KEY) ?? "null",
    ) as Partial<SoundSettings> | null;
    return {
      enabled: parsed?.enabled ?? defaults.enabled,
      volume: Math.min(1, Math.max(0, parsed?.volume ?? defaults.volume)),
    };
  } catch {
    return defaults;
  }
}
export function saveSoundSettings(value: SoundSettings) {
  localStorage.setItem(KEY, JSON.stringify(value));
}
export function playNotificationSound(
  kind: SoundKind,
  settings = getSoundSettings(),
) {
  if (!settings.enabled || kind === "info") return;
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.value = settings.volume;
    gain.connect(context.destination);
    const tone = (frequency: number, offset: number) => {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      const start = context.currentTime + offset;
      oscillator.start(start);
      gain.gain.setValueAtTime(settings.volume, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      oscillator.stop(start + 0.15);
    };
    if (kind === "success") tone(660, 0);
    else if (kind === "warning") tone(440, 0);
    else {
      tone(330, 0);
      tone(220, 0.18);
    }
    window.setTimeout(() => void context.close(), 500);
  } catch {
    /* Browsers may block audio until a user gesture. */
  }
}
