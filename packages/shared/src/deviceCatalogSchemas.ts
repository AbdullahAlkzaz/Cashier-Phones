import { z } from "zod";

export const deviceCatalogTypeSchema = z.enum(["phone", "tablet"]);
export type DeviceCatalogType = z.infer<typeof deviceCatalogTypeSchema>;

export const deviceCatalogSearchQuerySchema = z.object({
  q: z.string().optional().default(""),
  type: deviceCatalogTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});
export type DeviceCatalogSearchQuery = z.infer<typeof deviceCatalogSearchQuerySchema>;

export const deviceCatalogSearchItemSchema = z.object({
  model_id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  device_type: z.enum(["phone", "tablet", "other"]),
  release_year: z.number().int().nullable(),
  label: z.string(),
});
export type DeviceCatalogSearchItem = z.infer<typeof deviceCatalogSearchItemSchema>;

export const deviceCatalogSearchResponseSchema = z.object({
  items: z.array(deviceCatalogSearchItemSchema),
});
export type DeviceCatalogSearchResponse = z.infer<typeof deviceCatalogSearchResponseSchema>;
