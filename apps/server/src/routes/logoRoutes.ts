import fs from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";
import { audit } from "../services/auditService.js";
import { getSetting, updateSettings } from "../services/settingsService.js";
import {
  logoErrors,
  removeShopLogoFile,
  resolveShopLogoFile,
  saveShopLogo,
} from "../services/shopLogoService.js";

const deviceName = (req: FastifyRequest): string | undefined => {
  try {
    return decodeURIComponent(String(req.headers["x-device-name"] ?? "").slice(0, 120)).slice(0, 40) || undefined;
  } catch {
    return undefined;
  }
};

export function registerLogoRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    requireOwner: (req: FastifyRequest) => Promise<void>;
    imageDir?: string;
  },
): void {
  const { db, requireOwner } = deps;
  const dir = () => {
    if (!deps.imageDir) throw logoErrors.noStorage();
    return deps.imageDir;
  };

  app.get("/api/v1/settings/logo", async (_req, reply) => {
    const file = resolveShopLogoFile(dir(), getSetting(db, "logo_path"));
    if (!file) throw logoErrors.notFound();
    return reply.type("image/png").header("cache-control", "no-store").send(fs.createReadStream(file));
  });

  app.post("/api/v1/settings/logo", { preHandler: requireOwner }, async (req) => {
    const imageDir = dir();
    const part = await req.file();
    if (!part) throw logoErrors.badImage();
    const input = await part.toBuffer();
    if (part.file.truncated) throw logoErrors.tooBig();
    const logoPath = await saveShopLogo(imageDir, input);
    const before = getSetting(db, "logo_path");
    updateSettings(db, { logo_path: logoPath });
    removeShopLogoFile(imageDir, before);
    audit(db, {
      action: "settings.logo_update",
      deviceName: deviceName(req),
      before: { logo_path: before ?? "" },
      after: { logo_path: logoPath },
    });
    return { logo_path: logoPath };
  });

  app.delete("/api/v1/settings/logo", { preHandler: requireOwner }, async (req) => {
    const imageDir = dir();
    const before = getSetting(db, "logo_path");
    updateSettings(db, { logo_path: "" });
    removeShopLogoFile(imageDir, before);
    audit(db, {
      action: "settings.logo_remove",
      deviceName: deviceName(req),
      before: { logo_path: before ?? "" },
      after: { logo_path: "" },
    });
    return { logo_path: "" };
  });
}
