# Components Created / Modified — receiptScanWorkflow Two-Column UX

Branch: `feature/2026-07-28-receipt-scan-two-column-ux`
Manifest: `manifest/components-created.xml`

## Apex Classes

None. This is a UI-layer-only change. `ReceiptScanController`, `ReceiptAiService`,
`ReceiptAiServiceFactory`, `GeminiReceiptAiProvider` and `ReceiptExtractionResult` are untouched.

## Triggers

None.

## LWC

| Bundle | File | Change |
| --- | --- | --- |
| `receiptScanWorkflow` | `receiptScanWorkflow.js` | Rewritten state model. Single linear `step` replaced by two independent slices: an upload slice (left column) and `rightStage` (`idle \| processing \| review \| confirm \| success`). Auto-scan on file select, drag-and-drop intake, client-side file validation, replace-while-dirty guard, post-save re-arm of the upload panel. |
| `receiptScanWorkflow` | `receiptScanWorkflow.html` | Two-column shell (`slds-large-size_5-of-12` / `7-of-12`). Left column is a persistent SLDS File Selector drop zone never wrapped in an `lwc:if`. Right column is one `aria-live="polite"` shell with four mutually exclusive stages, each a `lightning-card`. Root-level `lightning-spinner` removed; spinners are now scoped to the right column. |
| `receiptScanWorkflow` | `receiptScanWorkflow.css` | Rewritten with SLDS 2 styling hooks only. Pre-existing hardcoded `#dddbda` removed. Drop-zone hover/dragover/disabled states, sticky left column at `min-width: 64em`, stage transition wrapped in `prefers-reduced-motion`. |
| `receiptScanWorkflow` | `__tests__/receiptScanWorkflow.test.js` | Rewritten: 2 tests -> 22 tests. |
| `expenseCreationPanel` | `expenseCreationPanel.html` | Padding reduced from `slds-p-horizontal_medium` to `slds-p-horizontal_x-small` for the scanner branch only, so the two columns are not squeezed. `close` event contract and all other behaviour unchanged. |

`receiptScanWorkflow.js-meta.xml` intentionally unchanged (`isExposed: false`, apiVersion 65.0).

## Aura / Visualforce / Queueable / Batch / Integrations

None.

## Declarative Metadata

None. No Custom Objects, Custom Fields, Validation Rules, Flows, Record Types, Layouts or
Permission Sets were created or modified. No object or field access changed, so no
`Object Access <ObjectName> RW/RO/DELETE` permission sets were required.

## Scope decisions honoured

* Multi-file selection remains OUT of scope. `multiple` is **not** set on the file input, and a
  Jest assertion locks that in.
* No Apex change was needed; none was made.
* The replace-while-dirty guard is an inline SLDS scoped notification with explicit
  `Replace` / `Keep current` actions. The native `confirm()` dialog is not used.

## Click count

6 interactions per receipt -> **3** (drop file -> Next -> Save Expense).
Removed: the "Upload & Scan" button, the separate capture screen, and the mandatory
"Scan Another" reset. Enter on a review field is an additional shortcut for Next.
