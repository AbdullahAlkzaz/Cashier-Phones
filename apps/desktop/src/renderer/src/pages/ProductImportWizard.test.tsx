// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ImportPreview } from "@cashier/shared";
import { ProductImportWizard } from "./ProductImportWizard";

const apiMock = vi.hoisted(() => vi.fn());
const apiDownloadMock = vi.hoisted(() => vi.fn());
const apiUploadFileMock = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  apiDownload: (...args: unknown[]) => apiDownloadMock(...args),
  apiUploadFile: (...args: unknown[]) => apiUploadFileMock(...args),
  ApiRequestError: class ApiRequestError extends Error {
    status: number;
    code: string;
    messageAr: string;
    constructor(status: number, code: string, messageAr: string) {
      super(messageAr);
      this.status = status;
      this.code = code;
      this.messageAr = messageAr;
    }
  },
}));

const basePreview: ImportPreview = {
  token: "t".repeat(48),
  file_name: "products.csv",
  file_hash: "a".repeat(64),
  mode: "create_update",
  create_categories: true,
  counts: { new: 2, updated: 1, skipped: 1, errors: 0, warnings: 1 },
  opening_value_piasters: 12345,
  issues: [
    {
      row: 3,
      field: "الباركود",
      message_ar: "الباركود فارغ",
      severity: "warning",
    },
  ],
  rows: [
    {
      row: 2,
      name: "شاحن",
      category: "إكسسوارات",
      barcode: "BC-1",
      sku: "SK-1",
      cost_piasters: 2500,
      sale_piasters: 6000,
      min_sale_piasters: null,
      opening_qty: 10,
      min_qty: 2,
      notes: "",
      action: "new",
      matched_product_id: null,
    },
    {
      row: 3,
      name: "كابل",
      category: "إكسسوارات",
      barcode: "",
      sku: "SK-2",
      cost_piasters: 1000,
      sale_piasters: 3000,
      min_sale_piasters: null,
      opening_qty: 5,
      min_qty: 0,
      notes: "",
      action: "new",
      matched_product_id: null,
    },
  ],
  duplicate_file: false,
};

function renderWizard(onImported = vi.fn()) {
  const onClose = vi.fn();
  render(
    <ProductImportWizard open onClose={onClose} onImported={onImported} />,
  );
  return { onClose, onImported };
}

async function reachPreview(
  user: ReturnType<typeof userEvent.setup>,
  preview: ImportPreview,
) {
  apiUploadFileMock.mockResolvedValue(preview);
  const file = new File(["name,category"], "products.csv", { type: "text/csv" });
  await user.upload(screen.getByTestId("import-file"), file);
  await user.click(screen.getByRole("button", { name: "التالي: الخيارات" }));
  await user.selectOptions(screen.getByLabelText("وضع الاستيراد"), "create_update");
  await user.click(screen.getByLabelText("إنشاء التصنيفات الناقصة"));
  await user.click(screen.getByRole("button", { name: "معاينة الملف" }));
  await waitFor(() =>
    expect(screen.getByText("قيمة رصيد الافتتاحي")).toBeTruthy(),
  );
}

beforeEach(() => {
  apiMock.mockReset();
  apiDownloadMock.mockReset();
  apiUploadFileMock.mockReset();
});
afterEach(() => cleanup());

describe("ProductImportWizard", () => {
  it("walks through all five steps and calls the upload, preview and execute APIs", async () => {
    const user = userEvent.setup();
    const { onImported } = renderWizard();

    await user.click(screen.getByRole("button", { name: "تنزيل قالب Excel" }));
    expect(apiDownloadMock).toHaveBeenCalledWith(
      "/inventory/import/template",
      "قالب المنتجات.xlsx",
    );

    await reachPreview(user, basePreview);
    expect(apiUploadFileMock).toHaveBeenCalledWith(
      "/inventory/import/preview",
      expect.any(File),
      { mode: "create_update", create_categories: "true" },
    );
    expect(screen.getAllByText("جديدة").length).toBeGreaterThan(0);
    expect(screen.getByText(/123\.45/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "تحذيرات فقط" }));
    expect(screen.getByText("الباركود فارغ")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "تنزيل ملف الأخطاء" }),
    );
    expect(apiDownloadMock).toHaveBeenCalledWith(
      `/inventory/import/errors?token=${basePreview.token}`,
      "أخطاء الاستيراد.xlsx",
    );

    await user.click(
      screen.getByRole("button", { name: "متابعة إلى التأكيد" }),
    );
    expect(
      screen.getByRole("alertdialog", { name: "تأكيد تنفيذ الاستيراد" }),
    ).toBeTruthy();

    apiMock.mockResolvedValue({
      batch_id: 1,
      counts: basePreview.counts,
      opening_value_piasters: basePreview.opening_value_piasters,
    });
    await user.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/inventory/import/execute", {
        method: "POST",
        body: { token: basePreview.token, file_hash: basePreview.file_hash },
      }),
    );
    await waitFor(() => expect(onImported).toHaveBeenCalled());
    expect(screen.getByText("تم الاستيراد بنجاح")).toBeTruthy();
    expect(screen.getByText(/الرقم: 1|رقم الدفعة: 1/)).toBeTruthy();
  });

  it("does not execute when the preview still has blocking errors", async () => {
    const user = userEvent.setup();
    renderWizard();
    const bad: ImportPreview = {
      ...basePreview,
      counts: { ...basePreview.counts, errors: 1 },
      issues: [
        {
          row: 3,
          field: "الاسم*",
          message_ar: "الاسم مطلوب",
          severity: "error",
        },
      ],
    };
    await reachPreview(user, bad);
    await user.click(
      screen.getByRole("button", { name: "متابعة إلى التأكيد" }),
    );
    await user.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.getByText(/المعاينة فيها أخطاء/)).toBeTruthy();
  });

  it("warns about a repeated file and asks for confirmation before executing", async () => {
    const user = userEvent.setup();
    renderWizard();
    const duplicate: ImportPreview = { ...basePreview, duplicate_file: true };
    await reachPreview(user, duplicate);
    expect(screen.getByText(/هذا الملف مستورد من قبل/)).toBeTruthy();

    await user.click(
      screen.getByRole("button", { name: "متابعة إلى التأكيد" }),
    );
    await user.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
    expect(apiMock).not.toHaveBeenCalled();
    expect(screen.getByText(/أنت تؤكد المتابعة رغم أن هذا الملف مستورد من قبل/)).toBeTruthy();

    apiMock.mockResolvedValue({
      batch_id: 1,
      counts: duplicate.counts,
      opening_value_piasters: duplicate.opening_value_piasters,
    });
    await user.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith("/inventory/import/execute", {
        method: "POST",
        body: { token: duplicate.token, file_hash: duplicate.file_hash },
      }),
    );
  });
});
