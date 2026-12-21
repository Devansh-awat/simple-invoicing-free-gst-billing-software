---
title: "Template variable reference"
description: "Every variable a Simple Invoicing document template can use: company, customer, document, line items, totals and custom fields, with an example of each."
---

# Template variable reference

Every variable the [template editor](./templates) accepts. The editor's **Variables** panel shows the same list, with the same examples. Anything else is refused when you save, and the error names the variable and its line.

::: v-pre

- Print a value with `{{ company.name }}`. Values are escaped, so a `<` in a customer name prints as a `<`, not as HTML.
- Loop over the lines with `{% for item in items %} … {% endfor %}`, and over a list such as `{% for line in company.address_lines %}{{ line }}<br>{% endfor %}`.
- Test a value with `{% if customer.gstin %}GSTIN {{ customer.gstin }}{% endif %}`.
- Jinja's standard filters work, for example `upper`, `lower`, `title`, `trim`, `default`, `replace`, `length`, `join`, `first`, `last`, `round`, `int` and `truncate`. `safe`, `attr`, `xmlattr`, `map`, `tojson` and `pprint` are switched off, so a template can't print unescaped HTML or reach into the app.

:::

::: warning GST variables
Variables marked **Tax Invoice templates only** can be used only in a template whose every document type is a tax document (Tax Invoice, Quotation, Proforma or Credit / Debit Note) **and** only by a regular dealer. A Bill of Supply, a delivery challan, or any template of a composition-scheme company cannot use them, and saving says which variable is the problem. This is how a composition dealer's documents never print GST.
:::

::: v-pre

## Company

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `company.name` | Company or trade name | Asha Stores |  |
| `company.address` | Full address as one block of text | 12 MG Road, Pune 411001 |  |
| `company.address_lines` | Address split into lines (loop over it) | ['12 MG Road', 'Pune 411001'] | a list: loop over it |
| `company.phone` | Phone number | 98200 12345 |  |
| `company.email` | Email address | hello@ashastores.in |  |
| `company.website` | Website | ashastores.in |  |
| `company.gstin` | GSTIN | 27ABCDE1234F1Z5 |  |
| `company.pan` | PAN (from the GSTIN) | ABCDE1234F |  |
| `company.state` | State name | Maharashtra |  |
| `company.state_code` | Two-digit GST state code | 27 |  |
| `company.bank_name` | Bank name | HDFC Bank |  |
| `company.bank_branch` | Bank branch | Kothrud |  |
| `company.account_name` | Account holder name | Asha Stores |  |
| `company.account_number` | Account number | 50200012345678 |  |
| `company.ifsc` | IFSC code | HDFC0001234 |  |
| `company.upi_id` | UPI ID of the first account shown on bills | ashastores@hdfcbank |  |
| `company.logo` | Logo as a data URL, for `<img src="{{ company.logo }}">`. Empty if none | data:image/png;base64,... |  |
| `company.additional_info` | Extra company info from settings | FSSAI 11521999000123 |  |
| `company.registration_type` | regular or composition | regular |  |

## Customer / ledger

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `customer.name` | Customer (ledger) name | Sample Traders |  |
| `customer.billing_address` | Billing address | 5 Station Road, Nashik |  |
| `customer.billing_address_lines` | Billing address split into lines | ['5 Station Road', 'Nashik'] | a list: loop over it |
| `customer.shipping_address` | Shipping address (empty if same as billing) | Godown 3, MIDC, Nashik |  |
| `customer.shipping_label` | Shipping address label | Godown |  |
| `customer.gstin` | Customer GSTIN (empty if unregistered) | 27PQRSX5678K1Z2 |  |
| `customer.phone` | Phone | 98220 54321 |  |
| `customer.email` | Email (from the ledger) | accounts@sampletraders.in |  |
| `customer.state` | State name, from the GSTIN | Maharashtra |  |
| `customer.state_code` | State code, from the GSTIN | 27 |  |
| `customer.place_of_supply` | Place of supply with state name | Maharashtra (27) |  |

