import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/authRepository.js";
import type { DeviceKind, DeviceRow } from "../repositories/authRepository.js";
import { Errors } from "../errors.js";
import { audit } from "./auditService.js";
import type { AuthMeta } from "./authMeta.js";

const iso = (ms: number) => new Date(ms).toISOString();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const hmacHex = (key: string, message: string) =>
  createHmac("sha256", key).update(message).digest("hex");

export interface SafeDevice {
  id: number;
  name: string;
  kind: DeviceKind;
  paired_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  is_current: boolean;
}

interface PairFailureState {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

/** Pairing codes and device tokens. Raw code/token are returned once; only hashes are stored. */
export class DevicesService {
  private pairFails = new Map<string, PairFailureState>();
  private globalPairFails: number[] = [];

  constructor(
    private db: Db,
    private now: () => number = Date.now,
    private codeTtlMs = 5 * 60 * 1000,
    private maxPairFails = 5,
    private pairLockMs = 10 * 60 * 1000,
    private pairWindowMs = 10 * 60 * 1000,
    private globalPairFailBudget = 20,
    private globalPairWindowMs = 10 * 60 * 1000,
  ) {}

  createPairingCode(
    kind: DeviceKind,
    meta: AuthMeta,
  ): { code: string; expires_in: number; expires_at: string; kind: DeviceKind } {
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const expiresAt = iso(this.now() + this.codeTtlMs);
    this.db.transaction(() => {
      const id = repo.insertPairingCode(this.db, {
        codeHash: sha256(code),
        kind,
        expiresAt,
      });
      audit(this.db, {
        action: "pairing_code.created",
        entity: "pairing_code",
        entityId: id,
        ...meta,
      });
    })();
    return {
      code,
      expires_in: this.codeTtlMs / 1000,
      expires_at: expiresAt,
      kind,
    };
  }

  /** Drop clients whose lock and failure window are both over; prevents unbounded growth. */
  private prunePairFails(): void {
    const now = this.now();
    for (const [client, fail] of this.pairFails) {
      if (fail.lockedUntil > now) continue;
      if (now - fail.windowStart >= this.pairWindowMs)
        this.pairFails.delete(client);
    }
  }

  /** Seconds remaining before this client can try pairing again. */
  lockedForClient(client: string | undefined): number {
    this.prunePairFails();
    if (!client) return 0;
    const fail = this.pairFails.get(client);
    if (!fail) return 0;
    if (fail.lockedUntil > this.now())
      return Math.ceil((fail.lockedUntil - this.now()) / 1000);
    return 0;
  }

  /** Kept for callers that still use the old name; it is keyed by clientKey now. */
  lockedForIp(client: string | undefined): number {
    return this.lockedForClient(client);
  }

  private recordGlobalFailure(meta: AuthMeta): void {
    const cutoff = this.now() - this.globalPairWindowMs;
    this.globalPairFails = this.globalPairFails.filter((at) => at > cutoff);
    this.globalPairFails.push(this.now());
    if (this.globalPairFails.length < this.globalPairFailBudget) return;
    const failures = this.globalPairFails.length;
    this.globalPairFails = [];
    this.db.transaction(() => {
      const invalidated = repo.invalidateActivePairingCodes(this.db, iso(this.now()));
      audit(this.db, {
        action: "pairing_codes.global_invalidated",
        entity: "pairing_code",
        ...meta,
        after: { failures, invalidated },
      });
    })();
  }

  private recordPairFailure(client: string | undefined, meta: AuthMeta): void {
    this.prunePairFails();
    if (client) {
      const current = this.pairFails.get(client);
      const fail =
        !current || this.now() - current.windowStart >= this.pairWindowMs
          ? { count: 0, windowStart: this.now(), lockedUntil: 0 }
          : current;
      fail.count += 1;
      // Five wrong tries lock the client: the fifth is already refused as locked.
      if (fail.count >= this.maxPairFails - 1) {
        fail.lockedUntil = this.now() + this.pairLockMs;
        fail.windowStart = this.now();
        fail.count = 0;
        this.pairFails.set(client, fail);
        audit(this.db, {
          action: "device.pair_locked",
          deviceName: meta.deviceName,
          ...meta,
          after: { seconds: this.pairLockMs / 1000 },
        });
      } else {
        this.pairFails.set(client, fail);
      }
    }
    this.recordGlobalFailure(meta);
    audit(this.db, { action: "device.pair_failed", deviceName: meta.deviceName, ...meta });
  }

