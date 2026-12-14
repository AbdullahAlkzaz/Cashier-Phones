/**
 * IMEI column rule for invoice item tables: the column appears when at
 * least one line is a phone (`phone_id` set), even if an old phone line
 * has no IMEI value. Product-only invoices hide the column entirely.
 */
export function showsImeiColumn(
  items: ReadonlyArray<{ phone_id?: number | null }> | null | undefined,
): boolean {
  return (items ?? []).some((item) => item.phone_id != null);
}
