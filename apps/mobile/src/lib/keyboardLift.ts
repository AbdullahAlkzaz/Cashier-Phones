/** Extra bottom padding needed to keep a fixed footer above the keyboard. */
export function keyboardLift(
  keyboardHeight: number,
  bottomInset: number,
  platform: string,
): number {
  if (keyboardHeight <= 0) return 0;
  // On iOS the reported height includes the bottom safe area; on Android it doesn't.
  return platform === "ios" ? Math.max(keyboardHeight - bottomInset, 0) : keyboardHeight;
}
