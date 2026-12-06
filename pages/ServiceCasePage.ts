import path from 'path';
import { readFileSync } from 'fs';
import { Page, Locator, expect } from '@playwright/test';

const GOTO_TIMEOUT = 60_000;
const DEFAULT_TIMEOUT = 10_000;
const STORAGE_UPLOAD_TIMEOUT = 30_000; // a normal upload to QA storage has taken 14 s
const STORAGE_UPLOAD_ATTEMPTS = 2;
const FILE_LISTED_TIMEOUT = STORAGE_UPLOAD_TIMEOUT * STORAGE_UPLOAD_ATTEMPTS + 10_000;

/** Ticket type options offered on the Create Service Case form. */
export type ServiceCaseType = 'Problem' | 'Feedback' | 'Question' | 'Request' | 'Other';

/** Document classification options available per uploaded file. */
export type DocumentTag = 'Untagged' | 'Faulty Part' | 'Damage Photo' | 'Dump File';

/**
 * Page Object for the public Create Service Case form.
 *
 * Lives on a dedicated host (https://qa.form.msupport.am/service-case) and does
 * NOT require authentication. The form is a reusable embed configured via query
 * params: the company name is prefilled and locked (isCompanyNameEditable=false).
 * It has ticket type radios, a device type combobox, an affected-asset serial
 * textbox, contact fields and a file upload area, ending on a
 * /service-case-created confirmation page.
 */
export class ServiceCasePage {
    readonly page: Page;

    // Ticket type
    readonly ticketTypeGroup: Locator;

    // Ticket information
    readonly ticketNameInput: Locator;
    readonly deviceTypeTrigger: Locator;
    readonly affectedAssetInput: Locator;
    readonly descriptionInput: Locator;

    // Contact information
    readonly nameInput: Locator;
    readonly companyNameInput: Locator;
    readonly emailInput: Locator;

    // Files
    readonly fileInput: Locator;
    readonly uploadZone: Locator;

    // Submit
    readonly submitButton: Locator;

    /** Files handed to the file input, so the storage route can send their real bytes. */
    private readonly selectedFiles: string[] = [];

    constructor(page: Page) {
        this.page = page;

        this.ticketTypeGroup = page.getByRole('radiogroup', { name: 'Select Ticket Type' });

        this.ticketNameInput = page.locator('#ticketName');
        this.deviceTypeTrigger = page.getByRole('combobox').filter({ hasText: 'Select a device type' });
        this.affectedAssetInput = page.locator('#affectedAsset');
        this.descriptionInput = page.locator('textarea[name="description"]');

        this.nameInput = page.locator('#fullName');
        this.companyNameInput = page.locator('#companyName');
        this.emailInput = page.locator('#email');

        this.fileInput = page.locator('#file-upload-files');
        this.uploadZone = page.getByText('Drag and Drop or Click Here to upload files');

        this.submitButton = page.getByTestId('ticket-submit-button');
    }

    /** Base URL of the public form host (from FORM_BASE_URL). */
    private static get formBaseUrl(): string {
        return process.env.FORM_BASE_URL!;
    }

    /** Query string that configures the embed (from SERVICE_CASE_FORM_QUERY). */
    private static get formQuery(): string {
        return process.env.SERVICE_CASE_FORM_QUERY!;
    }

    /**
     * Files go straight from the browser to S3-compatible object storage via a
     * presigned PUT. The app sets no timeout on that request, so one stalled
     * connection leaves the row on "Uploading..." forever. The PUT is
     * therefore sent through Playwright with a per-attempt timeout and retried
     * (the presigned URL stays valid), and the real storage response is handed
     * back to the page.
     *
     * Chromium does not expose File/Blob request bodies to Playwright
     * (`postDataBuffer()` is null), and `route.fetch()` would then PUT an
     * empty body: storage answers 200 and a 0-byte document is filed. So the
     * body is taken from the file the test selected (matched by the
     * extension in the presigned object key). If that is ambiguous the request
     * is passed through untouched; an empty PUT is never sent.
     */
    private async makeStorageUploadsResilient() {
        await this.page.route(
            url => url.searchParams.has('X-Amz-Signature'),
            async route => {
                const request = route.request();
                if (request.method() !== 'PUT') return route.continue();
                const body = request.postDataBuffer() ?? this.selectedFileBody(request.url());
                if (!body) return route.continue();
                let lastError: unknown;
                for (let attempt = 1; attempt <= STORAGE_UPLOAD_ATTEMPTS; attempt++) {
                    try {
                        const response = await route.fetch({ postData: body, timeout: STORAGE_UPLOAD_TIMEOUT });
                        if (response.status() < 500) return route.fulfill({ response });
                        lastError = new Error(`Storage answered ${response.status()}`);
                    } catch (error) {
                        lastError = error;
                    }
                }
                console.warn(`Storage upload failed after ${STORAGE_UPLOAD_ATTEMPTS} attempts: ${lastError}`);
                await route.abort('timedout');
            },
        );
    }

