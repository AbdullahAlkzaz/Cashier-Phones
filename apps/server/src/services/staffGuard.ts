import { Errors } from "../errors.js";
import type { StaffRole, UserRow } from "../repositories/authRepository.js";

export type ManagedUserRow = Omit<UserRow, "role"> & { role: StaffRole };

/** Every staff-management and PIN path goes through here; the owner row is identity only. */
export function assertManagedUser(user: UserRow | undefined): ManagedUserRow {
  if (!user) throw Errors.userNotFound();
  if (user.role === "owner") throw Errors.ownerNotStaff();
  return user as ManagedUserRow;
}