## Document

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `document.type` | Document type key: tax_invoice, bill_of_supply, quotation, proforma, credit_note, delivery_challan | tax_invoice |  |
| `document.title` | Printed title: Tax Invoice, Bill of Supply, Quotation... | Tax Invoice |  |
| `document.number` | Document number | INV-0042 |  |
| `document.date` | Document date | 17 Dec 2026 |  |
| `document.due_date` | Due date (invoices), valid until (quotations) | 01 Jan 2027 |  |
| `document.place_of_supply` | Place of supply with state name | Maharashtra (27) |  |
| `document.reverse_charge` | Tax payable on reverse charge: Yes or No | No | **Tax Invoice templates only** |
| `document.is_interstate` | True when the document carries IGST rather than CGST and SGST | False | **Tax Invoice templates only** |
| `document.prices_include_tax` | True when the rates typed on the document include GST | False | **Tax Invoice templates only** |
| `document.is_bill_of_supply` | True on a composition dealer's bill of supply | False |  |
| `document.composition_declaration` | The mandatory composition declaration (empty unless a bill of supply) | Composition taxable person, not eligible to collect tax on supplies |  |
| `document.terms` | Terms and conditions text | Goods once sold will not be taken back. |  |
| `document.terms_lines` | Terms split into lines | ['Goods once sold...', 'Subject to Pune jurisdiction'] | a list: loop over it |
| `document.notes` | Reference notes on the document | PO 4471 |  |
| `document.signature_label` | Signature block text | For Asha Stores |  |
| `document.copy_label` | Copy label | Original for recipient |  |
| `document.status` | active or cancelled | active |  |
| `document.currency` | Currency code | INR |  |
| `document.reason` | Reason (credit notes) | Damaged in transit |  |
| `document.against` | Invoice numbers a credit note is against | INV-0040 |  |

## Line items (repeat for each line)

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `items` | The lines. Use `{% for item in items %}` ... `{% endfor %}` | [...] | loop: `{% for item in items %}` |
| `item.sl_no` | Serial number of the line | 1 | inside the items loop |
| `item.name` | Product name | Basmati Rice 5kg | inside the items loop |
| `item.description` | Line description | New crop | inside the items loop |
| `item.sku` | Product SKU | RICE-5 | inside the items loop |
| `item.hsn_sac` | HSN or SAC code | 1006 | inside the items loop |
| `item.quantity` | Quantity | 10 | inside the items loop |
| `item.unit` | Unit | Bag | inside the items loop |
| `item.rate` | Unit price, formatted | ₹450.00 | inside the items loop |
| `item.discount` | Line discount, formatted (empty if none) | ₹50.00 | inside the items loop |
| `item.taxable_value` | Taxable value (the value of supply on a bill of supply) | ₹4,450.00 | inside the items loop |
| `item.gst_rate` | GST rate % | 5 | **Tax Invoice templates only**; inside the items loop |
| `item.cgst` | CGST amount | ₹111.25 | **Tax Invoice templates only**; inside the items loop |
| `item.sgst` | SGST amount | ₹111.25 | **Tax Invoice templates only**; inside the items loop |
| `item.igst` | IGST amount | ₹0.00 | **Tax Invoice templates only**; inside the items loop |
| `item.total` | Line total | ₹4,672.50 | inside the items loop |

## Totals

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `totals.subtotal` | Sum of line values before the bill discount | ₹33,052.00 |  |
| `totals.discount` | Bill discount taken before GST (empty if none) | ₹500.00 |  |
| `totals.discount_after_tax` | Bill discount taken after GST, on older bills (empty if none) | ₹100.00 | **Tax Invoice templates only** |
| `totals.taxable_value` | Total taxable value (value of supply on a bill of supply) | ₹32,552.00 |  |
| `totals.cgst` | Total CGST | ₹1,140.00 | **Tax Invoice templates only** |
| `totals.sgst` | Total SGST | ₹1,140.00 | **Tax Invoice templates only** |
| `totals.igst` | Total IGST | ₹0.00 | **Tax Invoice templates only** |
| `totals.total_tax` | Total GST | ₹2,280.00 | **Tax Invoice templates only** |
| `totals.tcs` | TCS collected (empty if none) | ₹0.00 |  |
| `totals.round_off` | Round-off (empty if none) | ₹0.40 |  |
| `totals.grand_total` | Grand total | ₹34,832.00 |  |
| `totals.amount_in_words` | Grand total in words | Thirty Four Thousand Eight Hundred Thirty Two Rupees Only |  |
| `totals.amount_paid` | Amount received against the bill | ₹10,000.00 |  |
| `totals.balance_due` | Balance still due | ₹24,832.00 |  |

## Custom fields

| Variable | What it is | Example | Notes |
|---|---|---|---|
| `custom.<name>` | Custom fields you define on the template (key = value), e.g. {{ custom.fssai }} | 11521999000123 |  |

:::

Money values are formatted with the currency symbol (₹1,450.00). Dates are formatted as on the built-in designs (17 Dec 2026). Empty means the bill has no such value: `{% if totals.discount %}` hides a line when there is no discount.
