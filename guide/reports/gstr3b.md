---
title: "GSTR-3B worksheet: check your figures before 20th"
description: "Prepare GSTR-3B from your own bills: see your tax estimate, spot what won't match the GST portal, and keep a CSV or PDF copy. Free."
---

# GSTR-3B worksheet

**Reports → GSTR-3B Worksheet** estimates the figures for your GSTR-3B from your own books, so you can compare them with the portal before you file.

**GSTR-3B is the monthly summary return of your sales, input tax credit and tax payable.** Monthly filers file it by the 20th of the next month (for December sales, 20 January); small taxpayers on the quarterly scheme (QRMP) have their own dates, which the [GST portal](https://www.gst.gov.in) shows for your return period. Use this worksheet in the week before, to see what your books say, then file on the portal.

::: info For regular GST dealers
GSTR-3B is filed by regular taxpayers. A business on the **composition scheme** does not file GSTR-1 or GSTR-3B: this page is replaced by [CMP-08 and GSTR-4](./cmp08-gstr4). See [Composition scheme](../settings/composition-scheme).
:::

::: danger A worksheet, not a return
It cannot be filed or uploaded, and there is no JSON export. Values auto-populated on the GST portal take precedence.
:::

![The GSTR-3B worksheet with warnings](/screens/gstr3b.webp)

## Use it

1. Choose **Last month**, **This month**, **Last quarter** or **This quarter**. Custom dates must be exactly one calendar month or one GST quarter.
2. Read **Why this may not match the portal** first. Each warning can list the documents behind it, and the CSV export lists all of them.
3. Check **Estimated cash payable** and **Credit carried forward** at the top, then the sections below.
4. Use **Export CSV** or **Export PDF** to keep a copy.

Amounts are always in rupees, whatever display currency your company uses.

## A quick routine before you file

1. Finish the month: enter every sale, purchase and credit note, and record any cancelled bill.
2. Open the worksheet for the month and clear each item under **Why this may not match the portal**.
3. Export the CSV and compare it with the figures the portal has auto-populated. If they differ, check the bills behind the gap.
4. Run the [GSTR-1 export](./gstr1) too, so your sales figures agree in both returns.
5. File on the [GST portal](https://www.gst.gov.in). The worksheet is for checking, not for filing.

For the rules, see the [CBIC GST pages](https://www.cbic-gst.gov.in) and the portal's return help.

## What it fills in

Each row is marked **From books** or **Not tracked**.

| Section | From your books |
|---|---|
| **3.1** Outward supplies | 3.1(a) taxable supplies, less credit notes issued. Sales at 0% appear on an unclassified line. |
| **3.2** Inter-state supplies | Nothing. All rows are Not tracked. |
| **4** Eligible input tax credit | 4(A)(5) all other ITC, and 4(C) net ITC. |
| **5** Exempt and non-GST inward supplies | Nothing. |
| **6.1** Payment of tax | An estimate, using the same set-off rules as the [Tax Ledger](./tax-ledger). |

## Known limits

- **Every purchase is treated as eligible credit.** Blocked credit under section 17(5) and reversals under rules 37, 38, 42 and 43 are not recorded, so your credit can look too high.
- **It uses your entries, not GSTR-2B.** The portal's Table 4 follows GSTR-2B, while this follows your purchase entries by booking date. The app does not reconcile against GSTR-2B.
- **Some things are not recorded:** reverse charge, imports, ISD, exports, SEZ and cess.
- **Negative output is not input tax credit.** Excess sales returns stay visible under their tax head and do not pay another head in Table 6.1. The portal carries that negative liability forward separately.
- **Credit from earlier periods is left out** of the 6.1 estimate, as is any negative liability carried forward.
- **Older sales may have no place of supply**, which can affect how they are classified.
