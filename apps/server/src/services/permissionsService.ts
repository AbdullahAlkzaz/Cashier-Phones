import {
  DEFAULT_TEMPLATES,
  OWNER_ONLY,
  OWNER_ONLY_SET,
  PERMISSION_CATALOG,
  isPermission,
  type StaffRole,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import { Errors } from "../errors.js";
import { audit } from "./auditService.js";
import type { AuthMeta } from "./authMeta.js";

export interface PermissionsResult {
  user_id: number;
  permissions: string[];
}

/** Per-user permissions are explicit rows; roles are templates, never a live decision. */
export class PermissionsService {
  constructor(private db: Db) {}

  catalog() {
    return {
      permissions: PERMISSION_CATALOG,
      templates: DEFAULT_TEMPLATES,
      owner_only: OWNER_ONLY,
    };
  }

  list(userId: number): PermissionsResult {
    if (!repo.findUserById(this.db, userId)) throw Errors.userNotFound();
    return { user_id: userId, permissions: repo.listUserPermissions(this.db, userId) };
  }

  replace(userId: number, input: readonly string[], meta: AuthMeta): PermissionsResult {
    const user = repo.findUserById(this.db, userId);
    if (!user) throw Errors.userNotFound();
    const permissions = this.validate(input);
    const before = repo.listUserPermissions(this.db, userId);
    this.db.transaction(() => {
      repo.replaceUserPermissions(this.db, userId, permissions);
      audit(this.db, {
        action: "permissions.updated",
        entity: "user",
        entityId: userId,
        before: { permissions: before },
        after: { permissions },
        ...meta,
      });
    })();
    return { user_id: userId, permissions };
  }

  applyTemplate(userId: number, meta: AuthMeta): PermissionsResult {
    const user = repo.findUserById(this.db, userId);
    if (!user) throw Errors.userNotFound();
    const permissions = DEFAULT_TEMPLATES[user.role as StaffRole];
    if (!permissions) throw Errors.userNotFound();
    const before = repo.listUserPermissions(this.db, userId);
    this.db.transaction(() => {
      repo.replaceUserPermissions(this.db, userId, permissions);
      audit(this.db, {
        action: "permissions.template_applied",
        entity: "user",
        entityId: userId,
        before: { permissions: before, role: user.role },
        after: { permissions, role: user.role },
        ...meta,
      });
    })();
    return { user_id: userId, permissions: [...permissions] };
  }

  private validate(input: readonly string[]): string[] {
    const unique = [...new Set(input)];
    for (const permission of unique) {
      if (!isPermission(permission)) throw Errors.unknownPermission(permission);
      if (OWNER_ONLY_SET.has(permission)) throw Errors.ownerOnlyPermission(permission);
    }
    return unique.sort();
  }
}
