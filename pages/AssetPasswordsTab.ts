import { Page, Locator, expect } from '@playwright/test';

const DEFAULT_TIMEOUT = 15_000;

/** The two machine accounts whose passwords the tab manages. */
export type PasswordAccount = 'service' | 'ocm';

export const ACCOUNT_HEADINGS: Record<PasswordAccount, string> = {
    service: 'Service password',
    ocm: 'OCM – Admin password',
};

export const MESSAGES = {
    generationRange: 'Enter a whole number from 0 to 9999.',
    pukUsernameRequired: 'Enter the username.',
    pukIndexRange: 'Enter a whole number from 1 to 9999, or leave it empty.',
};

/**
 * Assets → Asset Info side panel → Service View → "Passwords" tab.
 *
 * These tests cover the UI only (components, popups, form validation), never
 * the functionality. As a safety net every request that would change or reveal
 * a password (anything but GET and the issued-PUK search) is blocked and
 * recorded, so a validation regression fails the test instead of changing
 * the asset's passwords.
 */
export class AssetPasswordsTab {
    readonly page: Page;
    readonly sidePanel: Locator;
    readonly tab: Locator;
    readonly content: Locator;

    // Key check
    readonly keyCheckSection: Locator;
    readonly keyCheckValue: Locator;
    readonly keyCheckConfirmed: Locator;
    readonly setupDetails: Locator;
    readonly regenerateButton: Locator;

    // User – PUK
    readonly pukSection: Locator;
    readonly pukUsernameInput: Locator;
    readonly pukIndexInput: Locator;
    readonly generatePukButton: Locator;
    readonly pukStatus: Locator;
    readonly issuedPuks: Locator;
    readonly issuedPukRows: Locator;

    // Popup (any dialog other than the side panel itself)
    readonly popup: Locator;
    readonly secretInput: Locator;
    readonly regenerateSubmit: Locator;

    /** Write requests the app tried to send (all were blocked). */
    readonly blockedWrites: string[] = [];

    constructor(page: Page) {
        this.page = page;
        this.sidePanel = page.getByRole('dialog', { name: 'Side panel' });
        this.tab = page.getByTestId('asset-tab-passwords');
        this.content = page.getByTestId('asset-passwords-tab');

        this.keyCheckSection = page.getByTestId('asset-passwords-key-check');
        this.keyCheckValue = page.getByTestId('asset-passwords-key-check-value');
        this.keyCheckConfirmed = page.getByTestId('asset-passwords-key-check-confirmed');
        this.setupDetails = page.getByTestId('asset-passwords-setup-details');
        this.regenerateButton = page.getByTestId('regenerate-machine-key-button');

        this.pukSection = page.getByTestId('asset-passwords-puk');
        this.pukUsernameInput = page.getByTestId('puk-username-input');
        this.pukIndexInput = page.getByTestId('puk-index-input');
        this.generatePukButton = page.getByTestId('generate-puk');
        this.pukStatus = page.getByTestId('issued-puk-status');
        this.issuedPuks = page.getByTestId('issued-puks');
        this.issuedPukRows = this.issuedPuks.locator('[data-testid^="table-row-"]');

        this.popup = page.getByRole('dialog').filter({ hasNot: this.content });
        this.secretInput = page.getByTestId('regenerate-secret-input');
        this.regenerateSubmit = page.getByTestId('regenerate-machine-key-submit');
    }

    // ======================================================================
    // Navigation
    // ======================================================================

    private async blockPasswordWrites() {
        await this.page.route(
            url => /\/api\/v1\/assets\/[^/]+\/passwords(\/|$)/.test(url.pathname),
            route => {
                const request = route.request();
                if (request.method() === 'GET' || request.url().includes('/puks/search')) return route.continue();
                this.blockedWrites.push(`${request.method()} ${new URL(request.url()).pathname} ${request.postData() ?? ''}`);
                return route.abort();
            },
        );
    }

