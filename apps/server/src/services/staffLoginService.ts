import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import { Errors } from "../errors.js";
import { audit } from "./auditService.js";
import type { AuthMeta } from "./authMeta.js";
import { assertManagedUser } from "./staffGuard.js";
import type { UsersService } from "./usersService.js";
import type { UserSessions } from "./userSessionsService.js";

/** PIN login with both a user-level DB lock and an independent per-device lock. */
export async function loginWithPin(
  db: Db,
  users: UsersService,
  sessions: UserSessions,
  input: { userId: number; pin: string; deviceId: number },
  meta: AuthMeta,
): Promise<{
  session_token: string;
  expires_in: number;
  user: { id: number; name: string; role: "cashier" | "technician" };
}> {
  const user = assertManagedUser(repo.findUserById(db, input.userId));
  if (!user.is_active) throw Errors.userInactive();

  const userWait = users.lockRemaining(user);
  const deviceWait = sessions.lockedForDevice(user.id, input.deviceId);
  if (userWait) throw Errors.locked(userWait);
  if (deviceWait) throw Errors.locked(deviceWait);

  if (!(await users.verifyPin(user, input.pin))) {
    const userResult = users.recordFailure(user);
    const deviceResult = sessions.recordDeviceFailure(user.id, input.deviceId);
    audit(db, {
      action: "auth.login_failed",
      entity: "user",
      entityId: user.id,
      ...meta,
      userId: user.id,
      deviceId: input.deviceId,
    });
    if (userResult.locked || deviceResult.locked) throw Errors.locked(60);
    throw Errors.badPin(userResult.remaining);
  }

  users.recordSuccess(user);
  sessions.recordDeviceSuccess(user.id, input.deviceId);
  const session = sessions.create(user.id, input.deviceId);
  audit(db, {
    action: "auth.login",
    entity: "user",
    entityId: user.id,
    ...meta,
    userId: user.id,
    deviceId: input.deviceId,
  });
  return {
    session_token: session.token,
    expires_in: session.expires_in,
    user: { id: user.id, name: user.name, role: user.role },
  };
}
