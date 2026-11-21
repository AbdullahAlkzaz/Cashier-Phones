# shop-printing

Decisions for receipt/sticker printing. Read before touching `apps/server/src/services/print/`.

1. **Printing lives in the server**, never in the UI (no `window.print()`). UI only calls `POST /api/v1/print/...`.
2. **Receipts are rendered as a 1-bit image, not printer text.** Thermal printers handle Arabic shaping/direction
   inconsistently; an image looks identical on every printer. Only barcodes (repair ticket number) are printed natively by the printer.
3. Pipeline: data -> SVG (`receiptRenderer.ts`) -> resvg (real Arabic shaping, bundled Cairo TTF) -> threshold to 1-bit
   -> ESC/POS `GS v 0` raster bands of 256 rows -> feed -> partial cut -> TCP :9100.
4. Width = `settings.receipt_paper_dots` (576 default, multiple of 8, 256..832). Never hardcode shop details: all from `settings`.
5. **RTL gotcha:** resvg ignores `direction="rtl"`. Every string goes through `rtl()` (RLE..PDF) in `textLayout.ts`.
   Without it, Latin-first strings (e.g. "Samsung A15 أسود") come out in the wrong order.
6. Money is integer piasters; `formatPiasters` is display-only. Tax rows come from the invoice snapshot (`tax_rate_bp > 0`), never from live settings.
7. Errors are `AppError` with Arabic messages: PRINTER_NOT_CONFIGURED, PRINTER_UNREACHABLE, PRINTER_TIMEOUT, PRINTER_USB_NOT_CONFIGURED, PRINTER_USB_BAD_NAME, PRINTER_USB_FAILED, SALE_VOIDED.
8. Logo is optional; any logo failure prints the receipt without it.
9. Tests save PNGs to `apps/server/tests/.out/` (git-ignored). Look at them after changing layout.
10. Repair sticker (XP-233B, TSPL, 240x320 dots) is a separate renderer + `tspl.ts`; ticket barcode printed by the printer itself.
