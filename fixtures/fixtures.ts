import { test as base, Browser, Page } from '@playwright/test';
import { AssetsLiveData } from '../pages/AssetsLogs';
import { TicketPage } from '../pages/TicketsPage';
import { LoginPage } from '../pages/LoginPage';
import { OrganizationsPage } from '../pages/OrganizationsPage';
import { LogsPage } from '../pages/LogsPage';
import { AssetsPage } from '../pages/AssetsPage';
import { AssetCreateDialog } from '../pages/AssetCreateDialog';
import { AssetMCareDialog } from '../pages/AssetMCareDialog';
import { DocumentsPage } from '../pages/DocumentsPage';
import { ServiceCasePage } from '../pages/ServiceCasePage';
import { ServiceCaseTrackingPage } from '../pages/ServiceCaseTrackingPage';
import { SupportHubPage } from '../pages/SupportHubPage';
import { DashboardPage } from '../pages/DashboardPage';
import { ErrorCodesPage } from '../pages/ErrorCodesPage';
import { InstallationReportDialog } from '../pages/InstallationReportDialog';
import { InstallationReportUploadDialog } from '../pages/InstallationReportUploadDialog';
import { CommissioningChecklistDialog } from '../pages/CommissioningChecklistDialog';
import { CommissioningChecklistUploadDialog } from '../pages/CommissioningChecklistUploadDialog';
import { AssetPasswordsTab } from '../pages/AssetPasswordsTab';

type Credentials = { email: string; password: string };

type WorkerFixtures = {
    assetsLiveData: AssetsLiveData;
    createTicketPage: (credentials?: Credentials) => Promise<{ ticketPage: TicketPage; page: Page }>;
};

type TestFixtures = {
    organizationsPage: OrganizationsPage;
    logsPage: LogsPage;
    loginPage: LoginPage;
    assetsPage: AssetsPage;
    assetCreateDialog: AssetCreateDialog;
    assetMCareDialog: AssetMCareDialog;
    documentsPage: DocumentsPage;
    serviceCasePage: ServiceCasePage;
    serviceCaseTrackingPage: ServiceCaseTrackingPage;
    supportHubPage: SupportHubPage;
    dashboardPage: DashboardPage;
    errorCodesPage: ErrorCodesPage;
    ticketPage: TicketPage;
    installationReport: InstallationReportDialog;
    installationReportUpload: InstallationReportUploadDialog;
    commissioningChecklist: CommissioningChecklistDialog;
    commissioningChecklistUpload: CommissioningChecklistUploadDialog;
    assetPasswords: AssetPasswordsTab;
};

async function loginAs(browser: Browser, email: string, password: string): Promise<Page> {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    const loginPage = new LoginPage(page);
    await loginPage.goto(process.env.BASE_URL || '');
    await loginPage.login(email, password);
    await loginPage.verifyDashboard();
    return page;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
    organizationsPage: async ({ page }, use) => {
        const organizationsPage = new OrganizationsPage(page);
        await organizationsPage.goto();
        await use(organizationsPage);
    },

    logsPage: async ({ page }, use) => {
        const logsPage = new LogsPage(page);
        await logsPage.goto();
        await use(logsPage);
    },

    loginPage: async ({ page }, use) => {
        await use(new LoginPage(page));
    },

    assetsPage: async ({ page }, use) => {
        await use(new AssetsPage(page));
    },

    assetCreateDialog: async ({ page }, use) => {
        await use(new AssetCreateDialog(page));
    },

    assetMCareDialog: async ({ page }, use) => {
        await use(new AssetMCareDialog(page));
    },

    documentsPage: async ({ page }, use) => {
        const documentsPage = new DocumentsPage(page);
        await documentsPage.goto();
        await use(documentsPage);
    },

    serviceCasePage: async ({ page }, use) => {
        const serviceCasePage = new ServiceCasePage(page);
        await serviceCasePage.goto();
        await use(serviceCasePage);
    },

    serviceCaseTrackingPage: async ({ page }, use) => {
        await use(new ServiceCaseTrackingPage(page));
    },

    supportHubPage: async ({ page }, use) => {
        const supportHubPage = new SupportHubPage(page);
        await supportHubPage.goto();
        await use(supportHubPage);
    },

    dashboardPage: async ({ page }, use) => {
        const dashboardPage = new DashboardPage(page);
        await dashboardPage.goto();
        await use(dashboardPage);
    },

    errorCodesPage: async ({ page }, use) => {
        const errorCodesPage = new ErrorCodesPage(page);
        await errorCodesPage.goto();
        await use(errorCodesPage);
    },

    ticketPage: async ({ page }, use) => {
        const ticketPage = new TicketPage(page);
        await ticketPage.goto();
        await use(ticketPage);
    },

    installationReport: async ({ page }, use) => {
        await use(new InstallationReportDialog(page));
    },

    installationReportUpload: async ({ page }, use) => {
        await use(new InstallationReportUploadDialog(page));
    },

    commissioningChecklist: async ({ page }, use) => {
        await use(new CommissioningChecklistDialog(page));
    },

    commissioningChecklistUpload: async ({ page }, use) => {
        await use(new CommissioningChecklistUploadDialog(page));
    },

    assetPasswords: async ({ page }, use) => {
        await use(new AssetPasswordsTab(page));
    },

    assetsLiveData: [
        async ({ browser }, use) => {
            const page = await browser.newPage();
            const assetsLiveData = new AssetsLiveData(page);
            await use(assetsLiveData);
            await page.close();
        },
        { scope: 'worker' },
    ],

    createTicketPage: [
        async ({ browser }, use) => {
            const pagesToClose: Page[] = [];
            await use(async (credentials?: Credentials) => {
                const page = credentials
                    ? await loginAs(browser, credentials.email, credentials.password)
                    : await browser.newPage();
                pagesToClose.push(page);
                const ticketPage = new TicketPage(page);
                await ticketPage.goto();
                return { ticketPage, page };
            });
            for (const p of pagesToClose) {
                if (!p.isClosed()) await p.close();
            }
        },
        { scope: 'worker' },
    ],
});

// Clear cookies and permissions after each test to keep browser state isolated.
test.afterEach(async ({ page }) => {
    await page.context().clearCookies();
    await page.context().clearPermissions();
});

export { expect } from '@playwright/test';
