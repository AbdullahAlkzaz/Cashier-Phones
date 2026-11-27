/** Rows that can carry the expense-category profit flag. Legacy rows without the flag affect profit. */
export interface ProfitCategoryRow {
  affects_profit?: number | null;
}

/**
 * Owner draws are recorded in expense_categories but are not an expense of the business.
 * Any future profit report must filter categories through this one helper.
 */
export function profitAffectingCategory(row: ProfitCategoryRow | null | undefined): boolean {
  return row?.affects_profit !== 0;
}