    /** Open the asset's side panel, switch to Service View and select the Passwords tab. */
    async open(serial: string) {
        await this.blockPasswordWrites();
        await this.page.goto('/assets', { waitUntil: 'domcontentloaded' });
        const search = this.page.getByRole('textbox', { name: 'Search...' });
        await search.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT });
        await search.fill(serial);
        const row = this.page.getByRole('row').filter({ hasText: serial }).first();
        await row.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT });
        await row.getByRole('button', { name: 'Asset Info' }).click();
        await this.sidePanel.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT });

        await this.page.getByTestId('asset-panel-mode-select').click();
        await this.page.getByTestId('asset-panel-mode-option-serviceView').click();
        await this.tab.click();
        await expect(this.content).toBeVisible({ timeout: DEFAULT_TIMEOUT });
        // The key check and passwords load from the API after the tab renders.
        await expect(this.keyCheckValue).not.toBeEmpty({ timeout: DEFAULT_TIMEOUT });
    }

    // ======================================================================
    // Per-account locators
    // ======================================================================

    accountSection(account: PasswordAccount): Locator {
        return this.page.getByTestId(`asset-passwords-${account}`);
    }

    passwordValue(account: PasswordAccount): Locator {
        return this.page.getByTestId(`asset-password-value-${account}`);
    }

    showPasswordButton(account: PasswordAccount): Locator {
        return this.page.getByTestId(`show-password-${account}`);
    }

    copyPasswordButton(account: PasswordAccount): Locator {
        return this.page.getByTestId(`copy-password-${account}`);
    }

    changeGenerationButton(account: PasswordAccount): Locator {
        return this.page.getByTestId(`change-generation-${account}`);
    }

    generationInput(account: PasswordAccount): Locator {
        return this.page.getByTestId(`generation-input-${account}`);
    }

    applyGenerationButton(account: PasswordAccount): Locator {
        return this.page.getByTestId(`apply-generation-${account}`);
    }

    /** "Generation 417" → 417, as shown on the account's row. */
    async displayedGeneration(account: PasswordAccount): Promise<number> {
        const text = await this.page.getByTestId(`asset-password-row-${account}`).innerText();
        const match = text.match(/Generation\s+(\d+)/);
        expect(match, `No "Generation N" on the ${account} row: ${text}`).not.toBeNull();
        return Number(match![1]);
    }

    // ======================================================================
    // Popups
    // ======================================================================

    async openChangeGeneration(account: PasswordAccount) {
        await this.changeGenerationButton(account).click();
        await this.expectPopup(`Change ${account} generation`);
    }

    async openRegenerateMachineKey() {
        await this.regenerateButton.click();
        await this.expectPopup('Generate machine key again');
    }

    async expectPopup(title: string) {
        await expect(this.popup).toBeVisible({ timeout: DEFAULT_TIMEOUT });
        await expect(this.popup.getByRole('heading', { name: title })).toBeVisible();
        await expect(this.popup.getByRole('button', { name: 'Cancel' })).toBeVisible();
        await expect(this.popup.getByRole('button', { name: 'Close' })).toBeVisible();
    }

    async cancelPopup() {
        await this.popup.getByRole('button', { name: 'Cancel' }).click();
    }

    async closePopupWithX() {
        await this.popup.getByRole('button', { name: 'Close' }).click();
    }

    /** The popup is gone and the side panel with the Passwords tab is still open. */
    async expectPopupClosed() {
        await expect(this.popup).toHaveCount(0);
        await expect(this.content).toBeVisible();
    }

    // ======================================================================
    // Validation helpers
    // ======================================================================

    /** Fill the generation and press Apply: invalid input must keep the popup open with an error. */
    async expectGenerationRejected(account: PasswordAccount, value: string) {
        const input = this.generationInput(account);
        await input.fill(value);
        await this.applyGenerationButton(account).click();
        await expect(this.popup.getByText(MESSAGES.generationRange)).toBeVisible();
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        await expect(this.popup).toBeVisible();
    }

    /** Fill the PUK form and press Generate: invalid input shows the field's error. */
    async submitPuk(username: string, index = '') {
        await this.pukUsernameInput.fill(username);
        await this.pukIndexInput.fill(index);
        await this.generatePukButton.click();
    }

    /** Nothing was sent that would change or reveal a password. */
    expectNoWritesAttempted() {
        expect(this.blockedWrites, 'Validation should stop the form before any request is sent').toEqual([]);
    }
}
