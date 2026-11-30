import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  categoryCreateSchema,
  categoryListSchema,
  categoryUpdateSchema,
  movementListSchema,
  phoneCreateSchema,
  phoneListSchema,
  phoneNewBatchSchema,
  phoneUpdateSchema,
  phoneUsedCreateSchema,
  paginationSchema,
  productCreateSchema,
  productListSchema,
  productUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/inventoryRepository.js";
import * as service from "../services/inventoryService.js";
import * as imageService from "../services/productImageService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
interface RouteDeps {
  db: Db;
  requireOwnerIfPriceChange: Guard;
  requireOwner: Guard;
  imageDir?: string;
}

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerInventoryRoutes(
  app: FastifyInstance,
  { db, requireOwner, imageDir = "./data/images" }: RouteDeps,
): void {
  app.get("/api/v1/categories", async (request) =>
    service.getCategories(db, categoryListSchema.parse(request.query).search),
  );
  app.post(
    "/api/v1/categories",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createCategory(
            db,
            categoryCreateSchema.parse(request.body).name,
          ),
        ),
  );
  app.patch(
    "/api/v1/categories/:id",
    { preHandler: requireOwner },
    async (request) =>
      service.updateCategory(
        db,
        id(request),
        categoryUpdateSchema.parse(request.body),
      ),
  );
  app.delete(
    "/api/v1/categories/:id",
    { preHandler: requireOwner },
    async (request, reply) => {
      service.deleteCategory(db, id(request));
      return reply.status(204).send();
    },
  );
  app.post(
    "/api/v1/categories/:id/deactivate",
    { preHandler: requireOwner },
    async (request) => service.deactivateCategory(db, id(request)),
  );

  app.get("/api/v1/products", async (request) =>
    service.getProducts(db, productListSchema.parse(request.query)),
  );
  app.post(
    "/api/v1/products",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createProduct(db, productCreateSchema.parse(request.body)),
        ),
  );
  app.patch(
    "/api/v1/products/:id",
    { preHandler: requireOwner },
    async (request) =>
      service.updateProduct(
        db,
        id(request),
        productUpdateSchema.parse(request.body),
      ),
  );
  app.post(
    "/api/v1/products/:id/deactivate",
    { preHandler: requireOwner },
    async (request) => service.deactivateProduct(db, id(request)),
  );
  app.post(
    "/api/v1/products/:id/activate",
    { preHandler: requireOwner },
    async (request) => service.activateProduct(db, id(request)),
  );
  app.post(
    "/api/v1/products/:id/image",
    { preHandler: requireOwner },
    async (request) => {
      const part = await request.file();
      if (!part) throw Errors.imageMissing();
      if (part.fieldname !== "image") throw Errors.imageMissing();
      const buffer = await part.toBuffer();
      return imageService.saveProductImage(db, id(request), buffer, imageDir);
    },
  );
  app.delete(
    "/api/v1/products/:id/image",
    { preHandler: requireOwner },
    async (request) =>
      imageService.deleteProductImage(db, id(request), imageDir),
  );
  app.get("/api/v1/products/:id/image", async (request, reply) => {
    const query = request.query as { variant?: string };
    const file = imageService.productImageFile(
      db,
      id(request),
      query.variant === "thumb" ? "thumb" : "image",
      imageDir,
    );
    if (!file)
      return reply.status(404).send({
        code: "IMAGE_NOT_FOUND",
        message_ar: "لا توجد صورة لهذا المنتج",
      });
    return reply
      .type("image/webp")
      .send(
        await import("node:fs").then(({ createReadStream }) =>
          createReadStream(file),
        ),
      );
  });

  app.get("/api/v1/products/:id/profile", async (request) =>
    service.getProductProfile(db, id(request), paginationSchema.parse(request.query)),
  );
  app.get("/api/v1/inventory/summary", async () =>
    service.getInventorySummary(db),
  );
  app.get("/api/v1/phones", async (request) =>
    service.getPhones(db, phoneListSchema.parse(request.query)),
  );
  app.post(
    "/api/v1/phones",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(service.createPhone(db, phoneCreateSchema.parse(request.body))),
  );
  app.patch(
    "/api/v1/phones/:id",
    { preHandler: requireOwner },
    async (request) =>
      service.updatePhone(
        db,
        id(request),
        phoneUpdateSchema.parse(request.body),
      ),
  );
  app.get("/api/v1/phones/:id/images", async (request) =>
    service.getPhoneImages(db, id(request)),
  );
  app.post(
    "/api/v1/phones/:id/images",
    { preHandler: requireOwner },
    async (request) => {
      const parts: Array<{ toBuffer: () => Promise<Buffer> }> = [];
      for await (const part of request.files()) {
        const buffer = await part.toBuffer();
        parts.push({ toBuffer: async () => buffer });
      }
      if (!parts.length) throw Errors.imageMissing();
      return imageService.savePhoneImages(db, id(request), parts, imageDir);
    },
  );
  app.delete(
    "/api/v1/phones/:id/images/:imageId",
    { preHandler: requireOwner },
    async (request) => {
      const imageId = Number((request.params as { imageId: string }).imageId);
      if (!Number.isInteger(imageId) || imageId < 1) throw Errors.invalidId();
      await imageService.deletePhoneImage(db, id(request), imageId, imageDir);
    },
  );

  app.get("/api/v1/inventory/movements", async (request) =>
    service.getMovements(db, movementListSchema.parse(request.query)),
  );
  app.get("/api/v1/inventory/ledger", async (request) =>
    service.getLedger(db, movementListSchema.parse(request.query)),
  );

  app.post(
    "/api/v1/phones/new",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createPhonesNew(db, phoneNewBatchSchema.parse(request.body)),
        ),
  );
  app.post(
    "/api/v1/phones/used",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createUsedPhone(
            db,
            phoneUsedCreateSchema.parse(request.body),
          ),
        ),
  );
  app.get("/api/v1/phones/:id/images/:imageId", async (request, reply) => {
    const phoneId = id(request);
    const imageId = Number((request.params as { imageId: string }).imageId);
    if (!Number.isInteger(imageId) || imageId < 1) throw Errors.invalidId();
    const image = repo.findPhoneImage(db, imageId);
    if (!image || image.phone_id !== phoneId) throw Errors.phoneNotFound();
    const file = imageService.phoneImageFile(db, imageId, imageDir);
    if (!file)
      return reply.status(404).send({
        code: "IMAGE_NOT_FOUND",
        message_ar: "لا توجد صورة لهذا الهاتف",
      });
    return reply
      .type("image/webp")
      .send(
        await import("node:fs").then(({ createReadStream }) =>
          createReadStream(file),
        ),
      );
  });
}
