import { createElement } from "lwc";
import ReceiptScanWorkflow from "c/receiptScanWorkflow";
import uploadReceipt from "@salesforce/apex/ReceiptScanController.uploadReceipt";
import processReceipt from "@salesforce/apex/ReceiptScanController.processReceipt";
import matchCategory from "@salesforce/apex/ReceiptScanController.matchCategory";
import createExpenseFromReceipt from "@salesforce/apex/ReceiptScanController.createExpenseFromReceipt";

jest.mock(
  "@salesforce/apex/ReceiptScanController.uploadReceipt",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ReceiptScanController.processReceipt",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ReceiptScanController.matchCategory",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ReceiptScanController.createExpenseFromReceipt",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ReceiptScanController.getActiveFinancialAccounts",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const EXTRACTION = {
  success: true,
  merchantName: "Cold Storage",
  expenseDate: "2026-07-20",
  totalAmount: 42.5,
  confidenceScore: 0.91,
  suggestedCategoryName: "Groceries"
};

/** Flushes microtasks plus the macrotask FileReader completes on. */
function flushPromises() {
  // eslint-disable-next-line @lwc/lwc/no-async-operation
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Builds an in-memory image file, optionally faking an oversized byte count. */
function makeFile({ name = "receipt.png", type = "image/png", size } = {}) {
  const file = new File(["receipt-bytes"], name, { type });
  if (size !== undefined) {
    Object.defineProperty(file, "size", { value: size, configurable: true });
  }
  return file;
}

function fileInput(element) {
  return element.shadowRoot.querySelector('input[type="file"]');
}

function buttonByLabel(element, label) {
  return Array.from(
    element.shadowRoot.querySelectorAll("lightning-button")
  ).find((b) => b.label === label);
}

function stageText(element) {
  return element.shadowRoot.querySelector(".stage-shell").textContent;
}

/** The lightning-card title rendered by the current right-column stage. */
function stageTitle(element) {
  const card = element.shadowRoot.querySelector(".stage-shell lightning-card");
  return card ? card.title : null;
}

/** Simulates a browse selection on the raw SLDS file input. */
async function selectFile(element, file = makeFile()) {
  const input = fileInput(element);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new CustomEvent("change"));
  await flushPromises();
  await flushPromises();
  await flushPromises();
}

/** Simulates a drag-and-drop onto the persistent drop zone. */
async function dropFile(element, file = makeFile()) {
  const zone = element.shadowRoot.querySelector(".drop-zone");
  const event = new CustomEvent("drop");
  event.dataTransfer = { files: [file] };
  zone.dispatchEvent(event);
  await flushPromises();
  await flushPromises();
  await flushPromises();
}

function createComponent() {
  const element = createElement("c-receipt-scan-workflow", {
    is: ReceiptScanWorkflow
  });
  document.body.appendChild(element);
  return element;
}

/** Drives the component from idle to the review stage. */
async function goToReview(element) {
  await selectFile(element);
}

/** Drives the component from idle to the confirm stage. */
async function goToConfirm(element) {
  await goToReview(element);
  buttonByLabel(element, "Next").click();
  await flushPromises();
}

describe("c-receipt-scan-workflow", () => {
  beforeEach(() => {
    uploadReceipt.mockResolvedValue("068000000000001AAA");
    processReceipt.mockResolvedValue({ ...EXTRACTION });
    matchCategory.mockResolvedValue({
      Id: "a00000000000001AAA",
      Name: "Groceries"
    });
    createExpenseFromReceipt.mockResolvedValue("a01000000000001AAA");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders both columns with the upload panel and the idle empty state", () => {
    const element = createComponent();

    const columns = element.shadowRoot.querySelectorAll(
      ".slds-grid > .slds-col"
    );
    expect(columns).toHaveLength(2);
    expect(element.shadowRoot.querySelector(".upload-panel")).not.toBeNull();
    expect(fileInput(element)).not.toBeNull();
    expect(stageText(element)).toContain("No receipt yet");
  });

  it("exposes a polite live region on the right column shell", () => {
    const element = createComponent();
    expect(
      element.shadowRoot.querySelector(".stage-shell").getAttribute("aria-live")
    ).toBe("polite");
  });

  it("does not allow multi-file selection", () => {
    const element = createComponent();
    expect(fileInput(element).hasAttribute("multiple")).toBe(false);
  });

  it("does not render a root-level spinner that would blanket the left column", () => {
    const element = createComponent();
    expect(element.shadowRoot.querySelector("lightning-spinner")).toBeNull();
  });

  it("auto-scans on file selection without any extra button click", async () => {
    const element = createComponent();
    expect(buttonByLabel(element, "Upload & Scan")).toBeUndefined();

    await selectFile(element);

    expect(uploadReceipt).toHaveBeenCalledTimes(1);
    expect(processReceipt).toHaveBeenCalledTimes(1);
    expect(processReceipt).toHaveBeenCalledWith({
      contentVersionId: "068000000000001AAA"
    });
  });

  it("shows the review form and keeps the upload input mounted and enabled", async () => {
    const element = createComponent();
    await goToReview(element);

    expect(stageTitle(element)).toBe("Review details");
    expect(
      element.shadowRoot.querySelector("lightning-record-picker")
    ).not.toBeNull();

    const input = fileInput(element);
    expect(input).not.toBeNull();
    expect(input.disabled).toBe(false);
    expect(element.shadowRoot.querySelector(".receipt-preview")).not.toBeNull();
  });

  it("has no Back button on review because the left panel is always present", async () => {
    const element = createComponent();
    await goToReview(element);
    expect(buttonByLabel(element, "Back")).toBeUndefined();
  });

  it("moves to confirm on Next while the upload input stays mounted", async () => {
    const element = createComponent();
    await goToConfirm(element);

    expect(stageTitle(element)).toBe("Confirm & save");
    expect(stageText(element)).toContain("Cold Storage");
    expect(fileInput(element)).not.toBeNull();
    expect(fileInput(element).disabled).toBe(false);
  });

  it("blocks Next when the amount is missing or zero", async () => {
    processReceipt.mockResolvedValue({ ...EXTRACTION, totalAmount: 0 });
    const element = createComponent();
    await goToReview(element);

    buttonByLabel(element, "Next").click();
    await flushPromises();

    expect(stageTitle(element)).toBe("Review details");
  });

  it("saves the expense and re-arms a cleared, enabled upload panel", async () => {
    const element = createComponent();
    await goToConfirm(element);

    buttonByLabel(element, "Save Expense").click();
    await flushPromises();
    await flushPromises();

    expect(createExpenseFromReceipt).toHaveBeenCalledTimes(1);
    expect(stageText(element)).toContain("Drop another receipt on the left");

    const input = fileInput(element);
    expect(input).not.toBeNull();
    expect(input.disabled).toBe(false);
    // Cleared: the previous thumbnail is gone, the drop zone is not.
    expect(element.shadowRoot.querySelector(".receipt-preview")).toBeNull();
    expect(element.shadowRoot.querySelector(".drop-zone")).not.toBeNull();
  });

  it("keeps the form on the confirm stage when the save fails", async () => {
    createExpenseFromReceipt.mockRejectedValue({
      body: { message: "Validation failed" }
    });
    const element = createComponent();
    await goToConfirm(element);

    buttonByLabel(element, "Save Expense").click();
    await flushPromises();
    await flushPromises();

    expect(stageTitle(element)).toBe("Confirm & save");
    expect(buttonByLabel(element, "Save Expense")).toBeDefined();
  });

  it("re-enters processing when a second file is dropped from the success stage", async () => {
    const element = createComponent();
    await goToConfirm(element);
    buttonByLabel(element, "Save Expense").click();
    await flushPromises();
    await flushPromises();

    // No reset click: drop straight onto the persistent left panel.
    await dropFile(element, makeFile({ name: "receipt-2.png" }));

    expect(uploadReceipt).toHaveBeenCalledTimes(2);
    expect(uploadReceipt.mock.calls[1][0].filename).toBe("receipt-2.png");
    expect(stageTitle(element)).toBe("Review details");
  });

  it("reaches review even when extraction fails so fields stay editable", async () => {
    processReceipt.mockResolvedValue({
      success: false,
      errorMessage: "Unreadable image."
    });
    const element = createComponent();
    await goToReview(element);

    expect(stageTitle(element)).toBe("Review details");
  });

  it("reaches review when the upload callout throws", async () => {
    uploadReceipt.mockRejectedValue({ body: { message: "Callout timed out" } });
    const element = createComponent();
    await selectFile(element);

    expect(stageTitle(element)).toBe("Review details");
    expect(processReceipt).not.toHaveBeenCalled();
  });

  describe("replace-while-dirty guard", () => {
    it("warns instead of scanning when a file arrives during review", async () => {
      const element = createComponent();
      await goToReview(element);
      uploadReceipt.mockClear();

      await dropFile(element, makeFile({ name: "receipt-2.png" }));

      expect(stageText(element)).toContain(
        "will discard the details you have entered"
      );
      expect(uploadReceipt).not.toHaveBeenCalled();
      // Guard is inline SLDS, never a native confirm dialog.
      expect(
        element.shadowRoot.querySelector(".slds-notify_alert")
      ).not.toBeNull();
      // The left panel is still mounted, just locked while the guard is up.
      expect(fileInput(element)).not.toBeNull();
      expect(fileInput(element).disabled).toBe(true);
    });

    it("warns instead of scanning when a file arrives during confirm", async () => {
      const element = createComponent();
      await goToConfirm(element);
      uploadReceipt.mockClear();

      await dropFile(element, makeFile({ name: "receipt-2.png" }));

      expect(stageText(element)).toContain(
        "will discard the details you have entered"
      );
      expect(uploadReceipt).not.toHaveBeenCalled();
    });

    it("scans the new receipt only after Replace is clicked", async () => {
      const element = createComponent();
      await goToReview(element);
      uploadReceipt.mockClear();
      await dropFile(element, makeFile({ name: "receipt-2.png" }));

      buttonByLabel(element, "Replace").click();
      await flushPromises();
      await flushPromises();

      expect(uploadReceipt).toHaveBeenCalledTimes(1);
      expect(uploadReceipt.mock.calls[0][0].filename).toBe("receipt-2.png");
      expect(element.shadowRoot.querySelector(".slds-notify_alert")).toBeNull();
    });

    it("discards the new file and keeps the current receipt on Keep current", async () => {
      const element = createComponent();
      await goToReview(element);
      uploadReceipt.mockClear();
      await dropFile(element, makeFile({ name: "receipt-2.png" }));

      buttonByLabel(element, "Keep current").click();
      await flushPromises();

      expect(uploadReceipt).not.toHaveBeenCalled();
      expect(element.shadowRoot.querySelector(".slds-notify_alert")).toBeNull();
      expect(stageTitle(element)).toBe("Review details");
      expect(fileInput(element).disabled).toBe(false);
    });
  });

  describe("client-side file validation", () => {
    it("rejects a file larger than 5 MB before any Apex call", async () => {
      const element = createComponent();
      await selectFile(element, makeFile({ size: 6 * 1024 * 1024 }));

      expect(uploadReceipt).not.toHaveBeenCalled();
      expect(stageText(element)).toContain("No receipt yet");
    });

    it("rejects a non-image file before any Apex call", async () => {
      const element = createComponent();
      await selectFile(
        element,
        makeFile({ name: "notes.pdf", type: "application/pdf" })
      );

      expect(uploadReceipt).not.toHaveBeenCalled();
      expect(stageText(element)).toContain("No receipt yet");
    });
  });

  it("returns to the idle empty state on Scan Another", async () => {
    const element = createComponent();
    await goToConfirm(element);
    buttonByLabel(element, "Save Expense").click();
    await flushPromises();
    await flushPromises();

    buttonByLabel(element, "Scan Another").click();
    await flushPromises();

    expect(stageText(element)).toContain("No receipt yet");
    expect(fileInput(element)).not.toBeNull();
  });

  it("dispatches a close event when cancel is clicked", () => {
    const element = createComponent();
    const handler = jest.fn();
    element.addEventListener("close", handler);

    buttonByLabel(element, "Cancel").click();

    expect(handler).toHaveBeenCalled();
  });
});
