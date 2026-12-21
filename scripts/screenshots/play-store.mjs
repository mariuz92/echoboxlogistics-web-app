// Makes the Google Play listing graphics from the real app and the demo data (no database needed).
//
//   node scripts/screenshots/play-store.mjs            # Italian + English, all sizes
//   node scripts/screenshots/play-store.mjs it         # only Italian
//   RAW_ONLY=1 node scripts/screenshots/play-store.mjs # only the plain app screenshots (to check them)
//
// Output (default dist-play/<lang>/):
//   phone/          1080 x 1920   (9:16)  2-8 screenshots
//   tablet-7/       1920 x 1080   (16:9)  up to 8
//   tablet-10/      2560 x 1440   (16:9)  up to 8
//   feature-graphic.png  1024 x 500
//
// Each picture is a screenshot of the app in a device frame, with a short headline and a background
// in the flat brand colour. The app screens are the web app in a phone or
// tablet window: if the store app looks different, take the same pictures from it and keep this layout.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "@playwright/test";
import { buildDemo, rome } from "./demo-data.mjs";
import { DEMO_SUPABASE_URL, installDemoBackend } from "./demo-backend.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(process.env.PLAY_OUT ?? join(root, "dist-play"));
const TMP = join(OUT, ".raw");
const PORT = Number(process.env.SCREENSHOT_PORT ?? 5199);
const BASE = process.env.SCREENSHOT_BASE ?? `http://localhost:${PORT}`;
const langs = (process.argv[2] ?? "it,en").split(",").map((l) => l.trim()).filter(Boolean);
const RAW_ONLY = Boolean(process.env.RAW_ONLY);

function demoNow() {
  if (process.env.DEMO_NOW) return new Date(process.env.DEMO_NOW);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  return rome(+p.year, +p.month, +p.day, 10, 25);
}
const now = demoNow();
const dbs = { it: buildDemo(now, "it"), en: buildDemo(now, "en") };
const ADMIN = dbs.it.profiles.find((p) => p.full_name === "Giulia Ferri").id;
const RIDER = dbs.it.profiles.find((p) => p.full_name === "Luca Bianchi").id;
const dialog = (page) => page.getByRole("dialog").first();

const phoneCtx = { ...devices["iPhone 13"], viewport: { width: 390, height: 720 }, deviceScaleFactor: 3 };
const tabletCtx = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };

// Labels of the app that the shots click on, per language.
const L = {
  it: { day: "Giornata", next: "Giorno successivo", week: "Tutta la settimana", show: "Mostra", autofill: "Riempi in automatico", newOrder: "Nuovo ordine", occupied: /occupato da/, delivery: "Consegna", prev: "Mese precedente", brief: "In breve", name: /Mario Rossi/, email: /esempio/, qty: /Es\. 25/ },
  en: { day: "Day", next: "Next day", week: "Whole week", show: "Show", autofill: "Auto-fill", newOrder: "New order", occupied: /is occupied by/, delivery: "Delivery", prev: "Previous month", brief: "In short", name: /John Smith/, email: /example/, qty: /E\.g\. 25/ },
};

