import { expect, test, type Page } from "./helpers";
import { ACCOUNTS, cleanupE2eData, e2eName, isoDay, login, loginAsAdmin, newUserContext, pickerDate, uniquePhone } from "./helpers";

const SLUG = "echobox-demo";
const rowOf = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });
const jobCard = (page: Page, guide: string) => page.locator(".ant-card").filter({ hasText: guide });

test.describe("guide tracking: the guide follows their order", () => {
  test.afterAll(async ({ playwright }) => {
    await cleanupE2eData(playwright);
  });

  test("progress, the rider with call and WhatsApp, and the rider's position while on the way", async ({ page, browser }) => {
    const guide = e2eName("Tracking");

    // ---- the guide books and lands on their order -------------------------------------------
    await page.goto(`/book/${SLUG}`);
    await page.locator("#guideName").fill(guide);
    await page.locator("#phone").fill(uniquePhone());
    await page.locator("#email").fill("guida.e2e@example.com");
    await page.locator("#radiosCount").fill("10");
    await page.locator("#deliveryAt").fill(pickerDate(1, 10, 30));
    await page.locator("#deliveryAt").press("Enter");
    await page.locator("#deliveryAddress").fill("Piazza Venezia, Roma");
    await page.getByRole("button", { name: "Invia richiesta" }).click();
    await expect(page.getByText("Richiesta inviata!")).toBeVisible();
    await expect(page.getByText("Richiesta ricevuta")).toBeVisible(); // the tracker is right there
    await expect(page.getByText(/Quando un rider sarà assegnato/)).toBeVisible();

    // ---- the admin takes the order, finds the guide's link and assigns the delivery ---------------
    const adminContext = await newUserContext(browser);
    const admin = await adminContext.newPage();
    await loginAsAdmin(admin);
    await admin.goto(`/?date=${isoDay(1)}&period=day`);
    await expect(rowOf(admin, guide)).toBeVisible();
    await rowOf(admin, guide).click();
    const drawer = admin.getByRole("dialog");
    await expect(drawer.getByText("Dettagli ordine")).toBeVisible();
    const trackUrl = await drawer.getByLabel("Link per la guida").inputValue();
    expect(trackUrl).toMatch(/\/track\/[0-9a-f]{32}$/);
    await drawer.getByRole("button", { name: "Chiudi", exact: true }).click();

    await admin.getByPlaceholder("Cerca guida, telefono, indirizzo…").fill(guide);
    await expect(admin.locator("tbody tr.ant-table-row")).toHaveCount(1);
    await rowOf(admin, guide).getByRole("button", { name: "Azioni ordine" }).click();
    await admin.getByRole("menuitem", { name: "Assegna consegna" }).click();
    await admin.getByRole("menuitem", { name: /Luca Rider/ }).click();
    await expect(rowOf(admin, guide).getByText("Consegna assegnata")).toBeVisible();

    // ---- the guide opens their link: the rider, and how to reach them ---------------------------------
    await page.goto(trackUrl);
    await expect(page.getByRole("heading", { name: "Segui il tuo ordine" })).toBeVisible();
    await expect(page.getByText("Rider assegnato")).toBeVisible();
    await expect(page.getByText("Luca", { exact: true })).toBeVisible();
    await expect(page.getByText("Luca Rider")).toHaveCount(0); // first name only
    await expect(page.getByRole("link", { name: /Chiama/ })).toHaveAttribute("href", "tel:+393331111111");
    await expect(page.getByRole("link", { name: /Scrivi su WhatsApp/ })).toHaveAttribute("href", /^https:\/\/wa\.me\/393331111111\?text=/);
    await expect(page.getByText("Dove si trova")).toHaveCount(0); // not on the way yet

    // ---- the rider shares their position and starts the delivery -----------------------------------------
    const riderContext = await newUserContext(browser, {
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 41.9028, longitude: 12.4964 },
      permissions: ["geolocation"],
    });
    const rider = await riderContext.newPage();
    await login(rider, ACCOUNTS.rider1);
    await expect(jobCard(rider, guide)).toBeVisible();
    await rider.getByRole("switch", { name: "Condividi la mia posizione con la guida" }).click();
    await jobCard(rider, guide).getByRole("button", { name: "Avvia consegna" }).click();
    await expect(rider.getByText("Consegna avviata")).toBeVisible();
    await expect(rider.getByText("Posizione condivisa")).toBeVisible({ timeout: 30_000 });

    // ---- the guide sees the order on its way and where the rider is ----------------------------------------
    await page.reload();
    await expect(page.getByText("Radio in consegna")).toBeVisible();
    await expect(page.getByText("In arrivo")).toBeVisible();
    await expect(page.getByText("Dove si trova")).toBeVisible();
    await expect(page.locator('iframe[title="Posizione del rider sulla mappa"]')).toBeVisible();
    await expect(page.getByText(/Posizione aggiornata/)).toBeVisible();

    // ---- delivered: the position goes away and the rider is no longer shown -----------------------------------
    await jobCard(rider, guide).getByRole("button", { name: "Consegna completata" }).click();
    await expect(rowOf(admin, guide).getByText("Attesa ritiro")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Radio consegnate")).toBeVisible();
    await expect(page.locator('iframe[title="Posizione del rider sulla mappa"]')).toHaveCount(0);
    await expect(page.getByText("Il tuo rider")).toHaveCount(0);

    // ---- a replaced link stops the old one -----------------------------------------------------------------------
    await rowOf(admin, guide).click();
    await admin.getByRole("dialog").getByRole("button", { name: "Nuovo link" }).click();
    await admin.getByRole("button", { name: "Crea nuovo link", exact: true }).click();
    await expect(admin.getByText(/Nuovo link creato/)).toBeVisible();
    await page.reload();
    await expect(page.getByText("Link non valido")).toBeVisible();

    await riderContext.close();
    await adminContext.close();
  });

  test("an unknown link says so", async ({ page }) => {
    await page.goto(`/track/${"0".repeat(32)}`);
    await expect(page.getByText("Link non valido")).toBeVisible();
  });
});
