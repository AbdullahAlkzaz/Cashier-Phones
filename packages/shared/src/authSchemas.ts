import { z } from "zod";

/** 4–6 digits only. Stored as argon2id; never logged or returned. */
export const pinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "PIN يجب أن يكون من 4 إلى 6 أرقام");

export const staffRoleSchema = z.enum(["cashier", "technician"]);
export const deviceKindSchema = z.enum(["cashier_pc", "repair_pc", "mobile"]);

/** Legacy client-side schema: existing pairing screens still collect the LAN key. */
export const pairDeviceSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "كود الربط يجب أن يكون 6 أرقام"),
  name: z.string().trim().min(1, "اسم الجهاز مطلوب").max(80),
  lan_key: z.string().min(1, "مفتاح الشبكة مطلوب").max(200),
});

/** Server request: the 6-digit code is enough; legacy clients may still send the LAN key. */
export const pairDeviceRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "كود الربط يجب أن يكون 6 أرقام"),
  name: z.string().trim().min(1, "اسم الجهاز مطلوب").max(80),
  lan_key: z.string().max(200).optional(),
});

/** Remote tunnel URL: https only, trimmed, no trailing slash, at most 200 chars; empty = unset. */
export const remoteUrlUpdateSchema = z.object({
  remote_url: z
    .string()
    .max(500, "الرابط البعيد طويل جدًا")
    .transform((value) => value.trim().replace(/\/+$/, ""))
    .refine((value) => value.length <= 200, {
      message: "الرابط البعيد يجب ألا يتجاوز 200 حرف",
    })
    .refine(
      (value) =>
        value === "" || /^https:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(value),
      { message: "الرابط البعيد يجب أن يبدأ بـ https://" },
    ),
});

/** One field for staff PIN, owner PIN or owner password; the server decides which. */
export const loginSchema = z.object({
  secret: z.string().min(1, "اكتب رمز الدخول").max(128),
});

/** PIN المالك: 6 أرقام بالضبط، يُخزَّن كـ argon2id ولا يُعرض أبدًا. */
export const ownerPinSchema = z
  .string()
  .regex(/^\d{6}$/, "PIN المالك يجب أن يكون 6 أرقام");

export const ownerPinSetSchema = z.object({
  pin: ownerPinSchema,
  current_password: z
    .string()
    .min(1, "كلمة السر الحالية مطلوبة")
    .max(128),
});

/** PIN المالك أو كلمة السر — أحدهما فقط. */
export const ownerLoginSchema = z
  .object({
    pin: z.string().optional(),
    password: z.string().min(1, "كلمة السر مطلوبة").max(128).optional(),
  })
  .refine((value) => Boolean(value.pin) !== Boolean(value.password), {
    message: "اكتب PIN المالك أو كلمة السر",
    path: ["pin"],
  });

export const userCreateSchema = z.object({
  name: z.string().trim().min(1, "الاسم مطلوب").max(80),
  role: staffRoleSchema,
  pin: pinSchema,
});

export const userUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "الاسم مطلوب").max(80).optional(),
    role: staffRoleSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.role !== undefined || v.is_active !== undefined,
    { message: "لا يوجد تغيير" },
  );

export const resetPinSchema = z.object({ pin: pinSchema });

/** Names are checked against PERMISSION_CATALOG by the server, not by Zod. */
export const permissionsUpdateSchema = z.object({
  permissions: z.array(z.string().trim().min(1, "اسم الصلاحية مطلوب")).max(200),
});

export const pairingCodeCreateSchema = z.object({ kind: deviceKindSchema });

export const pairingCodeResponseSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  expires_in: z.number().int().positive(),
  expires_at: z.string().min(1),
  kind: deviceKindSchema,
  server_id: z.string().min(1),
  lan_url: z.string(),
  remote_url: z.string(),
  pair_url: z.string().min(1),
  server_time: z.string().min(1),
});

export const deviceRenameSchema = z.object({
  name: z.string().trim().min(1, "اسم الجهاز مطلوب").max(80, "اسم الجهاز طويل جدًا"),
});

export const authEnforcedUpdateSchema = z.object({
  enabled: z.boolean(),
});

/** 0 = no idle lock; the absolute 16-hour session expiry still applies. */
export const autoLockUpdateSchema = z.object({
  auto_lock_minutes: z
    .number()
    .int("المدة بالدقائق عدد صحيح")
    .min(0, "المدة لا يمكن أن تكون سالبة")
    .max(960, "المدة القصوى 16 ساعة"),
});

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

/** Unlock always belongs to the session's own person; same single field as login. */
export const authUnlockSchema = z.object({
  secret: z.string().min(1, "اكتب رمز الفتح").max(128),
});

/** Full connection info for an already paired device. tailscale_url is optional and
 *  only present when a Tailscale listener is actually running. */
export const connectionInfoSchema = z.object({
  server_id: z.string().min(1),
  name: z.string().min(1),
  lan_url: z.string(),
  remote_url: z.string(),
  tailscale_url: z.string().optional(),
});
export type ConnectionInfo = z.infer<typeof connectionInfoSchema>;
