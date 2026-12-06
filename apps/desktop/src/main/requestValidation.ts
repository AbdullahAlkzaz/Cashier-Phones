import type { BridgeFile } from "../shared/bridge.js";

export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequestError";
  }
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 10;
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
export const MAX_BODY_CHARS = 5_000_000;
const MAX_FIELDS = 10;

const JSON_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const BLOB_METHODS = ["GET", "POST"];
const NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f\\]/;

export type ParsedRequest =
  | { kind: "json"; id: string; path: string; method: string; bodyJson?: string; clearOwner: boolean }
  | { kind: "blob"; id: string; path: string; method: string; bodyJson?: string; clearOwner: boolean }
  | {
      kind: "form";
      id: string;
      path: string;
      fields: Array<[string, string]>;
      files: BridgeFile[];
      clearOwner: boolean;
    };

/** A path below /api/v1 only: no scheme, host, backslash, dot segment or control character. */
export function isSafeApiPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  if (value[0] !== "/" || value.startsWith("//") || value.includes("#")) return false;
  if (CONTROL_RE.test(value)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  if (CONTROL_RE.test(decoded)) return false;
  const segments = (decoded.split("?")[0] ?? "").split("/");
  return !segments.includes("..") && !segments.includes(".");
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new InvalidRequestError(`${what} must be an object`);
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: string[], what: string): void {
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) throw new InvalidRequestError(`${what}: unexpected field`);
}

function parseBody(value: unknown, method: string): string | undefined {
  if (value === undefined) return undefined;
  if (method === "GET") throw new InvalidRequestError("a GET request cannot carry a body");
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new InvalidRequestError("body is not serializable");
  }
  if (json === undefined || json.length > MAX_BODY_CHARS)
    throw new InvalidRequestError("body is invalid or too large");
  return json;
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

function parseFiles(value: unknown): BridgeFile[] {
  if (!Array.isArray(value) || value.length > MAX_FILES)
    throw new InvalidRequestError("files are invalid");
  let total = 0;
  return value.map((entry) => {
    const file = record(entry, "file");
    onlyKeys(file, ["field", "name", "type", "data"], "file");
    const { field, name, type, data } = file;
    if (typeof field !== "string" || !NAME_RE.test(field)) throw new InvalidRequestError("file field");
    if (typeof name !== "string" || name.length === 0 || name.length > 255 || CONTROL_RE.test(name))
      throw new InvalidRequestError("file name");
    if (typeof type !== "string" || (type !== "" && !MIME_RE.test(type)))
      throw new InvalidRequestError("file type");
    if (!isArrayBuffer(data) || data.byteLength > MAX_FILE_BYTES)
      throw new InvalidRequestError("file data");
    total += data.byteLength;
    if (total > MAX_TOTAL_BYTES) throw new InvalidRequestError("files are too large");
    return { field, name, type, data };
  });
}

function parseFields(value: unknown): Array<[string, string]> {
  if (value === undefined) return [];
  const fields = record(value, "fields");
  const entries = Object.entries(fields);
  if (entries.length > MAX_FIELDS) throw new InvalidRequestError("too many fields");
  return entries.map(([name, text]) => {
    if (!NAME_RE.test(name) || typeof text !== "string" || text.length > 10_000)
      throw new InvalidRequestError("field");
    return [name, text];
  });
}

/**
 * Strict allow-list parser for what the Renderer may ask Main to do. Anything it
 * cannot express here (headers, absolute URLs, odd methods) is rejected, so the
 * Renderer can never choose authentication headers.
 */
export function parseRequest(raw: unknown): ParsedRequest {
  const req = record(raw, "request");
  const { id, kind, path } = req;
  if (typeof id !== "string" || !ID_RE.test(id)) throw new InvalidRequestError("id");
  if (!isSafeApiPath(path)) throw new InvalidRequestError("path");
  const clearRaw = req.clearOwnerOnAuthFailure;
  if (clearRaw !== undefined && typeof clearRaw !== "boolean")
    throw new InvalidRequestError("clearOwnerOnAuthFailure");
  const clearOwner = clearRaw ?? true;

  if (kind === "json" || kind === "blob") {
    onlyKeys(req, ["id", "kind", "path", "method", "body", "clearOwnerOnAuthFailure"], "request");
    const method = req.method === undefined ? "GET" : req.method;
    const allowed = kind === "json" ? JSON_METHODS : BLOB_METHODS;
    if (typeof method !== "string" || !allowed.includes(method))
      throw new InvalidRequestError("method");
    const bodyJson = parseBody(req.body, method);
    return bodyJson === undefined
      ? { kind, id, path, method, clearOwner }
      : { kind, id, path, method, bodyJson, clearOwner };
  }
  if (kind === "form") {
    onlyKeys(req, ["id", "kind", "path", "fields", "files", "clearOwnerOnAuthFailure"], "request");
    return {
      kind,
      id,
      path,
      fields: parseFields(req.fields),
      files: parseFiles(req.files),
      clearOwner,
    };
  }
  throw new InvalidRequestError("kind");
}
