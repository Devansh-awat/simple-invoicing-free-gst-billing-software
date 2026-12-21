---
title: "Document templates: your own invoice design in HTML and CSS"
description: "Design your own invoice, bill of supply, quotation, credit note and delivery challan PDFs in HTML and CSS, preview the real PDF, and share designs as a file."
---

# Document templates

::: v-pre

**Settings → Document templates** lets you design your own PDF for each kind of document in HTML and CSS, to match your letterhead and wording. The PDF is drawn by the same engine as the built-in designs (WeasyPrint), on the same A4, A5 and thermal paper sizes. Admins and managers can make, edit and preview templates; other members of the company can only see the list.

If you never make a template, nothing changes: every document keeps the built-in design chosen under **Company → Invoice design**.

## Make a template

1. Click **New template**. It starts from a simple, working starter design. For a tax document it shows the taxable value and GST rate of each line, the CGST and SGST (or IGST) and the place of supply. For a Bill of Supply or a delivery challan it shows no tax.
2. Give it a **name** and pick the **paper**. A template is used only when a document is printed on that paper. Other sizes keep the built-in design.
3. Under **Used for**, tick the document types it is for:

   | Type | Used when |
   |---|---|
   | **Tax Invoice** | A regular dealer's sales bill |
   | **Bill of Supply** | A composition dealer's sales bill (see [Composition scheme](./composition-scheme)) |
   | **Quotation** / **Proforma Invoice** | A quotation or proforma |
   | **Credit / Debit Note** | A credit or debit note |
   | **Delivery Challan** | A delivery challan |

4. Tick **Default** next to each type this template should replace the built-in design for. Each type has at most one default: making this one the default takes it from any other template.
5. Edit the **HTML** and **CSS**. Click a variable in the **Variables** panel to insert it at the cursor. Each one has a description and an example. The full list is in the [variable reference](./template-variables).
6. Click **Save**. If the template uses a variable that does not exist, or one it may not use, saving is refused and the message names the variable and its line.

A template for a **Tax Invoice** or a **Credit / Debit Note** must print the GST amounts: `{{ totals.total_tax }}`, or the CGST, SGST and IGST lines. Saving refuses one that does not. So one template cannot be for a Tax Invoice and a Bill of Supply or delivery challan, which never show tax: make a separate one for each.

**Duplicate**, **Export** and **Delete** are on each template in the list. Deleting a default template sends those documents back to the built-in design.

## Preview

- **Quick preview** under the editor redraws as you type, with sample data and your own company's name, address and logo. Pick which document type to preview. Your browser draws it, so it is close but not exact.
- **Preview PDF** runs the real PDF engine on the same sample and opens the result, exactly as it will print. Use it before you make a template the default.
- **Check** validates the template without saving and says how many variables it uses.

## Custom fields

Add your own wording as **custom fields**, such as an FSSAI licence number, a tagline or a jurisdiction line. Then use `{{ custom.fssai }}` in the HTML. Names start with a letter and use only a–z, 0–9 and `_`.

## Composition dealers

A company on the composition scheme cannot charge GST, so its templates:

- **No Tax Invoice:** cannot be for Tax Invoice. Pick **Bill of Supply** instead.
- **No GST variables:** cannot use any of them, such as `item.cgst` or `totals.total_tax`, in any template. Saving refuses them and names the variable.
- **The title and the declaration:** a Bill of Supply template must print both, by `{{ document.title }}` (or the words "Bill of Supply") and `{{ document.composition_declaration }}` (or the line "Composition taxable person, not eligible to collect tax on supplies"). Rule 49 requires them, so saving refuses a template without them and names what is missing. The starter design already includes both.

If a tax-invoice template somehow ends up as the default for a no-tax document, it is skipped and the built-in Bill of Supply is used, so GST never appears on a composition dealer's bill.

## What prints (PDF engine limits)

The PDF is drawn on the server by WeasyPrint, not by a browser, so it can look slightly different from the quick preview:

- **No JavaScript.**
- **No CSS variables or `color-mix()`:** write colours out in full, e.g. `#0f766e`.
- **Layout:** tables are the safest choice for line items. Flexbox works for simple rows; CSS grid and `position: sticky` are unreliable.
- **Pages:** use `@page` for margins and page numbers, e.g. `@page { @bottom-right { content: counter(page) } }`. The page size comes from the paper you pick.
- **No files or links:** images and fonts cannot be loaded from the internet or from files on the server. Use `{{ company.logo }}` for your logo, and fonts installed on the server (Helvetica/Arial, DejaVu, Noto).
- **Page breaks:** `tr { page-break-inside: avoid }` keeps a line from splitting across pages, and a table's `thead` repeats on every page.

## Safety

- **Template language:** templates use a restricted Jinja: values, `if` and `for` only. There is no way to run code, include other files or switch off escaping. Also refused when you save:
  - `set` and `with` (no variables of your own), calling functions or methods (`.upper()`, `range()`), and the `*`, `**` and `%` operators.
  - Loops nested more than 3 deep.
  - Filters other than the common text and list ones: `abs`, `batch`, `capitalize`, `count`, `default`, `escape`, `first`, `float`, `int`, `join`, `last`, `length`, `list`, `lower`, `max`, `min`, `reject`, `rejectattr`, `replace`, `reverse`, `round`, `select`, `selectattr`, `sort`, `string`, `striptags`, `sum`, `title`, `trim`, `truncate`, `unique`, `upper`, `wordcount`.
  - `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<link>`, `<base>` and `<meta http-equiv>` tags, in the HTML or the CSS.
- **Limits:** a preview that takes over 20 seconds or uses too much memory is stopped with a message, and the output can be at most 2 million characters. If that happens when a real document is printed, it prints in the built-in design instead. So does a very long bill, of more than about 700 lines, or 200 lines in three copies.
- **Escaping:** every value is HTML-escaped. A customer named `<b>Hi</b>` prints exactly that.
- **No outside files:** the PDF engine refuses links to other websites and to files on the server.

## Share a design

**Export** downloads a template as a single `.template.json` file holding its HTML, CSS, paper, types and custom fields. **Import** on the Templates page reads such a file back, or a plain `.html` file whose `<style>` blocks become the CSS.

An imported template is never made a default by itself. A composition company that imports a Tax Invoice design gets it as a Bill of Supply design. If it uses GST variables, the import is refused and the variable is named.

:::
