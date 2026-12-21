---
title: "CMP-08 and GSTR-4: composition returns worked out from your bills"
description: "Work out your quarterly CMP-08 statement and the GSTR-4 annual summary from your Bills of Supply, export PDF, CSV or JSON, and track which quarters are paid and filed."
---

# CMP-08 and GSTR-4

**Reports → CMP-08 & GSTR-4** works out your composition returns from your own bills. You only see it when the company is on the [composition scheme](../settings/composition-scheme). A regular dealer sees [GSTR-1](./gstr1) and [GSTR-3B](./gstr3b) instead.

::: danger A working statement, not a filing
Nothing here is uploaded to the GST portal. Pay and file on [gst.gov.in](https://www.gst.gov.in), using these figures to fill the form. If the portal shows a different figure, the portal wins.
:::

## The returns

| Return | What it is | Due |
|---|---|---|
| **CMP-08** | Quarterly statement-cum-challan: declare the quarter's turnover and pay the composition tax | **18th** of the month after the quarter: 18 July, 18 October, 18 January, 18 April |
| **GSTR-4** | Annual return for the financial year | **30 June** after the year ends (Notification 12/2024-CT, from FY 2024-25) |

A composition dealer does **not** file GSTR-1 or GSTR-3B. Those pages tell you so and link here.

## CMP-08: one quarter

Pick the **financial year** and **quarter** (Apr–Jun, Jul–Sep, Oct–Dec or Jan–Mar). The page opens on the quarter whose CMP-08 is due next. The four quarter cards show each quarter's tax, due date and status. Click one to open it.

A quarter that ended before your **Composition scheme from** date (in Settings → Company) shows **Before you joined**: you were a regular dealer then and filed GSTR-1 and GSTR-3B. In the quarter you joined, only bills from that date count.

**Rounding:** tax and interest are rounded to the nearest rupee for each tax separately (50 paise and above round up), as section 170 of the CGST Act and the portal do. 1% of ₹1,100 is ₹11.00, which is ₹5.50 central tax plus ₹5.50 state tax, so ₹6 + ₹6 = ₹12 to pay. The row note shows the figure before rounding.

The table follows **Table 3 of Form GST CMP-08**:

| Row | Description | Where the figure comes from |
|---|---|---|
| 1 | Outward supplies (including exempt supplies) | Your Bills of Supply dated in the quarter, after bill discounts, less credit notes against them. Exempt or nil-rated items are included in the value. Tax is your composition rate on the tax base, split equally into central tax and state tax. Integrated tax is always zero. |
| 2 | Inward supplies attracting reverse charge, including import of services | **Not tracked: check manually.** The app does not record reverse charge. |
| 3 | Tax payable (1 + 2) | Row 1 only, with a note to add row 2 yourself. |
| 4 | Interest payable | An estimate at 18% a year from the due date to today, if the quarter is unpaid and overdue. |
| 5 | Tax and interest paid | From your own payment record below. |

### Exempt and nil-rated sales

Items with a 0% GST rate in your catalogue count as exempt or nil-rated. They are always in row 1's value. Whether composition tax is also charged on them depends on your category:

- **Trader or services:** tax on *taxable* supplies only, so exempt sales are left out of the tax base.
- **Manufacturer or restaurant:** tax on *turnover in the state*, so they are included.

The page applies the default for your category and explains it in row 1's note. If your case is different, tick or untick **Charge composition tax on the exempt / nil-rated sales too**.

### Things to check by hand

The page never shows a silent zero for something it cannot work out. It lists what needs your attention:

- **Tax invoices dated after you joined:** bills that charged GST although they are dated on or after your **Composition scheme from** date, for example because you entered an earlier date later on. They are listed and left out of the figures. Check the date first; if it is right, ask your accountant how to correct the bills.
- **Bills of Supply to another state,** or in a foreign currency: a composition dealer may not make these, so check them.
- **Credit notes** against tax invoices, or with no source bill.
- **Reverse charge** inward supplies: not recorded (row 2).

### Purchases

The page also totals your purchase bills for the quarter. The GST you paid suppliers is shown only as a cost: a composition dealer gets **no input tax credit**.

### Pay, file, then record it here

Pay on the portal (cash only) and file CMP-08. Then fill in **Payment and filing**: status (Pending, Tax paid or Filed), tax paid, interest paid, dates and the ARN. The quarter cards and GSTR-4 use this record, so you can see at a glance what is still pending.

When you mark a quarter **Tax paid** or **Filed**, the app records the composition rate with it. If the rate changes later, that quarter keeps the rate it was paid at. Set it back to **Pending** to use today's rate again.

Other rules from the GST portal FAQ:

- **Nil quarters:** file a nil CMP-08 even in a quarter with no turnover.
- **No late fee:** CMP-08 has no late fee, but interest runs on tax paid late (section 50).
- **No revision:** a filed CMP-08 cannot be revised. Correct a mistake in the next quarter's statement.
- **Credit notes:** if they make a quarter's figure negative, the page says so. Carry it forward on the portal.
- **E-way bills:** with two consecutive CMP-08s unfiled, the portal blocks e-way bills (Rule 138E).

## GSTR-4: the year

Switch to **GSTR-4 (annual)** for a working summary of the financial year built from the four quarters: outward value, exempt value, central and state tax, and the tax you recorded as paid. It also gives the purchase totals from registered and unregistered suppliers that GSTR-4 Table 4 asks for.

The portal fills GSTR-4 Table 5 from your filed CMP-08s. Use this summary to check it and to fill Table 6. Reverse-charge rows stay **not tracked**. Record the GSTR-4 filing (date, ARN) at the bottom, like a quarter.

## Exports

Every view exports as:

- **PDF:** a filled CMP-08-style statement, or the GSTR-4 summary, on your chosen paper.
- **CSV:** every row and figure, for a spreadsheet or your accountant.
- **JSON:** the same data for other tools. It is **not** a portal upload file: CMP-08 is filed online.
