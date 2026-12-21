---
title: "GST composition scheme: Bills of Supply, CMP-08 and GSTR-4"
description: "Set up Simple Invoicing for a composition dealer: Bills of Supply with no GST, the mandatory declaration, no input tax credit, CMP-08 every quarter and GSTR-4 once a year."
---

# Composition scheme

If your business has opted into the **GST composition scheme** (section 10 of the CGST Act), tell the app once and it issues the right documents and works out the right returns for you.

Under the scheme you pay a small flat rate on your turnover from your own pocket, instead of charging GST to customers. So you **cannot charge GST**, **cannot claim input tax credit**, and you file **CMP-08** every quarter and **GSTR-4** once a year instead of GSTR-1 and GSTR-3B.

::: tip Regular dealer?
Nothing on this page changes anything for you. New and existing companies stay **Regular** until someone switches them.
:::

## Switch a company to the composition scheme

1. Open **Settings → Company** and scroll to **GST registration**. Only an admin or manager can change it.
2. Choose **Composition scheme (section 10)**. Your GSTIN must already be saved above: a composition dealer is still GST-registered.
3. Pick what your business does. This sets the rate:

| Category | Rate (CGST + SGST) | Charged on |
|---|---|---|
| Trader of goods | 1% (0.5% + 0.5%) | Taxable supplies of goods in the state |
| Manufacturer | 1% (0.5% + 0.5%) | Turnover in the state |
| Restaurant (no alcohol) | 5% (2.5% + 2.5%) | Turnover in the state |
| Services / mixed supplies (section 10(2A)) | 6% (3% + 3%) | Taxable supplies in the state |

4. Leave **Composition rate** blank to use the current rate. Type a different rate only if the GST Council changes it. The rate must be above 0. The app stores a blank as "the default", so an app update with a new rate applies to you automatically.
5. Enter **Composition scheme from**: the date you joined the scheme, as shown on your registration (or the CMP-02 approval). Quarters that ended before it show **Before you joined** on the returns page, with nothing to file. In the quarter you joined, only sales from that date count. The date cannot be in the future.
6. Click **Save GST registration** and confirm.

The sidebar now shows a **Composition scheme** badge with your category and rate, so you always know which documents your shop issues. Click it to come back here.

### Who can opt in

These are the conditions from section 10 and the CBIC composition flyer. The app does not check your eligibility, so make sure they apply before you switch:

- **Turnover limit:** aggregate turnover in the previous year up to **₹1.5 crore** for goods (manufacturers, traders, restaurants), or **₹75 lakh** in the special category states notified in Notification 14/2019-CT: Arunachal Pradesh, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura and Uttarakhand. Service providers under section 10(2A) can go up to **₹50 lakh**.
- **Within your state:** no inter-state supply of goods.
- **No e-commerce sales of goods** through an operator that collects TCS.
- **No non-taxable goods,** such as alcohol for human consumption or petrol.
- **Not a notified manufacturer** of ice cream, pan masala or tobacco products.
- **One choice for all registrations:** every registration on the same PAN must be in the scheme.

## What changes when you switch

| | Regular | Composition |
|---|---|---|
| Sales document | Tax Invoice | **Bill of Supply** |
| GST on sales | From each product's rate | **None**: the total is the value of supply |
| Declaration on the bill | None | "Composition taxable person, not eligible to collect tax on supplies" |
| Quotations, proforma, delivery challans | Show GST | No GST, and the same declaration |
| Credit notes on your bills | Reverse the GST | No GST, like the bill |
| Input tax credit on purchases | Set off in the [Tax Ledger](../reports/tax-ledger) | **Not available**: the GST you pay suppliers is a cost |
| Returns | [GSTR-1](../reports/gstr1) and [GSTR-3B](../reports/gstr3b) | [CMP-08 and GSTR-4](../reports/cmp08-gstr4) |
| E-way bill JSON | Document type "Tax Invoice" | Document type "Bill of Supply" |

**Bills you already made keep what they were.** An old tax invoice stays a tax invoice, with its GST, even if you edit it after switching. A Bill of Supply stays a Bill of Supply if you switch back.

## Bills of Supply

When you make a sales bill, the invoice composer shows a **Bill of Supply** banner. Product GST rates are ignored: no GST column, no CGST/SGST/IGST lines and no "prices include GST" option. Each line's amount is its value, and the bill's total is the sum of the lines after any discount.

Every PDF design says **BILL OF SUPPLY** at the top and prints the declaration: Standard, Modern, Classic, A5 and both thermal sizes. The Invoice Feed labels these bills **Bill of Supply**.

You can still give a discount on a line or on the whole bill. It reduces the value of supply, which is also what your composition tax is worked out on.

::: warning A composition dealer cannot collect tax
Do not add a "GST" line by hand or raise prices to "cover GST". Section 10(4) forbids collecting tax from customers. The composition tax comes out of your own margin.
:::

## Purchases

Record purchase bills exactly as your supplier billed them, with their GST. The composer reminds you that this GST is **not input tax credit**. The [Tax Ledger](../reports/tax-ledger) shows your purchases, but no set-off and no "payable" figure. What you owe is worked out on the [CMP-08 page](../reports/cmp08-gstr4).

## When a tax invoice is still needed

A composition dealer does not issue tax invoices for its own sales. If you receive supplies on which **you** pay tax under reverse charge, the law asks you to issue a self-invoice and pay that tax through CMP-08 row 2. The app does not record reverse charge yet. The CMP-08 page shows that row as **Not tracked: check manually**, so add it on the portal yourself.

## Sources

Checked on 17 December 2026:

- Section 10 and section 31(3)(c) of the CGST Act, and Rules 3 to 7 and 49 of the CGST Rules: [cbic-gst.gov.in](https://cbic-gst.gov.in/composition-rules.html).
- CBIC flyer, *Composition Levy Scheme*: [gstcouncil.gov.in (PDF)](https://www.gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/composition-levy-scheme.pdf).
- GST portal FAQs on composition and CMP-08: [tutorial.gst.gov.in](https://tutorial.gst.gov.in/userguide/returns/FAQs_CMP02.htm).

Rates and limits change. If the portal or a new notification says something different, the portal wins. You can edit the rate in settings.
