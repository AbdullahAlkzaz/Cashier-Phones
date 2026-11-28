import { z } from "zod";

/** 4–6 digits only. Stored as argon2id; never logged or returned. */
export const pinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "PIN يجب أن يكون من 4 إلى 6 أرقام");

export const staffRoleSchema = z.enum(["cashier", "technician"]);
export const deviceKindSchema = z.enum(["cashier_pc", "repair_pc", "mobile"]);

export const pairDeviceSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "كود الربط يجب أن يكون 6 أرقام"),
  name: z.string().trim().min(1, "اسم الجهاز مطلوب").max(80),
  lan_key: z.string().min(1, "مفتاح الشبكة مطلوب").max(200),
});

export const loginSchema = z.object({
  user_id: z.number().int().positive(),
  pin: pinSchema,
});

export const ownerLoginSchema = z.object({
  password: z.string().min(1, "كلمة السر مطلوبة").max(128),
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

export const authEnforcedUpdateSchema = z.object({
  enabled: z.boolean(),
});

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const pinUnlockSchema = z.object({
  pin: z.string().min(1, "مطلوب").max(128),
});