    /** Bytes of the one selected file whose extension matches the presigned object key, else null. */
    private selectedFileBody(url: string): Buffer | null {
        const ext = path.extname(new URL(url).pathname).toLowerCase();
        const matches = [...new Set(this.selectedFiles)].filter(f => path.extname(f).toLowerCase() === ext);
        return matches.length === 1 ? readFileSync(matches[0]) : null;
    }

    private async selectFiles(paths: string | string[]) {
        this.selectedFiles.push(...[paths].flat().map(p => path.resolve(p)));
        await this.fileInput.setInputFiles(paths);
    }

    async goto() {
        await this.makeStorageUploadsResilient();
        await this.page.goto(`${ServiceCasePage.formBaseUrl}/service-case?${ServiceCasePage.formQuery}`, {
            waitUntil: 'domcontentloaded',
            timeout: GOTO_TIMEOUT,
        });
        await expect(this.page.getByRole('heading', { name: 'Create new ticket' })).toBeVisible({
            timeout: DEFAULT_TIMEOUT,
        });
    }

    // ---------------------------------------------------------------- ticket type

    /** Selects a Service Case type. Radios are single-select (see assertion helper). */
    async selectTicketType(type: ServiceCaseType) {
        // The radio input's accessible name is polluted by the group label, so
        // click the visible option label inside the group instead.
        await this.ticketTypeGroup.getByText(type, { exact: true }).click();
        await expect(this.ticketTypeRadio(type)).toBeChecked();
    }

    ticketTypeRadio(type: ServiceCaseType): Locator {
        return this.page.getByTestId(`ticket-type-${type.toLowerCase()}`);
    }

    /** Verifies exactly one type is selected and the others are cleared. */
    async expectOnlyTicketTypeSelected(selected: ServiceCaseType) {
        const all: ServiceCaseType[] = ['Problem', 'Feedback', 'Question', 'Request', 'Other'];
        await expect(this.ticketTypeRadio(selected)).toBeChecked();
        for (const type of all.filter((t) => t !== selected)) {
            await expect(this.ticketTypeRadio(type)).not.toBeChecked();
        }
    }

    // ---------------------------------------------------------------- ticket info

    async fillTicketName(name: string) {
        await this.ticketNameInput.fill(name);
    }

    async fillDescription(text: string) {
        await this.descriptionInput.fill(text);
    }

    async selectDeviceType(deviceType: string) {
        await this.deviceTypeTrigger.click();
        await this.page.getByRole('option', { name: deviceType, exact: true }).click();
        await expect(this.page.getByRole('combobox').filter({ hasText: deviceType })).toBeVisible();
    }

    /** Affected Asset only becomes enabled after a Device Type is chosen. */
    async expectAffectedAssetDisabled() {
        await expect(this.affectedAssetInput).toBeDisabled();
    }

    /** Once a device type is selected the Affected Asset field is mandatory (red *). */
    async expectAffectedAssetMandatory() {
        const group = this.page.getByRole('group').filter({ hasText: 'Affected Asset' });
        await expect(group.getByText('*')).toBeVisible();
    }

    /** Types the affected asset serial number into the (now plain) textbox. */
    async fillAffectedAsset(serial: string) {
        await this.affectedAssetInput.fill(serial);
    }

    /**
     * Enters a serial that does not match the selected device family and blurs it
     * to surface the prefix validation error.
     */
    async fillAffectedAssetAndBlur(serial: string) {
        await this.affectedAssetInput.fill(serial);
        await this.affectedAssetInput.blur();
    }

    // ---------------------------------------------------------------- contact info

    async fillName(name: string) {
        await this.nameInput.fill(name);
    }

    async fillEmail(email: string) {
        await this.emailInput.fill(email);
    }

    /** Enters then clears the Ticket Subject and blurs it to surface the required error. */
    async touchAndClearTicketName() {
        await this.ticketNameInput.fill('temp');
        await this.ticketNameInput.fill('');
        await this.ticketNameInput.blur();
    }

    /** Enters an invalid email and blurs it to surface the format error. */
    async fillEmailAndBlur(email: string) {
        await this.emailInput.fill(email);
        await this.emailInput.blur();
    }

    /** The company name is prefilled from the URL and cannot be edited. */
    async expectCompanyPrefilledAndLocked(companyName: string) {
        await expect(this.companyNameInput).toHaveValue(companyName);
        await expect(this.companyNameInput).toBeDisabled();
    }

    // ---------------------------------------------------------------- files