/** Headlines: a short spoken line and one plain sentence under it. */
const TEXT = {
  it: {
    rider: ["Il rider sa già dove andare", "Le consegne e i ritiri di oggi, nel telefono."],
    ordersPhone: ["Crea. Assegna. Segui.", "Un ordine, una schermata, niente fogli Excel."],
    tracking: ["La guida non deve più chiamare", "Con un link vede a che punto è la consegna."],
    channels: ["Due gruppi sullo stesso canale? No.", "L'app ti avvisa prima che succeda."],
    myShifts: ["I turni, finalmente chiari", "Dici quando ci sei, vedi quando lavori."],
    booking: ["La guida prenota da sola", "Compila il modulo e l'ordine arriva nell'app."],
    orders: ["Tutta la giornata in una schermata", "Consegne, ritiri e canali, sempre aggiornati."],
    week: ["La settimana dei rider, pianificata", "Disponibilità, turni e bozze: pubblichi quando sei pronto."],
    timeline: ["Quanti rider hai, ora per ora", "Se manca qualcuno lo vedi subito."],
    autofill: ["I turni si compilano in un attimo", "Una proposta dalle disponibilità: controlli e confermi."],
    pickups: ["Nessun ritiro dimenticato", "Restano lì finché qualcuno non li completa."],
    dashboard: ["Com'è andato il mese?", "Incassi, ordini e cosa migliorare, in chiaro."],
    feature: ["Consegne, ritiri e turni. Finalmente in ordine.", "Per chi gestisce attrezzature per guide turistiche"],
  },
  en: {
    rider: ["Riders already know where to go", "Today's deliveries and pickups, on the phone."],
    ordersPhone: ["Create. Assign. Follow.", "One order, one screen, no spreadsheets."],
    tracking: ["Guides no longer have to call", "One link shows them where the delivery is."],
    channels: ["Two groups on the same channel? No.", "The app warns you before it happens."],
    myShifts: ["Shifts, finally clear", "Say when you're free, see when you work."],
    booking: ["Guides book by themselves", "They fill in the form and the order lands in the app."],
    orders: ["The whole day on one screen", "Deliveries, pickups and channels, always up to date."],
    week: ["The riders' week, planned", "Availability, shifts and drafts: publish when you're ready."],
    timeline: ["How many riders, hour by hour", "If someone is missing, you see it at once."],
    autofill: ["Shifts fill in a moment", "A proposal from availability: you check and confirm."],
    pickups: ["No pickup forgotten", "They stay there until someone completes them."],
    dashboard: ["How did the month go?", "Revenue, orders and what to improve, in plain view."],
    feature: ["Deliveries, pickups and shifts. Finally in order.", "For anyone who manages equipment for tour guides"],
  },
};

// --- the app screens ------------------------------------------------------------

