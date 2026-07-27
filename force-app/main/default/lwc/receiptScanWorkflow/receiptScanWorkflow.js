import { LightningElement, track, wire } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import uploadReceipt from "@salesforce/apex/ReceiptScanController.uploadReceipt";
import processReceipt from "@salesforce/apex/ReceiptScanController.processReceipt";
import matchCategory from "@salesforce/apex/ReceiptScanController.matchCategory";
import createExpenseFromReceipt from "@salesforce/apex/ReceiptScanController.createExpenseFromReceipt";
import getActiveFinancialAccounts from "@salesforce/apex/ReceiptScanController.getActiveFinancialAccounts";

/** Right-column stages. The left upload column is never one of these. */
const STAGE_IDLE = "idle";
const STAGE_PROCESSING = "processing";
const STAGE_REVIEW = "review";
const STAGE_CONFIRM = "confirm";
const STAGE_SUCCESS = "success";

/** Guard limits for the client-side file check performed before any Apex call. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPE_PREFIX = "image/";
const BYTES_PER_KB = 1024;

const EMPTY_FORM = {
  merchant: "",
  transactionDate: "",
  amount: null,
  categoryId: "",
  financialAccountId: "",
  notes: ""
};

/**
 * receiptScanWorkflow
 *
 * Two-column receipt capture workflow.
 *
 * The state model is deliberately split into two independent slices so the two
 * columns can never block one another:
 *
 * - Upload slice (left column): the selected file, its preview and the resulting
 *   ContentVersion id. The left column is always rendered; no state transition
 *   removes it from the DOM, so a user can scan the next receipt immediately
 *   after saving without any back navigation or page refresh.
 * - Stage slice (right column): `rightStage` drives idle -> processing ->
 *   review -> confirm -> success. Only the right column reacts to it, and the
 *   processing spinner is scoped to that column.
 *
 * Selecting a file auto-starts the scan, which reduces the interaction count
 * per receipt from six to three (drop file -> Next -> Save Expense).
 */
