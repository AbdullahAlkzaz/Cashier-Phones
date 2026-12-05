import { z } from "zod";

export const stocktakeScopeSchema = z.enum(["all", "products", "phones"]);
export type StocktakeScope = z.infer<typeof stocktakeScopeSchema>;

export const stocktakeIdParamsSchema = z.object({
  id: z.coerce.number().int().min(1),
});

export const stocktakeOpenSchema = z.object({
  scope: stocktakeScopeSchema.default("all"),
  notes: z.string().trim().max(500).optional(),
});

const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

export const stocktakeListSchema = z.object({ page, page_size: pageSize });

export const stocktakeItemsQuerySchema = z.object({
  page,
  page_size: pageSize,
  kind: z.enum(["products", "phones"]).optional(),
  state: z.enum(["all", "uncounted", "counted", "differences"]).default("all"),
  q: z.string().trim().max(100).optional(),
});

/** Absolute counted quantity for one product (not an increment). */
export const stocktakeCountProductSchema = z.object({
  product_id: z.number().int().min(1),
  counted_qty: z.number().int().min(0).max(1_000_000),
});

export const stocktakeScanPhoneSchema = z.object({
  imei: z.string().trim().min(1).max(32),
});

export const stocktakeApproveSchema = z.object({
  /** Items whose balance moved after the session opened. Only these are applied despite the movement. */
  accept_changed_item_ids: z.array(z.number().int().min(1)).max(10_000).default([]),
});

export const stocktakeCancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
