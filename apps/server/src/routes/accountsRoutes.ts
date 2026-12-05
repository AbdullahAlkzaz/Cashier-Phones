import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  activityQuerySchema,
  adjustmentCreateSchema,
  channelCreateSchema,
  expenseImageQuerySchema,
  channelUpdateSchema,
  closingCreateSchema,
  closingListSchema,
  closingReopenSchema,
  closingReviewSchema,
  drawerDepositSchema,
  expenseCreateSchema,
  ledgerQuerySchema,
  mainSafeCountSchema,
  myExpensesQuerySchema,
  ownerDrawerDepositSchema,
  paginationSchema,
  paymentMethodsQuerySchema,
  serviceClosingSchema,
  statementQuerySchema,
  transferCreateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as service from "../services/accountsService.js";
import * as expenseImageService from "../services/expenseReceiptImageService.js";
import { idempotentWrite } from "./idempotentWrite.js";

export interface AccountsRouteDeps {
  db: Db;
  requireOwner: (req: FastifyRequest) => Promise<void>;
  /** Debt tab: customers/repairs for staff; supplier balances need tab.suppliers.account. */
  requireDebts: (req: FastifyRequest) => Promise<void>;
  canViewSupplierBalances: (req: FastifyRequest) => boolean;
  requireExpense: (req: FastifyRequest) => Promise<void>;
  isOwner: (req: FastifyRequest) => boolean;
  /** Owner session only: a staff session carrying a legacy owner token does not qualify. */
  isOwnerSession: (req: FastifyRequest) => boolean;
  isStaff: (req: FastifyRequest) => boolean;
  deviceName: (req: FastifyRequest) => string | undefined;
  imageDir?: string;
}