    /** Uploads one or more files via the hidden multiple file input. */
    async uploadFiles(paths: string | string[]) {
        await this.selectFiles(paths);
    }

    /**
     * Uploads a supported file and waits for it to be listed.
     *
     * On a slow load the input can receive the file before the form hydrates,
     * dropping the change event; only then (no row and no "Uploading..."
     * state) is the file re-sent. While an upload is in flight it is never
     * re-sent: the form ignores it, and the storage PUT is retried by
     * `makeStorageUploadsResilient` instead.
     */
    async uploadFileAndExpectListed(filePath: string) {
        const fileName = path.basename(filePath);
        const tag = this.page.getByRole('combobox', { name: `Tag for ${fileName}` });
        const uploading = this.page.getByText('Uploading...', { exact: true });
        await expect(async () => {
            if ((await tag.count()) === 0 && (await uploading.count()) === 0) {
                await this.selectFiles(filePath);
            }
            await expect(tag).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: FILE_LISTED_TIMEOUT, intervals: [1_000] });
        await this.expectFileUploaded(fileName);
    }

    /** The uploaded-file row, located by its filename plus its per-file tag combobox. */
    uploadedFileRow(fileName: string): Locator {
        return this.page
            .locator('div')
            .filter({ hasText: fileName })
            .filter({ has: this.page.getByRole('combobox', { name: `Tag for ${fileName}` }) })
            .last();
    }

    async expectFileUploaded(fileName: string) {
        const row = this.uploadedFileRow(fileName);
        await expect(row).toBeVisible({ timeout: DEFAULT_TIMEOUT });
        await expect(row.getByText(fileName, { exact: true })).toBeVisible();
        // Upload date/time in the form YYYY-MM-DD HH:mm
        await expect(row.getByText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeVisible();
    }

    async setDocumentTag(fileName: string, tag: DocumentTag) {
        const combobox = this.page.getByRole('combobox', { name: `Tag for ${fileName}` });
        await combobox.click();
        await this.page.getByRole('option', { name: tag, exact: true }).click();
        await expect(combobox).toContainText(tag);
    }

    async deleteUploadedFile(fileName: string) {
        const row = this.uploadedFileRow(fileName);
        // The only button-role element in the row is the delete icon button;
        // the tag control exposes role=combobox, so it is not matched here.
        await row.getByRole('button').click();
        await expect(this.page.getByRole('combobox', { name: `Tag for ${fileName}` })).toHaveCount(0);
    }

    // ---------------------------------------------------------------- submit

    async expectSubmitDisabled() {
        await expect(this.submitButton).toBeDisabled();
    }

    async expectSubmitEnabled() {
        await expect(this.submitButton).toBeEnabled();
    }

    async submit() {
        await this.submitButton.click();
    }

    // ---------------------------------------------------------------- assertions

    /** A field-level validation alert with the given text. */
    async expectFieldError(message: string | RegExp) {
        await expect(this.page.getByRole('alert').filter({ hasText: message }).first()).toBeVisible({
            timeout: DEFAULT_TIMEOUT,
        });
    }

    /** A transient toast (sonner) with the given text. */
    async expectToast(message: string | RegExp) {
        await expect(this.page.getByText(message).first()).toBeVisible({ timeout: DEFAULT_TIMEOUT });
    }

    /** The submit-time authorization error shown when an unauthorized email is used. */
    async expectEmailNotAuthorized() {
        await this.expectFieldError(
            'This email address is not authorized to create a service case. Use an email from your company domain or an MSupport user email.',
        );
        await expect(this.page).toHaveURL(/\/service-case\?/);
    }

    /** The client-side prefix validation error for an asset that does not match the device family. */
    async expectAffectedAssetPrefixError(prefix: string) {
        await this.expectFieldError(`Serial number must start with ${prefix} for the selected device type.`);
    }

    /**
     * Verifies the /service-case-created confirmation page and returns the
     * generated Service Case reference (Ticket ID, e.g. "TM-11208").
     */
    async expectSubmissionConfirmed(email: string): Promise<string> {
        await expect(this.page).toHaveURL(/\/service-case-created\?/, { timeout: 20_000 });
        await expect(this.page.getByRole('heading', { name: 'Support Ticket Created' })).toBeVisible();

        const ticketIdLine = this.page.getByText(/Ticket ID:\s*\S+/);
        await expect(ticketIdLine).toBeVisible();

        await expect(this.page.getByText('Track Progress')).toBeVisible();
        await expect(
            this.page.getByText(`A summary with this link has been sent to ${email}.`),
        ).toBeVisible();
        await expect(this.page.getByRole('button', { name: 'Create New Support Ticket' })).toBeVisible();

        const text = (await ticketIdLine.textContent()) ?? '';
        return text.replace(/Ticket ID:\s*/i, '').trim();
    }
}
