# Task 010 — Shortages (النواقص) + Excel export (Part A)

## Plan
- Reuse existing low-stock definition (active products, `qty <= min_qty` from `SUM(stock_movements)`) by extracting a shared SQL CTE/helper used by reports/inventory shortage queries; no schema change.
- Add server read path `GET /api/v1/inventory/shortages` (paginated, filtered) and `POST /api/v1/inventory/shortages/export` (Zod body, server recomputes rows, exceljs workbook grouped per supplier) with `action.shortages.export` permission.
- Keep cost visibility safe: list/export return `last_unit_cost` only for users with `view.cost` (response redaction also strips cost fields); export rejects `include_last_cost` when user lacks cost visibility.
- Add "النواقص" tab to InventoryPage (simplest placement; tabs already exist) with checkbox selection persisted in a `Map`, filters/search, select-all page/results (<=200 cap), and Excel export action; link dashboard LowStockCard "عرض كل النواقص" to this tab.
- Add tests: repository/service shortage definition + last-supplier derivation, export workbook/sheets/cost gating, route permission/registry, and UI selection/error/permission behavior.

## Part A2 — fixes
- Permissions: add `view.shortages` (catalog) and gate shortages list on it (instead of `page.inventory`); keep `action.shortages.export`; both grantable, not in OWNER_ONLY (still 5) and not in any staff template. Add Arabic labels and inventory-group entries in permissions UI.
- UI gating: hide "النواقص" tab and dashboard "عرض كل النواقص" link without `view.shortages`; view-only users see read-only table (no checkboxes/qty inputs/export bar).
- API: keep shape compatible, add `out_count`/`low_count` and optional `status` filter; default sort = out first, then shortage size desc, then name.
- UX redesign: one-row filters (debounced search, no refresh button), summary chips (all/out/low counts), table-fixed layout with requested columns, row-click selection + header tri-state + "select all results" banner, qty stepper only for selected rows, sticky bottom export bar, loading/empty/error states.
- Tests: update shortages server/UI tests for new permission model, counts/sort, read-only mode, tab hidden, and selection persistence across pages/filters.
