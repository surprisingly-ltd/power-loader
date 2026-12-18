# Document templates: Excel workbooks, and a template made from an example

**Status: In progress.** Written 2026-12-17 with the owner, and built on one branch (`document-templates`). Not yet
tried by hand in Firefox, Word or Excel.

Builds on document steps (#62, a Word template) and their words in markdown (#68).

## What was asked for

> "I'd like to add support for xlsx templates and also the ability to analyze an existing template file (xlsx and
> docx) to identify the fields that are available for mail merge. That would include taking an example of a letter
> to identify common fields/values that we can exchange for mail merge placeholders (e.g. name, street address etc).
> We'd need to have ux to offer the possible fields/values and allow the user to match them with the available values
> taken from the pages that data has been clipped from."

Decided with the owner:
- **Finding values:** the open case's own values by their text, the library's patterns and the on-device model, and
  an optional *✦ Suggest with AI* through the usual preview.
- **A value no field holds:** offer a new field, with a label and type to start from.
- **Excel:** `{field}` in cells; a cell that is only `{field}` is written as Excel's own number or date.
- **The result:** the step's template, which can be downloaded to tidy up in Word or Excel.

## What is built

- `lib/ooxml.js`: the zip, XML and base64 helpers Word and Excel share; which kind a file is; a `.dotx`/`.xltx` made
  a document's; macros (`.docm`, `.xlsm`) refused.
- `lib/xlsx.js`: an Excel template's names and its merge (shared, rich-text and inline strings; headers and footers;
  typed amounts, numbers and dates, with a date style added when the cell has none; `fullCalcOnLoad` and no
  `calcChain.xml`, so formulas are worked out again; formulas never touched).
- `lib/templates.js`: `KINDS`, `templateInfo()` and `mergeTemplate()`, by kind. A template record has `kind: 'xlsx'`,
  or none for Word (as every template kept before).
- `lib/template-scan.js`: an example's text; the case's values as a letter writes them (`caseValues()`), found
  (`findValues()`, `findText()`); the example written again with `{field}`s (`writeTemplate()`); what personal is
  left (`personalLeft()`).
- `sidebar/template-scan.js`: *Make a template from an example…* in a document step's editor.
- The ✦ purpose `templateFields` (`prompts/template-fields.md`).

## Still to do

- Try it by hand: a letter written in Word with a demo case's details, and a workbook with a `=SUM` over an amount
  and a date cell, opened in Word, Excel and LibreOffice.
- The assistant still speaks of "a Word template" for both kinds.
- Values in a Word text box, shape or chart, and a list's values (a table row per person), aren't found or filled.
