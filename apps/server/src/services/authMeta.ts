/** Who performed a staff-auth management action, for audit_log's actor columns. */
export interface AuthMeta {
  deviceName?: string;
  userId?: number | null;
  deviceId?: number | null;
}
