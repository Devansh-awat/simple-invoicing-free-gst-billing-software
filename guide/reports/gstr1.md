---
title: "GSTR-1 JSON file: prepare and upload it"
description: "Export your GSTR-1 JSON file, upload it on the GST portal, and handle upload errors or a summary that will not generate. Covers B2B, B2CL, B2CS, HSN."
---

# GSTR-1 filing

**Reports → GSTR-1 Filing** checks your sales for a period and produces the JSON file for the GST portal. It does not file for you and does not connect to the portal. You upload the file yourself.

::: info For regular GST dealers
GSTR-1 is filed by regular taxpayers. A business on the **composition scheme** does not file GSTR-1 or GSTR-3B: this page is replaced by [CMP-08 and GSTR-4](./cmp08-gstr4). See [Composition scheme](../settings/composition-scheme).
:::

## 1. Choose the period

The page opens on last month. A return covers **one whole calendar month**, or **one whole quarter** starting in January, April, July or October if you file quarterly.

Click **Validate & proceed**.

![Step 1 of GSTR-1 filing](/screens/gstr1-period.webp)

Changing a date sends you back to this step and clears the earlier results.

## 2. Fix any problems

The table lists each issue with its invoice, field and severity. Click an invoice number to open it.

![GSTR-1 validation results](/screens/gstr1-validate.webp)

**Errors** must be fixed, because the portal would reject them. **Warnings** let you continue, but read them.

| Error | How to fix it |
|---|---|
| **Not a return period** | Choose one whole month or quarter. |
| **Invoice number** too long or with invalid characters | GSTR-1 allows at most 16 characters: letters, digits, `-` and `/`, starting with a letter or digit. |
| **Duplicate invoice number** | Each number must be unique. |
| **Invalid GSTIN**, state code or check digit | Correct the GSTIN on the customer's ledger, then save the invoice again. |
| **Missing HSN**, wrong length, or not on GST's list | Correct it on the product, then save the invoice again. |
| **Not a GST slab** | The rate must be 0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40. |
| **Missing or zero taxable value** | Check the invoice's lines. |
| **CGST/SGST charged, but the place of supply is another state** (or the reverse) | Edit the invoice's place of supply so the tax heads match. |
| **The buyer's GSTIN is your own** | A sale to yourself is not a B2B supply. |

Credit notes get the same checks. The fix is different because they cannot be edited: cancel the note, correct the invoice, then raise the note again with the same date. It gets a new number.

Existing invoices keep the GSTIN saved when they were issued. GSTR-1 checks that saved value, including its state code and check digit, just as GSTR-3B does. An invalid saved GSTIN blocks JSON export until it is corrected; changing the ledger alone does not update old invoices. If a credit note prevents editing its source invoice, cancel the note before correcting the ledger and saving that invoice again.

Common **warnings**:

- **No GSTIN**: the invoice is filed as B2C.
- **Zero value**: the invoice is counted only in Table 13 (documents issued).
- **0% sales**: these are filed as taxable rows at rate 0, not in Table 8 (nil-rated or exempt) or Table 6 (zero-rated). Check with your accountant and correct them on the portal if needed.

After fixing, click **Re-run validation**. Once there are no errors, click **View summary**.

::: tip Skipping validation
**Skip validation** in step 1 jumps straight to the summary, which is useful for a dry run. The JSON and CSV exports still check again. JSON refuses to download while blocking errors exist, and CSV refuses if any item is missing an HSN.
:::

## 3. Review and export

The summary shows taxable value and tax for each category:

| Category | Includes |
|---|---|
| **B2B** | Sales to buyers with a GSTIN. |
| **B2CL** | Inter-state sales to unregistered buyers above ₹1,00,000 (₹2,50,000 for invoices dated before 1 August 2024). |
| **B2CS** | All other sales without a GSTIN. |
| **Credit notes** | Credit notes issued in the period. |

**Debit notes** always shows empty. The **HSN-wise summary** below is net of credit notes.

![The GSTR-1 summary with return categories and export buttons](/screens/gstr1-summary.webp)

There are three downloads:

- **Export JSON** is the file to upload to the portal. It needs a valid company GSTIN in [Company settings](../getting-started/company-setup), and is refused if the period is not a whole month or quarter.
- **Export CSV** is a copy for review and reconciliation, not for upload. It is refused if any item in the period has no HSN. Add the HSN on the product, then try again.
- **Export PDF** is a report for your records.

## 4. Upload the JSON file on the GST portal

These steps happen on the government portal, not in Simple Invoicing, and its screens may change:

1. Sign in at [gst.gov.in](https://www.gst.gov.in) and open **Services → Returns → Returns Dashboard**.
2. Choose the financial year and return period, then click **Search**.
3. In the GSTR-1 tile, click **Prepare Offline** and upload the JSON file.
4. When processing finishes, check whether the portal made an error file. If it did, download the error report, correct those entries in Simple Invoicing, then export and upload again. The app does not read portal error reports, so you need to match them up by hand.
5. Generate the summary (below), review the return, then file it on the portal.

### "Summary for filing is not generated or is not available"

The GST portal's help pages we checked (16 December 2026) do not explain this message. This is what they do say about the summary:

- After your records are saved, click **Generate Summary**, then refresh the GSTR-1 dashboard. The status should change from **Not filed** to **Ready to file**.
- If you add or change records, click **Generate Summary** again.
- The portal's [GSTR-1 FAQ](https://tutorial.gst.gov.in/contextualhelp/Einv/GSTR_1.htm) says you can generate a summary only once every 10 minutes, so wait before you retry.
- According to the [GSTR-1 user manual](https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm), the portal stops the summary if the B2B tab of the HSN summary (Table 12) is empty while you have B2B sales. Table 13 (documents issued) is also required when you report invoices.
- Clear or correct any records the portal marks as errored or still processing.

If it still fails, raise a ticket on the GST helpdesk with the exact message and a screenshot.

Check the figures with your accountant before filing. Filing is your responsibility, and the portal's values are the ones that count.

Next, check your tax for the month with the [GSTR-3B worksheet](./gstr3b), so both returns agree before you file.
