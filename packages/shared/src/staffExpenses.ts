/** One place for the categories a cashier may post with action.expense.create. */
export const STAFF_EXPENSE_CATEGORIES = ["كهرباء", "متنوعة"] as const;

export function isStaffExpenseCategory(name: string): boolean {
  return (STAFF_EXPENSE_CATEGORIES as readonly string[]).includes(name);
}