const settle = async (page, ms = 700) => {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

/** key, device, user, path, and what to do before the picture is taken. */
const screens = [
  // phone
  { key: "rider", dev: "phone", as: RIDER, path: "/", prepare: (p) => p.getByText("Alessandro Greco").first().waitFor() },
  { key: "ordersPhone", dev: "phone", as: ADMIN, path: "/", prepare: async (p) => { await p.getByText("Alessandro Greco").first().waitFor(); await p.evaluate(() => window.scrollTo(0, 0)); } },
  { key: "tracking", dev: "phone", as: null, path: `/track/${dbs.it.trackingToken}`, prepare: async (p) => { await p.getByText("Luca", { exact: true }).first().waitFor(); await p.evaluate(() => { document.body.style.zoom = "0.8"; }); } },
  {
    key: "channels", dev: "phone", as: ADMIN, path: "/",
    prepare: async (page, lang) => {
      await page.getByRole("button", { name: L[lang].newOrder }).click();
      const drawer = dialog(page);
      await drawer.locator("#guide_name").fill("Marta Rinaldi");
      await drawer.locator("#radios_count").fill("24");
      await drawer.locator("#delivery_address").fill("Piazza Navona, Roma");
      await drawer.locator("#radio_channel").fill("4");
      await drawer.getByText(L[lang].occupied).waitFor();
      await drawer.getByText(L[lang].occupied).scrollIntoViewIfNeeded();
      await page.mouse.wheel(0, 200);
    },
  },
  { key: "myShifts", dev: "phone", as: RIDER, path: "/my-shifts", prepare: (p) => p.getByText(/Turni assegnati|Assigned shifts|shifts/i).first().waitFor() },
  {
    key: "booking", dev: "phone", as: null, path: `/book/${dbs.it.tenant.slug}`,
    prepare: async (page, lang) => {
      await page.locator("input:visible").first().waitFor();
      await page.getByPlaceholder(L[lang].name).fill("Chiara Lombardi");
      await page.getByPlaceholder(/333 1234567/).fill("328 415 7720");
      await page.getByPlaceholder(L[lang].email).fill("chiara.l@guidaroma.example");
      await page.getByPlaceholder(L[lang].qty).fill("25");
      await page.locator("body").click({ position: { x: 5, y: 5 } });
    },
  },
  // tablet (and the web)
  { key: "orders", dev: "tablet", as: ADMIN, path: "/", prepare: (p) => p.getByText("Alessandro Greco").first().waitFor() },
  { key: "week", dev: "tablet", as: ADMIN, path: "/shifts", prepare: (p) => p.getByText("Luca Bianchi").first().waitFor() },
  {
    key: "timeline", dev: "tablet", as: ADMIN, path: "/shifts",
    prepare: async (page, lang) => {
      await page.getByRole("tab", { name: L[lang].day }).click();
      await page.getByRole("button", { name: L[lang].autofill }).waitFor();
      for (let i = 0; i < 3; i++) await page.getByRole("button", { name: L[lang].next }).click();
      await page.waitForTimeout(500);
    },
  },
  {
    key: "autofill", dev: "tablet", as: ADMIN, path: "/shifts",
    prepare: async (page, lang) => {
      await page.getByRole("tab", { name: L[lang].day }).click();
      await page.getByRole("button", { name: L[lang].autofill }).click();
      await dialog(page).waitFor();
      await dialog(page).getByText(L[lang].week, { exact: true }).click();
      await page.waitForTimeout(700);
    },
  },
  {
    key: "dashboardTablet", dev: "tablet", as: ADMIN, path: "/dashboard", head: "dashboard",
    prepare: async (page, lang) => {
      await page.locator(".recharts-surface").first().waitFor();
      await page.getByRole("button", { name: L[lang].prev }).first().click();
      await page.locator(".ant-card", { hasText: L[lang].brief }).first().waitFor();
      await page.waitForTimeout(1000);
    },
  },
  {
    key: "pickups", dev: "tablet", as: ADMIN, path: "/",
    prepare: async (page, lang) => {
      await page.getByRole("button", { name: L[lang].show }).click();
      await dialog(page).waitFor();
      await page.waitForTimeout(800);
    },
  },
];

// Which pictures go in which set, in this order.
const SETS = {
  phone: ["rider", "ordersPhone", "tracking", "channels", "myShifts", "booking"],
  tablet: ["orders", "week", "timeline", "autofill", "pickups", "dashboardTablet"],
};

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Vite dev server did not start");
}

async function captureRaw(browser, lang) {
  const done = {};
  for (const s of screens) {
    const base = s.dev === "phone" ? phoneCtx : tabletCtx;
    const context = await browser.newContext({ ...base, locale: lang === "en" ? "en-GB" : "it-IT", timezoneId: "Europe/Rome", reducedMotion: "reduce" });
    await context.addInitScript((l) => { try { localStorage.setItem("echobox-app-lang", l); } catch { /* ignore */ } }, lang);
    const page = await context.newPage();
    page.on("pageerror", (e) => console.warn(`[${s.key}] page error:`, e.message));
    await page.clock.setFixedTime(now);
    await installDemoBackend(page, dbs[lang], { asUserId: s.as });
    await page.goto(BASE + s.path, { waitUntil: "load" });
    await settle(page, 300);
    try {
      await s.prepare(page, lang);
      await settle(page, 700);
      const file = join(TMP, `${lang}-${s.key}.png`);
      await page.screenshot({ path: file, animations: "disabled" });
      done[s.key] = file;
      console.log(`  ✓ ${lang} ${s.key}`);
    } catch (err) {
      console.warn(`  ✗ ${lang} ${s.key}: ${err.message.split("\n")[0]}`);
      await page.screenshot({ path: join(TMP, `${lang}-${s.key}-FAILED.png`) }).catch(() => {});
    }
    await context.close();
  }
  return done;
}

// --- the layout -------------------------------------------------------------------

const BRAND = { navy: "#172423", wave: "#bcd9f5", coral: "#ef6f61" };

