# Task 009 — Dashboard redesign (flexible layout + work lists)

Read `AGENTS.md` sections 3, 6, 8 first. Read-only screen: no migration, no server change, no money logic.

## What changes (`DashboardPage.tsx` only, plus one prop wired in `App.tsx`)
1. Layout is flexible: rows use CSS grid (`auto-fit` / `minmax`) instead of fixed column counts. Wide screens show 3-4 columns, narrow screens collapse to one. Charts keep their SVG `viewBox` and scale with the card.
2. Top row of numbers: today's sales, net sales of the period with the change percent (replaces the separate "trend" card, which repeated the comparison chart), receivables, payables (only when the session may see supplier balances).
3. NEW "أجهزة جاهزة للتسليم" card: `GET /repairs?status=ready&page=1&page_size=6`. Shown only with `page.repairs` + `action.repair.deliver`. Each row: device, customer, ticket number, remaining amount, and a "تسليم" button that opens the ticket page; delivery (payment, receipt) stays in the existing ticket flow. Footer link to the repairs page when there are more.
4. NEW "منتجات ناقصة" card: the existing `GET /reports/inventory` now requested with `page_size=6`; its `alerts.items` are already ordered emptiest first. Shown with `tab.reports.inventory`. Rows open the product in inventory when `page.inventory` is allowed, otherwise plain rows. "التفاصيل" opens the inventory page.
5. The inventory card becomes a compact summary strip at the bottom. Sales chart and repairs-now are in the analysis rows, debts card next to the daily bars.
6. `App.tsx` passes `onOpen({ type: "repair" | "product", id })` to the dashboard: it sets the same `openTarget` that global search uses and navigates, so no new navigation mechanism.

## Not in scope
Quick delivery from the dashboard, purchase invoice prefilled with a product, an inventory page opened on the low-stock filter. Each needs its own task.

## Tests
Ready list requested only with the deliver permission; its button calls `onOpen({type:"repair"})`; low-stock list uses `page_size=6`; row opens the product only with `page.inventory`.
