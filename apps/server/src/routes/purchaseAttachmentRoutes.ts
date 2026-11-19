import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/purchaseAttachmentService.js";

type Guard = (request: FastifyRequest) => Promise<void>;

function param(request: FastifyRequest, name: string): number {
  const value = Number((request.params as Record<string, string>)[name]);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

const deleteSchema = z.object({
  reason: z.string().trim().min(3, "سبب الحذف مطلوب").max(300),
});

export function registerPurchaseAttachmentRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard; imageDir?: string },
): void {
  const { db, requireOwner, imageDir = "./data/images" } = deps;

  app.get(
    "/api/v1/purchases/:id/attachments",
    { preHandler: requireOwner },
    async (request) => service.listAttachments(db, param(request, "id")),
  );

  app.post(
    "/api/v1/purchases/:id/attachments",
    { preHandler: requireOwner },
    async (request, reply) => {
      const invoiceId = param(request, "id");
      const part = await request.file();
      if (!part || part.fieldname !== "file") throw Errors.attachmentMissing();
      let buffer: Buffer;
      try {
        buffer = await part.toBuffer();
      } catch (error) {
        if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE")
          throw Errors.attachmentTooLarge();
        throw error;
      }
      if (part.file.truncated) throw Errors.attachmentTooLarge();
      const saved = await service.saveAttachment(
        db,
        invoiceId,
        buffer,
        part.filename ?? "",
        imageDir,
      );
      return reply.status(201).send(saved);
    },
  );

  app.get(
    "/api/v1/purchases/:id/attachments/:attId",
    { preHandler: requireOwner },
    async (request, reply) => {
      const { file, mime, name } = service.attachmentFile(
        db,
        param(request, "id"),
        param(request, "attId"),
        imageDir,
      );
      try {
        await fs.access(file);
      } catch {
        throw Errors.attachmentNotFound();
      }
      const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
      return reply
        .header("content-type", mime)
        .header(
          "content-disposition",
          `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        )
        .send(createReadStream(file));
    },
  );

  app.delete(
    "/api/v1/purchases/:id/attachments/:attId",
    { preHandler: requireOwner },
    async (request, reply) => {
      const { reason } = deleteSchema.parse(request.body);
      service.deleteAttachment(
        db,
        param(request, "id"),
        param(request, "attId"),
        reason,
      );
      return reply.status(204).send();
    },
  );
}
