/** Counts the screens that want the bottom bar hidden; it shows again when the count is back to 0. */
export function createHoldCounter(onChange: (count: number) => void) {
  let count = 0;
  return {
    hold(): () => void {
      count += 1;
      onChange(count);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        count -= 1;
        onChange(count);
      };
    },
  };
}
