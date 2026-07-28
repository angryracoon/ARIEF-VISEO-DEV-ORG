# Release Notes — Receipt Scanner Two-Column UX Refinement

**Branch:** `feature/2026-07-28-receipt-scan-two-column-ux`
**Date:** 2026-07-28
**Review Verdict:** APPROVED WITH WARNINGS
**Validation:** PASS — 2/2 components (deploy ID `0Afg500000CaiJmCAJ`), 11/11 Apex tests (`ReceiptScanControllerTest`)

---

## Summary

UI/UX refactor of the `receiptScanWorkflow` LWC (child of `expenseCreationPanel`). Rebuilt as a persistent two-column layout — left column is an always-mounted file upload panel, right column is a stage-driven panel (`idle → processing → review → confirm → success`). No Apex, object, field, or permission set changes.

**Reason:** Reduce clicks per receipt and remove the disruptive "leave the upload screen to see results" step.

---

## Components Modified

| Type | Component | Change |
|------|-----------|--------|
| LWC | `receiptScanWorkflow.js` | State model rewritten: single linear `step` replaced with two independent slices — an upload slice (left column, never unmounted) and `rightStage` (`idle \| processing \| review \| confirm \| success`). Auto-scan on file select, drag-and-drop intake, client-side file validation (type/size), replace-while-dirty guard, post-save re-arm of the upload panel. |
| LWC | `receiptScanWorkflow.html` | Two-column shell (`slds-large-size_5-of-12` / `7-of-12`). Left column: persistent SLDS File Selector drop zone, never wrapped in `lwc:if`. Right column: one `aria-live="polite"` shell with four mutually exclusive stages, each a `lightning-card`. Root-level spinner removed; spinners now scoped to the right column only. |
| LWC | `receiptScanWorkflow.css` | Rewritten with SLDS 2 styling hooks only. Pre-existing hardcoded `#dddbda` removed. Drop-zone hover/dragover/disabled states, sticky left column at `min-width: 64em`, stage transitions wrapped in `prefers-reduced-motion`. |
| LWC | `receiptScanWorkflow/__tests__/receiptScanWorkflow.test.js` | Rewritten: 2 tests → 22 tests against the new two-slice state model. |
| LWC | `expenseCreationPanel.html` | Padding reduced from `slds-p-horizontal_medium` to `slds-p-horizontal_x-small`, scanner branch only, so the two columns have room. `close` event contract unchanged. |

`receiptScanWorkflow.js-meta.xml` unchanged (`isExposed: false`, apiVersion 65.0).

---

## Feature Behaviour

- **Click count per receipt: 6 → 3** (drop file → Next → Save Expense). Removed the "Upload & Scan" button, the separate capture screen, and the mandatory "Scan Another" reset. Enter on a review field is an additional shortcut for Next.
- **Left panel persistence.** The upload column stays mounted and usable through every stage, including mid-processing and immediately after a successful save (re-armed for the next receipt with zero extra clicks). Verified by Jest assertion at every stage, not by inspection.
- **Replace-while-dirty guard.** Dropping a new file while `review` or `confirm` is in progress no longer silently discards unsaved edits. An inline SLDS scoped notification (`Replace` / `Keep current`) is shown; the native `confirm()` dialog is not used.
- **Multi-file batch upload — evaluated and descoped.** `GeminiReceiptAiProvider` uses a synchronous callout with a 120s timeout, which cannot safely support multiple receipts in one Apex transaction on the current architecture. Single-file-at-a-time remains; the persistent left panel makes serial re-uploads effectively zero extra navigation. `multiple` is intentionally not set on the file input (locked in by a Jest assertion). Follow-up path if revisited: move extraction to `@future(callout=true)`/Queueable with per-receipt staging and Platform Event/`empApi` push back to the LWC — not built in this iteration.

---

## Breaking Changes

None. No Apex, object, field, permission set, or flow changes. `ReceiptScanController`, `ReceiptAiService`, `ReceiptAiServiceFactory`, `GeminiReceiptAiProvider`, and `ReceiptExtractionResult` are untouched.

---

## Dependencies

None introduced. No new Named/External Credentials, no new permission sets.

---

## Testing

- **Jest:** 24/24 passing across 2 suites (`receiptScanWorkflow` 22, `expenseCreationPanel` 2, unchanged). ESLint: 0 errors, 0 warnings on both bundles. Estimated statement coverage of `receiptScanWorkflow`: ~90%.
- **Jest coverage highlights:** all five right-column stages; both file intake paths (browse and drop); both client-side validation rejections (>5 MB, non-image); both Apex failure paths (extraction failure, callout throw); the replace-while-dirty guard (drop during review, drop during confirm, Replace, Keep current); left-panel-never-unmounts asserted at every stage; zero-click second-receipt flow from the success stage.
- **Apex:** No Apex changed. `ReceiptScanControllerTest` run during validation as the closest-owning test class: 11/11 passing.
- **Deployment validation:** PASS. Test level `RunSpecifiedTests` (`ReceiptScanControllerTest`) — the delta contains no `.cls`/`.trigger` files, so the project's `NoTestRun` rule was not accepted by `sf project deploy validate`; this was the minimal equivalent. Deploy ID `0Afg500000CaiJmCAJ`.
- **Code review verdict:** APPROVED WITH WARNINGS — one non-blocking, IDE-only LWC1057 diagnostic on the `capture="environment"` attribute (required for mobile camera capture; does not affect ESLint or deployment).

---

## Known Issue (unrelated, flagged during validation — not fixed here)

An earlier `RunLocalTests` attempt failed on `OpenAiReceiptAiProviderTest.factoryDefaultProviderIsOpenAi`. This is unrelated to this change: the OpenAI provider classes were deleted from source in a prior branch (Gemini provider swap) but were never destructively removed from the target org, so a stale org copy still runs and asserts the pre-Gemini default. `ReceiptAiServiceFactory.createDefaultProvider()` correctly returns `GeminiReceiptAiProvider`. Recommended action (owner: DevOps, separate cleanup): destructive delete of `OpenAiReceiptAiProvider` / `OpenAiReceiptAiProviderTest` from the org.

---

## Deployment Notes

**Manifest:** `manifest/components-created.xml` (2 `LightningComponentBundle` entries: `receiptScanWorkflow`, `expenseCreationPanel`).

**Metadata included:** UI layer only — no Apex, objects, fields, validation rules, flows, or permission sets.

**Required manual steps:** None. No credentials, permission set assignments, or configuration changes required.

**Post-deployment verification:**
1. Open the Personal Finance home page → Expense Creation Panel → Scan Receipt.
2. Confirm both columns render on load, with the right column showing the "No receipt yet" empty state.
3. Drop/select a receipt image; confirm it auto-scans directly into the review stage (no intermediate capture screen or button click).
4. Confirm the left upload panel remains visible and enabled throughout processing, review, and confirm.
5. Save an expense; confirm the left panel resets and is immediately ready for the next receipt.
6. Confirm dropping a new file while mid-review shows the Replace/Keep current warning instead of silently discarding entered data.