  pair(
    input: { code: string; name: string; lanKey?: string },
    lanKeyValid: boolean,
    meta: AuthMeta,
    clientKey?: string,
  ): { device_id: number; token: string; kind: DeviceKind; name: string } {
    const wait = this.lockedForClient(clientKey);
    if (wait) throw Errors.locked(wait);
    try {
      // The code is the credential now; a legacy client may still send its LAN key.
      if (input.lanKey && !lanKeyValid) throw Errors.badLanKey();
      const codeHash = sha256(input.code);
      const codeRow = repo.findPairingCodeByHash(this.db, codeHash);
      if (!codeRow) throw Errors.badPairingCode();
      const a = Buffer.from(codeRow.code_hash, "hex");
      const b = Buffer.from(codeHash, "hex");
      if (a.length !== b.length || !timingSafeEqual(a, b))
        throw Errors.badPairingCode();
      if (Date.parse(codeRow.expires_at) <= this.now())
        throw Errors.pairingCodeExpired();

      const token = randomBytes(32).toString("hex");
      const name = input.name.trim();
      const result = this.db.transaction(() => {
        if (!repo.consumePairingCode(this.db, codeRow.id, iso(this.now())))
          throw Errors.badPairingCode();
        const deviceId = repo.insertDevice(this.db, {
          name,
          kind: codeRow.kind,
          tokenHash: sha256(token),
          pairedAt: iso(this.now()),
        });
        audit(this.db, {
          action: "device.paired",
          entity: "device",
          entityId: deviceId,
          ...meta,
        });
        return { device_id: deviceId, token, kind: codeRow.kind, name };
      })();
      this.pairFails.delete(clientKey ?? "");
      return result;
    } catch (error) {
      this.recordPairFailure(clientKey, meta);
      throw error;
    }
  }

  /**
   * Lets a paired device check this server before sending its token. The device proves it
   * knows the token (hint) and gets a proof only a server holding the token hash can build.
   * Revoked devices are included so the normal API can still answer "revoked".
   */
  proveIdentity(nonce: string, hint: string): string | null {
    const given = Buffer.from(hint, "hex");
    for (const row of repo.listDevices(this.db)) {
      const expected = Buffer.from(hmacHex(row.token_hash, `client:${nonce}`), "hex");
      if (expected.length === given.length && timingSafeEqual(expected, given))
        return hmacHex(row.token_hash, `server:${nonce}`);
    }
    return null;
  }

  resolve(token: string | undefined): DeviceRow {
    if (!token) throw Errors.deviceTokenInvalid();
    const row = repo.findDeviceByTokenHash(this.db, sha256(token));
    if (!row) throw Errors.deviceTokenInvalid();
    if (row.revoked_at !== null) throw Errors.deviceRevoked();
    repo.touchDevice(this.db, row.id, iso(this.now()));
    return row;
  }

  /**
   * The Cashier PC is local and needs no pairing code. The device row is reused even when the
   * main-process token changes (an app restart), so restarts cannot multiply cashier_pc rows.
   */
  ensureLocal(localToken: string): DeviceRow {
    const tokenHash = sha256(`cashier-pc:${localToken}`);
    const existing = repo.findDeviceByTokenHash(this.db, tokenHash);
    if (existing) {
      if (existing.revoked_at !== null) throw Errors.deviceRevoked();
      repo.touchDevice(this.db, existing.id, iso(this.now()));
      return existing;
    }
    const local = repo.findLocalCashierDevice(this.db, "كاشير");
    if (local) {
      this.db.transaction(() => {
        repo.bindDeviceTokenHash(this.db, local.id, tokenHash);
        repo.touchDevice(this.db, local.id, iso(this.now()));
      })();
      return repo.findDeviceById(this.db, local.id)!;
    }
    const id = this.db.transaction(() =>
      repo.insertDevice(this.db, {
        name: "كاشير",
        kind: "cashier_pc",
        tokenHash,
        pairedAt: iso(this.now()),
      }),
    )();
    return repo.findDeviceById(this.db, id)!;
  }

  list(currentDeviceId?: number | null): SafeDevice[] {
    return repo.listDevices(this.db).map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      paired_at: row.paired_at,
      last_seen_at: row.last_seen_at,
      revoked_at: row.revoked_at,
      is_current: currentDeviceId === row.id,
    }));
  }

  rename(id: number, name: string, meta: AuthMeta): SafeDevice {
    const row = repo.findDeviceById(this.db, id);
    if (!row) throw Errors.deviceNotFound();
    this.db.transaction(() => {
      this.db.prepare("UPDATE devices SET name = ? WHERE id = ?").run(name, id);
      audit(this.db, {
        action: "device.renamed",
        entity: "device",
        entityId: id,
        before: { name: row.name },
        after: { name },
        ...meta,
      });
    })();
    return {
      id,
      name,
      kind: row.kind,
      paired_at: row.paired_at,
      last_seen_at: row.last_seen_at,
      revoked_at: row.revoked_at,
      is_current: meta.deviceId === id,
    };
  }

  revoke(id: number, meta: AuthMeta): { ok: true } {
    const row = repo.findDeviceById(this.db, id);
    if (!row) throw Errors.deviceNotFound();
    if (meta.deviceId === id) throw Errors.currentDevice();
    this.db.transaction(() => {
      repo.revokeDevice(this.db, id, iso(this.now()));
      repo.endSessionsForDevice(this.db, id, iso(this.now()));
      audit(this.db, {
        action: "device.revoked",
        entity: "device",
        entityId: id,
        before: { revoked_at: row.revoked_at },
        after: { revoked_at: iso(this.now()) },
        ...meta,
      });
    })();
    return { ok: true };
  }
}
