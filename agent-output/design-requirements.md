# Design Requirements — receiptScanWorkflow UI/UX Refinement

Date: 2026-07-28
Branch: `feature/2026-07-28-receipt-scan-two-column-ux`
Org (preflight retrieve): `ARIEF VISEO DEV ORG` — retrieve SUCCEEDED, local source matches org (only trailing-newline drift, reverted).

---

## WHAT USER REQUESTED

Refine the UI/UX of the existing LWC `receiptScanWorkflow` to be more appealing and require fewer clicks.

1. Two-column layout. Left column = file upload zone, persistent — always visible and usable, never disappears, never requires back/refresh navigation. Right column = dynamic content area.
2. On successful upload, the right column immediately shows the preview of the scanned/extracted receipt data (replaces today's separate "click Next to reach step 2" screen).
3. "Next" from the preview transitions the right column **in place** to the step-3 confirm content — no navigation away from the 2-column shell.
4. Save on step 3 creates the record; the left upload column stays usable so the user can immediately upload the next receipt. The right column resets/updates for the new upload.
5. Stretch goal (evaluated): multi-file selection and batch processing into multiple records in one flow/transaction.

---

## CURRENT STATE (as retrieved)

| File | Notes |
| --- | --- |
| `force-app/main/default/lwc/receiptScanWorkflow/receiptScanWorkflow.html` | 4 mutually-exclusive `lwc:if` blocks: capture / review / confirm / success. Single-column. |
| `force-app/main/default/lwc/receiptScanWorkflow/receiptScanWorkflow.js` | Linear state machine `step = capture → review → confirm → success`. `resetState()` returns to capture. |
| `force-app/main/default/lwc/receiptScanWorkflow/receiptScanWorkflow.css` | 6 lines; hardcoded `#dddbda` border (SLDS 2 violation). |
| `force-app/main/default/lwc/receiptScanWorkflow/receiptScanWorkflow.js-meta.xml` | `isExposed: false`, apiVersion 65.0. Child component only. |
| `force-app/main/default/lwc/receiptScanWorkflow/__tests__/receiptScanWorkflow.test.js` | 43 lines. Will need updating. |
| `force-app/main/default/lwc/expenseCreationPanel/expenseCreationPanel.html` | Parent. Renders `<c-receipt-scan-workflow onclose={handleScannerClose}>` inside `lightning-card` with `slds-p-horizontal_medium`. |
| `force-app/main/default/classes/ReceiptScanController.cls` | `uploadReceipt`, `processReceipt`, `getActiveFinancialAccounts` (cacheable), `matchCategory` (cacheable), `createExpenseFromReceipt`. Single-receipt oriented. |
| `force-app/main/default/classes/GeminiReceiptAiProvider.cls` | Synchronous `new Http().send()`, `request.setTimeout(120000)`. |

Current click count from landing to saved record: **Scan Receipt → choose file → Upload & Scan → Next → Create Expense → Scan Another** = 6 interactions per receipt after the first.

---

## MULTI-FILE BATCH UPLOAD — DECISION: **OUT OF SCOPE**

**Verdict: OUT of scope for this iteration.**

Reasons (architecture-driven, not preference):

* **Callout limits make "one transaction" impossible.** `GeminiReceiptAiProvider` performs a synchronous HTTP callout with `setTimeout(120000)`. Salesforce enforces a **120-second cumulative callout timeout per transaction** and a 120-second total synchronous Apex transaction limit. A single receipt can legitimately consume the entire budget. Two or more receipts in one transaction can never be guaranteed to complete. The user's literal ask — "multiple records in a single flow/transaction" — is not achievable on the current synchronous provider.
* **Heap limits.** `processReceipt` does `EncodingUtil.base64Encode(cv.VersionData)`, and `uploadReceipt` does `base64Decode`. Base64 inflates payload ~33%. The 6 MB synchronous heap ceiling is comfortable for one phone photo and hostile to N of them in one transaction.
* **The only viable batch shape is a client-side sequential queue** (N separate Apex transactions driven from JS), which is a materially different feature: per-file status chips, per-file editable review forms, partial-failure recovery, a "3 of 5 failed — retry these" flow, and per-file Category matching. That is a second iteration's worth of surface area and test burden, and it would destabilise the layout work that is the actual ask.
* **Item 4 already delivers most of the value.** The persistent left panel means the second receipt costs the user *zero* navigation clicks — drop, review, save, drop again. The marginal benefit of true batch over fast serial scanning is small relative to the risk.

**Recommended future path (do NOT build now):** if batch is revisited, move extraction to `@future(callout=true)` or Queueable with a per-receipt staging record and Platform Event / `empApi` push back to the LWC. Record this as a follow-up, not as scope creep here.

**Consequence: `multiple="true"` must NOT be set on the file input in this iteration.** Single-file selection only.

---

## DECLARATIVE IMPLEMENTATION

* None. No Custom Objects, Custom Fields, Validation Rules, Flows, Record Types, or Layouts are created or modified.
* **Permission set enforcement: NOT APPLICABLE.** No object or field metadata is created or changed. `Expense__c`, `Category__c`, and `FinancialAccount__c` access is unchanged; existing permission sets are untouched.
* **Field naming validation: NOT APPLICABLE.** No new fields.

---

## PROGRAMMATIC IMPLEMENTATION

### A. `receiptScanWorkflow.js` — state model rework

* Replace the single linear `step` property with **two independent state slices**. This is the core change; the left panel must stop being a step of the wizard.
  * **Left/upload slice (never unmounted):** `selectedFileName`, `selectedFileSize`, `contentType`, `previewUrl`, `base64Data`, `contentVersionId`, `isProcessing`, `isDragOver`.
  * **Right/stage slice:** `rightStage` with values `idle | processing | review | confirm | success`.
* Getters: `isIdle`, `isProcessing`, `isReview`, `isConfirm`, `isSuccess`. Retain existing `hasConfidence`, `confidencePercent`, `confidenceClass`, `selectedAccountLabel`.
* Retain the existing `@track form` shape and all six `handle*Change` handlers unchanged.

### B. Click reduction (this is the measurable outcome — implement all four)

1. **Auto-scan on file selection.** `handleFileChange` reads the file, then immediately invokes the upload+scan sequence. Delete the separate "Upload & Scan" button. Saves 1 click per receipt.
2. **No capture screen.** Right column goes straight from `processing` to `review`; there is no "click Next to see extracted data" step. Saves 1 click.
3. **Post-save the left panel is pre-armed.** After a successful save the upload zone is already reset and accepting a file. "Scan Another" becomes optional convenience, not a required step. Saves 1 click per subsequent receipt.
4. **Enter-key submit on the review form** advances to confirm (equivalent to clicking Next).

Target: **3 interactions per receipt** (drop file → Next → Save Expense), down from 6.

### C. `receiptScanWorkflow.html` — structure

```
<div class="slds-grid slds-wrap slds-gutters">
  <div class="slds-col slds-size_1-of-1 slds-large-size_5-of-12">   <!-- LEFT: persistent -->
  <div class="slds-col slds-size_1-of-1 slds-large-size_7-of-12">   <!-- RIGHT: dynamic -->
</div>
```

**Left column — always rendered, never inside an `lwc:if` that can remove it:**

* SLDS **File Selector** blueprint as the drop zone: `slds-file-selector slds-file-selector_files` with `<label class="slds-file-selector__body">` wrapping a visually-hidden `<input type="file" class="slds-file-selector__input slds-assistive-text">`.
  * Use a raw `<input type="file">` inside the SLDS blueprint rather than `lightning-input type="file"` — the base component does not expose the drag-and-drop affordance or the styling surface required here. Keep `accept="image/*"` and add `capture="environment"` so mobile opens the camera directly.
  * **Do not set `multiple`.** See multi-file decision above.
* Drag-and-drop: `ondragover` / `ondragleave` / `ondrop` handlers on the wrapper; toggle an `is-dragover` class via `isDragOver`. `event.preventDefault()` on dragover is required or the browser navigates to the file.
* Thumbnail card below the drop zone showing `previewUrl`, `selectedFileName`, formatted file size, and a "Replace" affordance. Rendered only when a file is loaded — but the **drop zone itself stays rendered above it**.
* Disabled-not-hidden during processing: when `isProcessing`, set the input `disabled` and apply a dimmed class. The zone must never disappear.
* Left column footer keeps the `Cancel` / `Done` button that fires the existing `close` event to `expenseCreationPanel`.

**Right column — one `<div>` shell with `aria-live="polite"`, containing four mutually exclusive `lwc:if` blocks:**

* `idle` — SLDS illustration empty state (`slds-illustration slds-illustration_small`), heading "No receipt yet", body "Drop a receipt image on the left, or click to browse. Details are extracted automatically."
* `processing` — spinner scoped to the right column only (`slds-is-relative` wrapper + `lightning-spinner`), plus a short status line ("Reading your receipt…"). **The current global spinner at the root of the template must be removed** — a root-level spinner would blanket the left column and break the persistence requirement.
* `review` — `lightning-card` titled "Review details" with the confidence badge in the card actions slot. Contains the existing merchant / date / amount inputs, `lightning-record-picker` for Category, `lightning-combobox` for Financial Account, and notes textarea. Footer: `Next` (brand). **Remove the "Back" button** — there is nothing to go back to; the left panel is always present.
* `confirm` — `lightning-card` titled "Confirm & save", the existing `slds-dl_horizontal` summary plus Category name. Footer: `Back` (returns to `review`, in place) and `Save Expense` (brand).
* `success` — success card with checkmark icon, the created record's merchant + amount, and buttons `View Expense` / `Scan Another` / `Done`. Copy must reinforce the new model: "Expense created. Drop another receipt on the left to keep going."

### D. Transition handlers

| Handler | Behaviour |
| --- | --- |
| `handleFileChange` / `handleDrop` | Validate type (image/\*) and size (reject > 5 MB with a toast — base64 inflation vs. Apex heap). Set left-slice state. Then **call `startScan()` automatically**. |
| `startScan()` | `rightStage = 'processing'`; `isProcessing = true`; `uploadReceipt` → `processReceipt` → `applyExtraction`; `rightStage = 'review'` in both success and extraction-failure cases (fields remain manually editable — existing behaviour retained); `isProcessing = false` in `finally`. |
| `handleReviewNext` | Keep the existing amount > 0 guard. `rightStage = 'confirm'`. No navigation. |
| `handleBackToReview` | `rightStage = 'review'`. |
| `handleCreateExpense` | Unchanged Apex call. On success: capture `createdExpenseId`, `rightStage = 'success'`, then **`resetUploadSlice()`** so the left panel is immediately armed for the next receipt. On failure: stay on `confirm`, preserve the form (existing behaviour). |
| `handleStartOver` | `rightStage = 'idle'` + `resetUploadSlice()` + `resetForm()`. |
| `handleViewExpense` | Unchanged NavigationMixin call + `dispatchClose()`. |
| `handleCancel` | `dispatchClose()`. |

### E. Replace-while-dirty guard (data-loss protection)

Dropping a new file while `rightStage` is `review` or `confirm` would silently destroy edited values. Required behaviour:

* If `rightStage` is `review` or `confirm` when a new file arrives, do **not** auto-scan. Render an inline SLDS scoped notification (`slds-notify slds-notify_alert slds-theme_alert-texture slds-theme_warning`) at the top of the right column: "Replacing the receipt will discard the details you have entered." with `Replace` and `Keep current` buttons.
* `Replace` proceeds with `startScan()`. `Keep current` clears the pending file and restores the previous preview.
* Do **not** use the browser `confirm()` dialog.

### F. `receiptScanWorkflow.css`

* **Remove the hardcoded `#dddbda`.** Use SLDS 2 styling hooks throughout — no raw hex where a hook exists.
  * Borders: `var(--slds-g-color-border-base-1)`; radius: `var(--slds-g-radius-border-2)`; spacing: `var(--slds-g-spacing-2 / -3 / -4)`; surfaces: `var(--slds-g-color-surface-container-1)`; brand accent on drag-over: `var(--slds-g-color-accent-container-1)`.
* Drop zone: dashed border, generous min-height (~180px), `cursor: pointer`, hover and `.is-dragover` states.
* Left column sticky at large breakpoint only:
  ```css
  @media (min-width: 64em) {
    .upload-panel { position: sticky; top: var(--slds-g-spacing-4); }
  }
  ```
* Right-column stage transition: short fade/translate on stage change, wrapped in `@media (prefers-reduced-motion: reduce) { animation: none; transition: none; }`.
* Thumbnail: replace `.receipt-preview` hardcoded border with hook-based equivalent; keep `max-height` constrained and add `object-fit: contain`.
* Column min-height so the shell does not jump between stages.

### G. `receiptScanWorkflow.js-meta.xml`

* Keep `isExposed: false` and apiVersion 65.0. No target changes — this stays a child of `expenseCreationPanel`.

### H. `expenseCreationPanel.html` — minor

* The two-column child needs horizontal room. Remove or reduce `slds-p-horizontal_medium` on the wrapper when the scanner is shown, so the two columns are not squeezed in a standard home-page region. Do not otherwise change the parent's behaviour or the `close` event contract.

### I. Apex

* **No Apex changes required.** Because multi-file batch is out of scope, `ReceiptScanController`, `ReceiptAiService`, `ReceiptAiServiceFactory`, `GeminiReceiptAiProvider`, and `ReceiptExtractionResult` are all untouched. Do not add batch methods speculatively.
* No new Constants class is needed — no Apex is being written.

### J. Tests

* Update `force-app/main/default/lwc/receiptScanWorkflow/__tests__/receiptScanWorkflow.test.js` (currently 43 lines). Required Jest coverage:
  1. Both columns render on initial mount; right column shows the idle empty state.
  2. Selecting a file **auto-triggers** `uploadReceipt` then `processReceipt` without any extra button click.
  3. After extraction resolves, right column shows the review form **and the left upload input is still present and enabled**.
  4. `Next` moves the right column to confirm **and the left upload input is still present**.
  5. `Save Expense` calls `createExpenseFromReceipt`, shows the success stage, **and the left upload input is present, enabled, and cleared** (ready for the next receipt).
  6. Dropping a second file from the success stage re-enters processing without any reset click.
  7. Replace-while-dirty: dropping a file during `review` shows the warning and does not call `uploadReceipt` until `Replace` is clicked.
  8. Oversize / non-image file is rejected before any Apex call.
* Update the `expenseCreationPanel` Jest test only if the parent markup change breaks its existing `c-receipt-scan-workflow` selector.
* No Apex test changes (no Apex changed). Existing `ReceiptScanControllerTest` must still pass in validation.

---

## SLDS / DESIGN-SYSTEM GUIDANCE

* Grid: `slds-grid slds-wrap slds-gutters`, columns `slds-size_1-of-1` + `slds-large-size_5-of-12` / `slds-large-size_7-of-12`. Stacks to a single column below 64em, upload zone first — the correct mobile order.
* Upload zone: SLDS File Selector blueprint (`slds-file-selector`, `slds-file-selector_files`, `slds-file-selector__dropzone`, `slds-file-selector__body`, `slds-file-selector__button`) with a `utility:upload` icon.
* Cards: `lightning-card` for review / confirm / success stages so headers, actions slot, and footer slot are consistent.
* Empty state: `slds-illustration slds-illustration_small` with a `utility:image` or `utility:upload` icon and `slds-text-longform` body.
* Confidence badge: keep the existing `slds-badge` + `slds-theme_success|warning|error` logic.
* Alerts: `slds-notify slds-notify_alert` scoped inside the right column, never a global page-level banner.
* **SLDS 2 compliance is mandatory** — styling hooks only, no hardcoded colour values. Run the SLDS linter before commit; the existing `#dddbda` is a known pre-existing violation that must be fixed as part of this work.
* Accessibility: `aria-live="polite"` on the right-column shell; visible label associated with the hidden file input; `alt` text on the thumbnail; all interactive elements keyboard reachable; drag-and-drop must have an equivalent click-to-browse path.

---

## ROUTING DECISION

**DECLARATIVE_ONLY:** NO

**COMPLEXITY:** COMPLEX

Rationale: LWC restructure with a state-model rework, drag-and-drop handling, async orchestration, responsive layout, SLDS 2 migration, and a full Jest suite rewrite.

---

## EXECUTION ORDER

1. `receiptScanWorkflow.js` — state model split (left slice / `rightStage`) and handler rework. Everything else depends on the getters this defines.
2. `receiptScanWorkflow.html` — two-column shell, persistent left panel, four right-column stages.
3. `receiptScanWorkflow.css` — SLDS 2 hooks, drop-zone states, sticky column, reduced-motion-safe transitions.
4. `expenseCreationPanel.html` — padding/width accommodation.
5. `__tests__/receiptScanWorkflow.test.js` — rewrite against the new structure.
6. Generate `manifest/components-created.xml`.
7. `sf project deploy validate` → record in `/agent-output/validation-results.md`.
8. Commit to `feature/2026-07-28-receipt-scan-two-column-ux`.

---

## COMPONENTS IN SCOPE (for `manifest/components-created.xml`)

* `LightningComponentBundle`: `receiptScanWorkflow`
* `LightningComponentBundle`: `expenseCreationPanel`

No ApexClass entries. No object, field, permission set, or flow entries.

---

## TASK FOR IMPLEMENTATION AGENT

"""
Implement the full approved scope for this requirement.

Own both declarative metadata and programmatic changes when required. For this requirement the scope is programmatic only — two LWC bundles, no Apex and no declarative metadata.

Multi-file batch upload is explicitly OUT of scope. Do not add `multiple` to the file input, do not add batch Apex methods, and do not add queue/progress UI for multiple files. Single-file selection only.

Do not modify `ReceiptScanController`, `ReceiptAiService`, `ReceiptAiServiceFactory`, `GeminiReceiptAiProvider`, or `ReceiptExtractionResult`.

The left upload column must never be removed from the DOM by any state transition, including during processing and after a successful save. Verify this with a Jest assertion at every stage, not by inspection.

Follow project coding standards, flow standards, permission-set standards, and trigger handler pattern where code is used.

For Apex JSON payloads, require typed wrapper DTO classes with JSON.serialize/JSON.deserialize by default. Avoid JSONGenerator and JSON.deserializeUntyped unless schema is truly dynamic. (Not triggered in this scope — no Apex changes.)

For Apex constants, enforce a dedicated Constants class and prohibit hardcoded static literals in feature classes. If no Constants class exists for the scope, create one and reference it from implementation classes. (Not triggered in this scope — no Apex changes.)

Enforce SLDS 2 compliance: styling hooks only, no hardcoded colour literals. Fix the pre-existing hardcoded `#dddbda` in `receiptScanWorkflow.css`.

Implement automated tests (Jest) and deployment validation.

Generate `manifest/components-created.xml` containing only `receiptScanWorkflow` and `expenseCreationPanel`.

Run deployment validation and record output in `/agent-output/validation-results.md`.

Commit to the feature branch `feature/2026-07-28-receipt-scan-two-column-ux`.

Do not deploy.
"""
