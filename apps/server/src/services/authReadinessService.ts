import type { Db } from "../db/index.js";
import {
  hasActiveCashierWithPin,
  hasLocalCashierDevice,
  hasOwnerPassword,
  usersWithoutPermissions,
} from "../repositories/authRepository.js";

/** Arabic reasons shown by the owner-only switch before auth_enforced can be turned on. */
export function missingAuthPrerequisites(db: Db): string[] {
  const missing: string[] = [];
  if (!hasOwnerPassword(db)) missing.push("أضف كلمة سر للمالك");
  if (!hasActiveCashierWithPin(db)) missing.push("أضف كاشيرًا نشطًا له PIN");
  if (!hasLocalCashierDevice(db)) missing.push("سجّل جهاز الكاشير المحلي");
  if (usersWithoutPermissions(db).length)
    missing.push("امنح كل مستخدم صلاحية واحدة على الأقل");
  return missing;
}