export default class ReceiptScanWorkflow extends NavigationMixin(
  LightningElement
) {
  // ─── Right column (stage slice) ──────────────────────────────────────
  rightStage = STAGE_IDLE;

  // ─── Left column (upload slice) ──────────────────────────────────────
  selectedFileName;
  selectedFileSize;
  contentType;
  previewUrl;
  base64Data;
  contentVersionId;
  isDragOver = false;

  /** Holds a file dropped while the right column has unsaved edits. */
  @track pendingUpload;
  showReplaceWarning = false;

  // ─── Review state ────────────────────────────────────────────────────
  @track form = { ...EMPTY_FORM };
  confidenceScore;
  categoryName;

  financialAccountOptions = [];
  createdExpenseId;
  savedMerchant;
  savedAmount;

  /** True only while the Expense insert is in flight (confirm stage). */
  isSaving = false;

  /** Loads active Financial Accounts for the selection combobox. */
  @wire(getActiveFinancialAccounts)
  wiredAccounts({ data, error }) {
    if (data) {
      this.financialAccountOptions = data.map((acc) => ({
        label: acc.Name,
        value: acc.Id
      }));
    } else if (error) {
      this.showToast("Error", this.reduceError(error), "error");
    }
  }

  // ─── Stage getters ───────────────────────────────────────────────────
  get isIdle() {
    return this.rightStage === STAGE_IDLE;
  }
  /** True while extraction runs. Also drives the left panel's disabled state. */
  get isProcessing() {
    return this.rightStage === STAGE_PROCESSING;
  }
  get isReview() {
    return this.rightStage === STAGE_REVIEW;
  }
  get isConfirm() {
    return this.rightStage === STAGE_CONFIRM;
  }
  get isSuccess() {
    return this.rightStage === STAGE_SUCCESS;
  }
  /** True when replacing the current receipt would discard user edits. */
  get isDirtyStage() {
    return this.isReview || this.isConfirm;
  }

  // ─── Left column getters ─────────────────────────────────────────────
  /** The input is disabled, never removed, while a scan or a guard is active. */
  get isUploadDisabled() {
    return this.isProcessing || this.isSaving || this.showReplaceWarning;
  }
  get hasSelectedFile() {
    return Boolean(this.previewUrl);
  }
  get dropZoneClass() {
    let css = "drop-zone";
    if (this.isDragOver) {
      css += " is-dragover";
    }
    if (this.isUploadDisabled) {
      css += " is-disabled";
    }
    return css;
  }
  get formattedFileSize() {
    if (!this.selectedFileSize) {
      return "";
    }
    const kb = this.selectedFileSize / BYTES_PER_KB;
    if (kb < BYTES_PER_KB) {
      return Math.max(1, Math.round(kb)) + " KB";
    }
    return (kb / BYTES_PER_KB).toFixed(1) + " MB";
  }

  // ─── Review getters ──────────────────────────────────────────────────
  get hasConfidence() {
    return this.confidenceScore !== null && this.confidenceScore !== undefined;
  }
  get confidencePercent() {
    return this.hasConfidence
      ? Math.round(this.confidenceScore * 100) + "%"
      : "";
  }
  get confidenceClass() {
    if (!this.hasConfidence) {
      return "slds-badge";
    }
    if (this.confidenceScore >= 0.8) {
      return "slds-badge slds-theme_success";
    }
    if (this.confidenceScore >= 0.5) {
      return "slds-badge slds-theme_warning";
    }
    return "slds-badge slds-theme_error";
  }
  get selectedAccountLabel() {
    const match = this.financialAccountOptions.find(
      (o) => o.value === this.form.financialAccountId
    );
    return match ? match.label : "None";
  }

  // ─── File intake (left column) ───────────────────────────────────────
  /** Handles a browse/camera selection and auto-starts the scan. */
  handleFileChange(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    // Clear the input so re-selecting the same file fires change again.
    input.value = "";
    this.acceptFile(file);
  }

  handleDragOver(event) {
    event.preventDefault();
    if (!this.isUploadDisabled) {
      this.isDragOver = true;
    }
  }

  handleDragLeave(event) {
    event.preventDefault();
    this.isDragOver = false;
  }

  /** Handles a drag-and-drop selection and auto-starts the scan. */
  handleDrop(event) {
    event.preventDefault();
    this.isDragOver = false;
    if (this.isUploadDisabled) {
      return;
    }
    const file =
      event.dataTransfer &&
      event.dataTransfer.files &&
      event.dataTransfer.files[0];
    this.acceptFile(file);
  }

  /**
   * Validates a file, reads it, and either scans immediately or raises the
   * replace-while-dirty guard when the right column holds unsaved edits.
   * @param {File} file selected or dropped file
   */
  async acceptFile(file) {
    if (!file || !this.validateFile(file)) {
      return;
    }
    let read;
    try {
      read = await this.readFile(file);
    } catch {
      this.showToast("Error", "Could not read the selected file.", "error");
      return;
    }

    if (this.isDirtyStage) {
      // Do not destroy edited values: stage the file and ask first.
      this.pendingUpload = read;
      this.showReplaceWarning = true;
      return;
    }
    if (this.isSuccess) {
      // Starting the next receipt from the success stage.
      this.resetFormKeepingAccount();
    }
    this.applyUpload(read);
    await this.startScan();
  }

  /** Client-side guard so oversized or non-image files never reach Apex. */
  validateFile(file) {
    if (file.type && file.type.indexOf(ACCEPTED_TYPE_PREFIX) !== 0) {
      this.showToast(
        "Unsupported file",
        "Select an image file such as JPG or PNG.",
        "error"
      );
      return false;
    }
    if (file.size > MAX_FILE_BYTES) {
      this.showToast(
        "File too large",
        "Select a receipt image smaller than 5 MB.",
        "error"
      );
      return false;
    }
    return true;
  }

  /**
   * Reads a file into the shape used by the upload slice.
   * @param {File} file file to read
   * @returns {Promise<object>} name, size, type, previewUrl and base64Data
   */
  readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result;
        const commaIndex = dataUrl.indexOf(",");
        resolve({
          name: file.name,
          size: file.size,
          type: file.type,
          previewUrl: dataUrl,
          base64Data:
            commaIndex > -1 ? dataUrl.substring(commaIndex + 1) : dataUrl
        });
      };
      reader.onerror = () => reject(new Error("read-failed"));
      reader.readAsDataURL(file);
    });
  }

  /** Moves a read result into the upload slice. */
  applyUpload(read) {
    this.selectedFileName = read.name;
    this.selectedFileSize = read.size;
    this.contentType = read.type;
    this.previewUrl = read.previewUrl;
    this.base64Data = read.base64Data;
    this.contentVersionId = undefined;
  }

  // ─── Replace-while-dirty guard ───────────────────────────────────────
  /** Discards the current edits and scans the staged file. */
  async handleConfirmReplace() {
    const read = this.pendingUpload;
    this.pendingUpload = undefined;
    this.showReplaceWarning = false;
    if (!read) {
      return;
    }
    this.resetFormKeepingAccount();
    this.applyUpload(read);
    await this.startScan();
  }

  /** Drops the staged file and keeps the current receipt and edits. */
  handleKeepCurrent() {
    this.pendingUpload = undefined;
    this.showReplaceWarning = false;
  }

  // ─── Scan orchestration ──────────────────────────────────────────────
  /** Uploads the receipt, runs AI extraction, and lands on the review stage. */
  async startScan() {
    if (!this.base64Data) {
      return;
    }
    this.rightStage = STAGE_PROCESSING;
    try {
      this.contentVersionId = await uploadReceipt({
        base64Data: this.base64Data,
        filename: this.selectedFileName,
        contentType: this.contentType
      });

      const result = await processReceipt({
        contentVersionId: this.contentVersionId
      });
      if (result && result.success) {
        await this.applyExtraction(result);
      } else {
        const message =
          result && result.errorMessage
            ? result.errorMessage
            : "AI extraction was unsuccessful.";
        this.showToast(
          "Scan incomplete",
          message + " You can enter the details manually.",
          "warning"
        );
      }
      // Review is reached whether or not extraction succeeded; the fields
      // stay editable so the user can always complete manually.
      this.rightStage = STAGE_REVIEW;
    } catch (error) {
      this.showToast("Error", this.reduceError(error), "error");
      this.rightStage = STAGE_REVIEW;
    }
  }

  /** Maps an extraction result onto the editable review form. */
  async applyExtraction(result) {
    this.form = {
      ...this.form,
      merchant: result.merchantName || "",
      transactionDate: result.expenseDate || "",
      amount: result.totalAmount !== undefined ? result.totalAmount : null,
      notes: result.merchantName
        ? "Created from scanned receipt: " + result.merchantName
        : "Created from scanned receipt"
    };
    this.confidenceScore = result.confidenceScore;
    this.categoryName = result.suggestedCategoryName;

    if (result.suggestedCategoryName) {
      try {
        const category = await matchCategory({
          categoryName: result.suggestedCategoryName
        });
        if (category) {
          this.form = { ...this.form, categoryId: category.Id };
          this.categoryName = category.Name;
        }
      } catch {
        // Non-fatal: leave the category empty for manual selection.
        this.categoryName = result.suggestedCategoryName;
      }
    }
  }

  // ─── Review stage ────────────────────────────────────────────────────
  handleMerchantChange(event) {
    this.form = { ...this.form, merchant: event.target.value };
  }
  handleDateChange(event) {
    this.form = { ...this.form, transactionDate: event.target.value };
  }
  handleAmountChange(event) {
    this.form = { ...this.form, amount: event.target.value };
  }
  handleNotesChange(event) {
    this.form = { ...this.form, notes: event.target.value };
  }
  handleAccountChange(event) {
    this.form = { ...this.form, financialAccountId: event.detail.value };
  }
  handleCategoryChange(event) {
    this.form = { ...this.form, categoryId: event.detail.recordId };
  }

  /** Enter on any single-line review field advances to confirm. */
  handleReviewKeyUp(event) {
    if (event.key !== "Enter") {
      return;
    }
    const tag = event.target && event.target.tagName;
    if (tag === "LIGHTNING-TEXTAREA") {
      return;
    }
    this.handleReviewNext();
  }

  /** Validates required fields and moves the right column to confirm. */
  handleReviewNext() {
    if (!this.form.amount || Number(this.form.amount) <= 0) {
      this.showToast(
        "Missing amount",
        "Enter an amount greater than zero.",
        "warning"
      );
      return;
    }
    this.rightStage = STAGE_CONFIRM;
  }

  handleBackToReview() {
    this.rightStage = STAGE_REVIEW;
  }

  // ─── Confirm stage ───────────────────────────────────────────────────
  /**
   * Creates the Expense, then immediately re-arms the left panel so the next
   * receipt can be dropped without any reset click.
   */
  async handleCreateExpense() {
    this.isSaving = true;
    try {
      this.createdExpenseId = await createExpenseFromReceipt({
        expenseData: {
          merchant: this.form.merchant,
          amount: this.form.amount,
          transactionDate: this.form.transactionDate,
          categoryId: this.form.categoryId,
          financialAccountId: this.form.financialAccountId,
          notes: this.form.notes,
          transactionType: "Expense"
        },
        contentVersionId: this.contentVersionId
      });
      this.savedMerchant = this.form.merchant;
      this.savedAmount = this.form.amount;
      this.rightStage = STAGE_SUCCESS;
      this.resetUploadSlice();
      this.showToast("Success", "Expense created successfully.", "success");
    } catch (error) {
      // Preserve the form and the receipt so the user can correct and retry.
      this.showToast(
        "Could not create expense",
        this.reduceError(error),
        "error"
      );
    } finally {
      this.isSaving = false;
    }
  }

  // ─── Success stage ───────────────────────────────────────────────────
  /** Navigates to the newly created Expense record. */
  handleViewExpense() {
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: {
        recordId: this.createdExpenseId,
        objectApiName: "Expense__c",
        actionName: "view"
      }
    });
    this.dispatchClose();
  }

  /** Optional convenience: clears the right column back to the empty state. */
  handleStartOver() {
    this.rightStage = STAGE_IDLE;
    this.resetUploadSlice();
    this.resetForm();
  }

  /** Cancels and notifies the parent to close the workflow. */
  handleCancel() {
    this.dispatchClose();
  }

  // ─── Utilities ───────────────────────────────────────────────────────
  dispatchClose() {
    this.dispatchEvent(new CustomEvent("close"));
  }

  /** Clears the left column only; the panel itself stays mounted. */
  resetUploadSlice() {
    this.selectedFileName = undefined;
    this.selectedFileSize = undefined;
    this.contentType = undefined;
    this.previewUrl = undefined;
    this.base64Data = undefined;
    this.contentVersionId = undefined;
    this.isDragOver = false;
    this.pendingUpload = undefined;
    this.showReplaceWarning = false;
  }

  resetForm() {
    this.form = { ...EMPTY_FORM };
    this.confidenceScore = undefined;
    this.categoryName = undefined;
    this.createdExpenseId = undefined;
  }

  /** Clears the form but keeps the Financial Account chosen for this session. */
  resetFormKeepingAccount() {
    const financialAccountId = this.form.financialAccountId;
    this.resetForm();
    this.form = { ...this.form, financialAccountId };
  }

  showToast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }

  reduceError(error) {
    if (Array.isArray(error.body)) {
      return error.body.map((e) => e.message).join(", ");
    }
    if (error.body && typeof error.body.message === "string") {
      return error.body.message;
    }
    if (typeof error.message === "string") {
      return error.message;
    }
    return "An unexpected error occurred.";
  }
}