// Three flat brand colours, used in turn. No gradients, no glow.
const THEMES = {
  navy: { bg: BRAND.navy, title: "#ffffff", sub: BRAND.wave, circle: "#223532", shadow: "0 0 0 1px rgba(255,255,255,.16)" },
  wave: { bg: BRAND.wave, title: BRAND.navy, sub: "#2f4a52", circle: "#d9e9f9", shadow: "0 0 0 1px rgba(23,36,35,.25),0 22px 44px rgba(23,36,35,.22)" },
  coral: { bg: BRAND.coral, title: BRAND.navy, sub: "rgba(23,36,35,.82)", circle: "#f4897d", shadow: "0 0 0 1px rgba(23,36,35,.3),0 22px 44px rgba(23,36,35,.25)" },
};
const ORDER = ["navy", "wave", "navy", "coral", "wave", "navy"];
const themeAt = (i) => THEMES[ORDER[i % ORDER.length]];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const dataUri = (file, type = "image/png") => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const MARK = dataUri(join(root, "public/brand/echobox-mark-square.svg"), "image/svg+xml");

const CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:100%;height:100%;overflow:hidden;font-family:"Inter","Inter Variable",-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.canvas{position:relative;overflow:hidden}
.disc{position:absolute;border-radius:50%}
.mark{position:absolute;display:block}
.copy{position:absolute}
h1{font-weight:800;letter-spacing:-.025em;line-height:1.06;text-wrap:pretty}
.sub{font-weight:500;line-height:1.35;text-wrap:pretty}
.frame{position:absolute;background:#0a0f0e}
.frame .screen{width:100%;display:block;background:#fff}
.frame.phone{border-radius:46px;padding:10px}
.frame.phone .screen{border-radius:37px 37px 0 0}
.frame.tablet{border-radius:24px;padding:9px}
.frame.tablet .screen{border-radius:16px 16px 0 0}
`;

/** Phone picture, laid out in 540 x 960 CSS pixels (shown at 2x = 1080 x 1920). */
function phoneHtml(img, [title, sub], i) {
  const W = 540, H = 960, t = themeAt(i);
  const body = `
    <div class="canvas" style="width:${W}px;height:${H}px;background:${t.bg}">
      <div class="disc" style="background:${t.circle};width:600px;height:600px;left:170px;top:330px"></div>
      <img class="mark" src="${MARK}" style="left:40px;top:40px;width:38px;height:38px;border-radius:9px">
      <div class="copy" style="left:40px;right:40px;top:104px">
        <h1 style="font-size:46px;color:${t.title}">${esc(title)}</h1>
        <p class="sub" style="font-size:20px;margin-top:14px;color:${t.sub}">${esc(sub)}</p>
      </div>
      <div class="frame phone" style="left:50%;transform:translateX(-50%);top:322px;width:420px;box-shadow:${t.shadow}">
        <img class="screen" src="${dataUri(img)}">
      </div>
    </div>`;
  return `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`;
}

/** Tablet picture, laid out in 1280 x 720 CSS pixels (2x = 2560 x 1440, 1.5x = 1920 x 1080). */
function tabletHtml(img, [title, sub], i) {
  const W = 1280, H = 720, t = themeAt(i);
  const body = `
    <div class="canvas" style="width:${W}px;height:${H}px;background:${t.bg}">
      <div class="disc" style="background:${t.circle};width:560px;height:560px;left:-170px;top:250px"></div>
      <img class="mark" src="${MARK}" style="left:60px;top:48px;width:40px;height:40px;border-radius:10px">
      <div class="copy" style="left:60px;right:60px;top:106px">
        <h1 style="font-size:46px;color:${t.title}">${esc(title)}</h1>
        <p class="sub" style="font-size:21px;margin-top:10px;color:${t.sub}">${esc(sub)}</p>
      </div>
      <div class="frame tablet" style="left:228px;top:226px;width:992px;box-shadow:${t.shadow}">
        <img class="screen" src="${dataUri(img)}">
      </div>
    </div>`;
  return `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`;
}

/** Feature graphic, 1024 x 500: the logo, one line, the app on a tablet and a phone. */
function featureHtml(phoneImg, tabletImg, [title, sub]) {
  const W = 1024, H = 500, t = THEMES.navy;
  const logo = dataUri(join(root, "public/brand/echobox-logo-on-dark.svg"), "image/svg+xml");
  const body = `
    <div class="canvas" style="width:${W}px;height:${H}px;background:${t.bg}">
      <div class="disc" style="background:${t.circle};width:520px;height:520px;left:560px;top:90px"></div>
      <div class="copy" style="left:56px;top:68px;width:430px">
        <img src="${logo}" style="width:200px;display:block">
        <h1 style="font-size:36px;margin-top:38px;color:${t.title}">${esc(title)}</h1>
        <p class="sub" style="font-size:17px;margin-top:14px;color:${t.sub}">${esc(sub)}</p>
      </div>
      <div class="frame tablet" style="left:500px;top:120px;width:420px;border-radius:18px;padding:6px;box-shadow:${t.shadow}">
        <img class="screen" src="${dataUri(tabletImg)}" style="border-radius:12px 12px 0 0">
      </div>
      <div class="frame phone" style="left:800px;top:180px;width:170px;border-radius:26px;padding:6px;box-shadow:0 0 0 1px rgba(255,255,255,.16),0 0 0 8px ${t.circle}">
        <img class="screen" src="${dataUri(phoneImg)}" style="border-radius:20px 20px 0 0">
      </div>
    </div>`;
  return `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`;
}

async function render(browser, html, size, dsf, file) {
  const htmlFile = file.replace(/\.png$/, ".html");
  writeFileSync(htmlFile, html);
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: dsf });
  const p = await ctx.newPage();
  await p.goto(`file://${htmlFile}`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(250);
  await p.screenshot({ path: file, type: "png" });
  await ctx.close();
  rmSync(htmlFile, { force: true });
}

async function main() {
  mkdirSync(TMP, { recursive: true });
  const vite = process.env.SCREENSHOT_BASE ? null : spawn("npx", ["vite", "--port", String(PORT), "--strictPort"], {
    cwd: root,
    env: { ...process.env, VITE_SUPABASE_URL: DEMO_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: "demo-anon-key", VITE_GOOGLE_MAPS_API_KEY: "", VITE_PUBLIC_BOOKING_SLUG: dbs.it.tenant.slug },
    stdio: "ignore",
  });
  try {
    await waitForServer();
    const executablePath = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
    const browser = await chromium.launch(executablePath ? { executablePath } : {});
    for (const lang of langs) {
      console.log(`Capturing the app (${lang})…`);
      const raw = await captureRaw(browser, lang);
      if (RAW_ONLY) continue;
      const out = join(OUT, lang);
      for (const d of ["phone", "tablet-7", "tablet-10"]) mkdirSync(join(out, d), { recursive: true });
      const t = TEXT[lang];

      let n = 0;
      for (const key of SETS.phone.filter((k) => raw[k])) {
        n++;
        await render(browser, phoneHtml(raw[key], t[key], n - 1), { width: 540, height: 960 }, 2, join(out, "phone", `${String(n).padStart(2, "0")}-${key}.png`));
      }
      n = 0;
      for (const key of SETS.tablet.filter((k) => raw[k])) {
        n++;
        const head = screens.find((s) => s.key === key).head ?? key;
        const html = tabletHtml(raw[key], t[head], n - 1);
        const name = `${String(n).padStart(2, "0")}-${key}.png`;
        await render(browser, html, { width: 1280, height: 720 }, 1.5, join(out, "tablet-7", name));
        await render(browser, html, { width: 1280, height: 720 }, 2, join(out, "tablet-10", name));
      }
      if (raw.rider && raw.orders) {
        await render(browser, featureHtml(raw.rider, raw.orders, t.feature), { width: 1024, height: 500 }, 1, join(out, "feature-graphic.png"));
      }
      console.log(`✓ ${lang}: ${out}`);
    }
    await browser.close();
  } finally {
    vite?.kill("SIGTERM");
    if (!RAW_ONLY) rmSync(TMP, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