function numericParam(request: FastifyRequest, name: string): number {
  const value = Number((request.params as Record<string, string>)[name]);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerAccountsRoutes(app: FastifyInstance, deps: AccountsRouteDeps): void {
  const {
    db,
    requireOwner,
    requireDebts,
    canViewSupplierBalances,
    requireExpense,
    isOwner,
    isOwnerSession,
    isStaff,
    deviceName,
    imageDir = "./data/images",
  } = deps;
  const owner = { preHandler: requireOwner };
  const debts = { preHandler: requireDebts };
  const expense = { preHandler: requireExpense };
  // Runs in onRequest: reject before multipart/body parsing or any other handler.
  const requireExpenseImageOwner = async (req: FastifyRequest) => {
    if (!isOwnerSession(req)) throw Errors.expenseImageOwnerOnly();
  };
  const ownerImage = { onRequest: requireExpenseImageOwner };
  const P = "/api/v1/accounts";
  const codeParam = (req: FastifyRequest) => (req.params as { code: string }).code;
  const readImagePart = async (req: FastifyRequest): Promise<Buffer> => {
    const part = await req.file();
    if (!part || part.fieldname !== "image")
      throw new AppError(400, "EXPENSE_IMAGE_MISSING", "اختر صورة الفاتورة");
    let buffer: Buffer;
    try {
      buffer = await part.toBuffer();
    } catch (error) {
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE")
        throw Errors.imageTooLarge();
      throw error;
    }
    if (part.file.truncated) throw Errors.imageTooLarge();
    return buffer;
  };

  // Owner: balances, ledger, expenses, adjustments, review
  app.get(P, owner, async () => service.getAccounts(db));
  app.get(`${P}/debts`, debts, async (req) => {
    const q = paginationSchema.parse(req.query);
    return service.getAccountsDebts(db, {
      page: q.page,
      pageSize: q.page_size,
      includeSuppliers: canViewSupplierBalances(req),
    });
  });
  app.get(`${P}/financial-position`, owner, async () =>
    service.getFinancialPosition(db),
  );
  app.get(`${P}/activity`, owner, async (req) =>
    service.getActivity(db, activityQuerySchema.parse(req.query)),
  );
  app.get(`${P}/:code/transactions`, owner, async (req) =>
    service.getLedger(db, codeParam(req), ledgerQuerySchema.parse(req.query)),
  );
  app.get(`${P}/:code/statement`, owner, async (req) =>
    service.getStatement(db, codeParam(req), statementQuerySchema.parse(req.query)),
  );
  app.get(`${P}/expense-categories`, expense, async (req) =>
    service.getExpenseCategories(db, { isOwner: isOwner(req), isStaff: isStaff(req) }),
  );
  app.post(`${P}/expenses`, expense, async (req, reply) =>
    reply
      .status(201)
      .send(
        idempotentWrite(db, req, () => service.addExpense(db, expenseCreateSchema.parse(req.body), {
          deviceName: deviceName(req),
          isOwner: isOwner(req),
          isStaff: isStaff(req),
        })),
      ),
  );
  // Staff-only view: own expenses for today. No balances, no other user, no password.
  app.get(`${P}/my-expenses`, expense, async (req) =>
    service.getMyExpenses(db, myExpensesQuerySchema.parse(req.query)),
  );

  // One optional invoice photo per expense. Attach with action.expense.create; change/delete is owner-only.
  app.post(`${P}/expenses/:id/image`, expense, async (req, reply) =>
    reply.status(201).send(
      await expenseImageService.attachExpenseReceipt(
        db,
        numericParam(req, "id"),
        await readImagePart(req),
        imageDir,
        { isOwner: isOwner(req), deviceName: deviceName(req) },
      ),
    ),
  );
  app.get(`${P}/expenses/:id/image`, expense, async (req, reply) => {
    const query = expenseImageQuerySchema.parse(req.query);
    const file = expenseImageService.expenseReceiptFile(
      db,
      numericParam(req, "id"),
      query.variant,
      imageDir,
      isOwner(req),
    );
    if (!file)
      throw new AppError(404, "EXPENSE_IMAGE_NOT_FOUND", "لا توجد صورة لهذا المصروف");
    return reply.type("image/webp").send(createReadStream(file));
  });
  app.put(`${P}/expenses/:id/image`, ownerImage, async (req) =>
    expenseImageService.replaceExpenseReceipt(
      db,
      numericParam(req, "id"),
      await readImagePart(req),
      imageDir,
      { isOwner: true, deviceName: deviceName(req) },
    ),
  );
  app.delete(`${P}/expenses/:id/image`, ownerImage, async (req) =>
    expenseImageService.removeExpenseReceipt(
      db,
      numericParam(req, "id"),
      imageDir,
      { isOwner: true, deviceName: deviceName(req) },
    ),
  );

  app.post(`${P}/adjustments`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(idempotentWrite(db, req, () => service.addAdjustment(db, adjustmentCreateSchema.parse(req.body), { deviceName: deviceName(req) }))),
  );

  app.post(`${P}/transfers`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(idempotentWrite(db, req, () => service.addTransfer(db, transferCreateSchema.parse(req.body), { deviceName: deviceName(req) }))),
  );

  // Staff: where a payment may go (no balances). Owner sees balances; the main safe only for suppliers.
  app.get(`${P}/payment-methods`, async (req) => {
    const q = paymentMethodsQuerySchema.parse(req.query);
    const ownerSession = isOwner(req);
    return service.getPaymentMethods(db, q.unit, {
      includeMain: ownerSession && q.include_main,
      withBalances: ownerSession,
    });
  });

  // Staff: hand drawer cash over to the main safe (drawer -> main only)
  app.post(`${P}/deposits`, async (req, reply) =>
    reply
      .status(201)
      .send(
        idempotentWrite(db, req, () =>
          service.addDrawerDeposit(db, drawerDepositSchema.parse(req.body), { deviceName: deviceName(req) }),
        ),
      ),
  );

  // Owner may also hand over the service drawer; staff route above still allows shop/repair only.
  app.post(`${P}/owner/deposits`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(
        idempotentWrite(db, req, () => service.addDrawerDeposit(
          db,
          ownerDrawerDepositSchema.parse(req.body),
          { isOwner: true, deviceName: deviceName(req) },
        )),
      ),
  );

  // Owner: payment channels (wallet numbers / InstaPay accounts)
  app.post(`${P}/channels`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(service.createChannel(db, channelCreateSchema.parse(req.body), { deviceName: deviceName(req) })),
  );
  app.post(`${P}/channels/:code/activate`, owner, async (req) =>
    service.activateChannel(db, codeParam(req), { deviceName: deviceName(req) }),
  );
  app.patch(`${P}/channels/:code`, owner, async (req) =>
    service.updateChannel(db, codeParam(req), channelUpdateSchema.parse(req.body), { deviceName: deviceName(req) }),
  );

  // Owner: numbered deposit slips and the optional main-safe count.
  app.get(`${P}/deposits`, owner, async (req) => service.listDeposits(db, closingListSchema.parse(req.query)));
  app.post(`${P}/main/count`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(
        idempotentWrite(db, req, () => service.countMainSafe(db, mainSafeCountSchema.parse(req.body), {
          isOwner: true,
          deviceName: deviceName(req),
        })),
      ),
  );

  app.get(`${P}/closings`, owner, async (req) => service.listClosings(db, closingListSchema.parse(req.query)));
  app.get(`${P}/closings/alerts`, owner, async () => service.getClosingAlerts(db));
  app.post(`${P}/closings/:id/review`, owner, async (req) =>
    service.reviewClosing(db, numericParam(req, "id"), closingReviewSchema.parse(req.body ?? {}).note, {
      deviceName: deviceName(req),
    }),
  );
  app.post(`${P}/closings/:id/reopen`, owner, async (req) =>
    service.reopenClosing(db, numericParam(req, "id"), closingReopenSchema.parse(req.body ?? {}).reason, {
      isOwner: true,
      deviceName: deviceName(req),
    }),
  );
  app.get(`${P}/service-closings`, owner, async (req) =>
    service.listServiceClosings(db, closingListSchema.parse(req.query)),
  );
  app.post(`${P}/service-closings/:id/review`, owner, async (req) =>
    service.reviewServiceClosing(db, numericParam(req, "id"), closingReviewSchema.parse(req.body ?? {}).note, {
      deviceName: deviceName(req),
    }),
  );

  // Staff: blind daily closing (regular accounts, and the wallet-service float)
  app.get(`${P}/closing/today`, async (req) => service.getClosingStatus(db, { isOwner: isOwner(req) }));
  app.post(`${P}/closings`, async (req, reply) =>
    reply.status(201).send(
      service.createClosing(db, closingCreateSchema.parse(req.body), {
        isOwner: isOwner(req),
        deviceName: deviceName(req),
      }),
    ),
  );
  app.post(`${P}/service-closings`, async (req, reply) =>
    reply.status(201).send(
      service.createServiceClosing(db, serviceClosingSchema.parse(req.body), {
        isOwner: isOwner(req),
        deviceName: deviceName(req),
      }),
    ),
  );
}
