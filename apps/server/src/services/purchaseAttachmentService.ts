import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/purchasesRepository.js";
import { audit } from "./auditService.js";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

/** Detects the real type from the file's first bytes; the extension and client mime are ignored. */
function detectType(b: Buffer): { mime: string; ext: string } | undefined {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { mime: "image/jpeg", ext: "jpg" };
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return { mime: "image/png", ext: "png" };
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return { mime: "image/webp", ext: "webp" };
  if (b.length >= 5 && b.subarray(0, 5).toString("latin1") === "%PDF-")
    return { mime: "application/pdf", ext: "pdf" };
  return undefined;
}

function cleanName(value: string): string {
  const base = value.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
  return cleaned || "attachment";
}

function safeStoredPath(value: string, imageDir: string): string | undefined {
  const root = path.resolve(imageDir);
  const candidate = path.resolve(root, value);
  return candidate.startsWith(`${root}${path.sep}`) ? candidate : undefined;
}

export function listAttachments(db: Db, invoiceId: number) {
  if (!repo.getPurchase(db, invoiceId)) throw Errors.purchaseNotFound();
  return repo.listAttachments(db, invoiceId);
}

export async function saveAttachment(
  db: Db,
  invoiceId: number,
  input: Buffer,
  originalName: string,
  imageDir: string,
): Promise<Record<string, unknown>> {
  const invoice = repo.getPurchase(db, invoiceId);
  if (!invoice) throw Errors.purchaseNotFound();
  if (invoice.status === "void") throw Errors.purchaseVoided();
  if (input.length > MAX_ATTACHMENT_BYTES) throw Errors.attachmentTooLarge();
  const type = detectType(input);
  if (!type) throw Errors.attachmentInvalid();

  const stored = path.posix.join(
    "purchase-attachments",
    String(invoiceId),
    `${randomUUID()}.${type.ext}`,
  );
  const full = safeStoredPath(stored, imageDir);
  if (!full) throw Errors.attachmentInvalid();
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, input);
  try {
    const name = cleanName(originalName);
    const id = db.transaction(() => {
      if (repo.countActiveAttachments(db, invoiceId) >= MAX_ATTACHMENTS)
        throw Errors.attachmentLimit();
      const newId = repo.insertAttachment(db, {
        invoice_id: invoiceId,
        stored_path: stored,
        original_name: name,
        mime: type.mime,
        size: input.length,
      });
      audit(db, {
        action: "purchase.attachment_add",
        entity: "purchase_invoice",
        entityId: invoiceId,
        after: { attachment_id: newId, original_name: name, size: input.length },
      });
      return newId;
    })();
    return repo.findAttachment(db, id)!;
  } catch (error) {
    await fs.rm(full, { force: true });
    throw error;
  }
}

export function deleteAttachment(
  db: Db,
  invoiceId: number,
  attachmentId: number,
  reason: string,
): void {
  db.transaction(() => {
    const row = repo.findAttachment(db, attachmentId);
    if (!row || row.invoice_id !== invoiceId || row.deleted_at)
      throw Errors.attachmentNotFound();
    repo.markAttachmentDeleted(db, attachmentId, reason);
    audit(db, {
      action: "purchase.attachment_delete",
      entity: "purchase_invoice",
      entityId: invoiceId,
      before: { attachment_id: attachmentId, original_name: row.original_name },
      after: { reason },
    });
  })();
}

export function attachmentFile(
  db: Db,
  invoiceId: number,
  attachmentId: number,
  imageDir: string,
): { file: string; mime: string; name: string } {
  const row = repo.findAttachment(db, attachmentId);
  if (!row || row.invoice_id !== invoiceId || row.deleted_at)
    throw Errors.attachmentNotFound();
  const file = safeStoredPath(row.stored_path as string, imageDir);
  if (!file) throw Errors.attachmentNotFound();
  return { file, mime: row.mime as string, name: row.original_name as string };
}
