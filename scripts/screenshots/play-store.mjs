// Makes the Google Play listing graphics from the app and the demo data (no database needed).
//
//   node scripts/screenshots/play-store.mjs            # Italian + English: phone pictures + feature graphic
//   node scripts/screenshots/play-store.mjs it         # only Italian
//   RAW_ONLY=1 node scripts/screenshots/play-store.mjs # only the plain app screenshots (to check them)
//   MOBILE_DIR=~/mobile-shots node scripts/screenshots/play-store.mjs   # use real screenshots of the mobile app
//   PLAY_PHONE=rider,ordersPhone,myShifts node scripts/screenshots/play-store.mjs   # pick the phone pictures
//   PLAY_TABLET=orders,week node scripts/screenshots/play-store.mjs                 # also make tablet pictures
//
// Output (default dist-play/<lang>/):
//   phone/                1080 x 1920   (9:16)  2-8 screenshots
//   tablet-7/ tablet-10/  1920 x 1080 / 2560 x 1440 (16:9)  only with PLAY_TABLET
//   feature-graphic.png   1024 x 500
//   alt-text.md           an alt text (max 140 characters) for every picture, for the Play Console
//
// Google Play only accepts pictures that show what the Android app really does ("Screenshots must
// demonstrate the actual in-app experience", "false or misleading ... screenshots" are not allowed).
// The captures here are the web app in a phone-size window with invented demo data, so:
//   - the default set is only what the mobile app also has (rider deliveries, orders, radio channels);
//   - guide pages in the browser (tracking, booking) are not used, and nothing about the mobile app
//     is shown that it does not have yet (shifts stay opt-in with PLAY_PHONE);
//   - tablet pictures are off by default: tablet shots are optional, and they would say the app
//     supports tablets. They are plain app screens with no text, as Google asks for large screens;
//   - for the store, replace the captures with real screenshots of the mobile app (MOBILE_DIR):
//     name the files like the pictures (rider.png, ordersPhone.png, channels.png, myShifts.png;
//     tablets: orders.png, week.png, timeline.png, autofill.png, pickups.png, dashboardTablet.png),
//     optionally in a folder per language (MOBILE_DIR/it/rider.png). A file found there replaces the
//     web capture of the same name; the layout and the headlines stay.
// Demo data has no real phone numbers, addresses of businesses or people.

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
const MOBILE_DIR = process.env.MOBILE_DIR ? resolve(process.env.MOBILE_DIR.replace(/^~/, process.env.HOME ?? "~")) : null;
/** A real screenshot of the mobile app for this picture, if one was provided. */
const mobileShot = (lang, key) =>
  MOBILE_DIR ? [join(MOBILE_DIR, lang, `${key}.png`), join(MOBILE_DIR, `${key}.png`)].find((f) => existsSync(f)) : undefined;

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

/** Headlines on the phone pictures and the feature graphic: a short spoken line and one plain sentence. */
const TEXT = {
  it: {
    rider: ["Il rider sa già dove andare", "Le consegne e i ritiri di oggi, nel telefono."],
    ordersPhone: ["Crea. Assegna. Segui.", "Un ordine, una schermata, niente fogli di calcolo."],
    channels: ["Due gruppi sullo stesso canale? No.", "L'app ti avvisa prima che succeda."],
    myShifts: ["I turni, finalmente chiari", "Dici quando ci sei, vedi quando lavori."],
    feature: ["Consegne e ritiri. Finalmente in ordine.", "Per chi gestisce attrezzature per guide turistiche"],
  },
  en: {
    rider: ["Riders already know where to go", "Today's deliveries and pickups, on the phone."],
    ordersPhone: ["Create. Assign. Follow.", "One order, one screen, no spreadsheets."],
    channels: ["Two groups on the same channel? No.", "The app warns you before it happens."],
    myShifts: ["Shifts, finally clear", "Say when you're free, see when you work."],
    feature: ["Deliveries and pickups. Finally in order.", "For anyone who manages equipment for tour guides"],
  },
};

/** Alt text for the Play Console (140 characters at most), per picture. */
const ALT = {
  it: {
    rider: "L'elenco delle consegne e dei ritiri assegnati al rider per oggi, con indirizzo, orario e pulsante per iniziare.",
    ordersPhone: "La schermata Ordini dell'amministratore: i numeri della giornata e l'avviso sui ritiri da pianificare.",
    channels: "Il nuovo ordine con l'avviso che il canale radio scelto è già occupato da un altro gruppo in quegli orari.",
    myShifts: "I turni del rider per la settimana, con le fasce in cui ha dato la disponibilità.",
    feature: "Il logo echobox con due schermate dell'app: le consegne del rider e gli ordini dell'amministratore.",
    orders: "La schermata Ordini su tablet, con l'elenco di consegne e ritiri della giornata.",
    week: "La pianificazione settimanale dei turni dei rider su tablet.",
    timeline: "Quanti rider sono in turno ora per ora, su tablet.",
    autofill: "La finestra per riempire i turni in automatico dalle disponibilità, su tablet.",
    pickups: "L'elenco dei ritiri da pianificare o in ritardo, su tablet.",
    dashboardTablet: "La dashboard mensile con incassi, ordini e consigli, su tablet.",
  },
  en: {
    rider: "The rider's list of today's assigned deliveries and pickups, with address, time and a button to start.",
    ordersPhone: "The administrator's Orders screen: the day's numbers and the warning about pickups still to plan.",
    channels: "The new order form warning that the chosen radio channel is already taken by another group at that time.",
    myShifts: "The rider's shifts for the week, with the time slots they marked as available.",
    feature: "The echobox logo with two app screens: the rider's deliveries and the administrator's orders.",
    orders: "The Orders screen on a tablet, with the day's deliveries and pickups.",
    week: "The weekly shift planner for riders on a tablet.",
    timeline: "How many riders are on shift hour by hour, on a tablet.",
    autofill: "The window that fills shifts automatically from availability, on a tablet.",
    pickups: "The list of pickups still to plan or running late, on a tablet.",
    dashboardTablet: "The monthly dashboard with revenue, orders and advice, on a tablet.",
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
  // tablet (off by default, see the header)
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
    key: "dashboardTablet", dev: "tablet", as: ADMIN, path: "/dashboard",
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

// Which pictures go in which set, in this order. Only what the mobile app also has is on by default.
const list = (env, fallback) => (env === undefined ? fallback : env.split(",").map((k) => k.trim()).filter(Boolean));
const SETS = {
  phone: list(process.env.PLAY_PHONE, ["rider", "ordersPhone", "channels"]),
  tablet: list(process.env.PLAY_TABLET, []),
};
for (const [dev, keys] of Object.entries(SETS)) {
  for (const k of keys) if (!screens.some((x) => x.key === k && x.dev === dev)) throw new Error(`Unknown ${dev} picture "${k}"`);
}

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
    if (!RAW_ONLY && !SETS[s.dev].includes(s.key) && !["rider", "ordersPhone"].includes(s.key)) continue; // only what the pictures need
    const real = mobileShot(lang, s.key);
    if (real) {
      done[s.key] = real;
      console.log(`  ✓ ${lang} ${s.key} (mobile app capture)`);
      continue;
    }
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
// The app screen fills most of each phone picture, straight and cropped only at its bottom edge,
// under a short headline on brand blue (well under 20% of the picture, as Google asks). No device
// frames or bezels: Google lists "device imagery" among the things to avoid.

const BLUE = "#1d5fa8";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const dataUri = (file, type = "image/png") => `data:${type};base64,${readFileSync(file).toString("base64")}`;

const CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:100%;height:100%;overflow:hidden;font-family:"Inter","Inter Variable",-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.canvas{position:relative;overflow:hidden;background:${BLUE};color:#fff}
.copy{position:absolute}
h1{font-weight:900;letter-spacing:-.03em;line-height:1.05;text-wrap:balance}
.sub{color:#d6e8fb;font-weight:500;line-height:1.35;text-wrap:pretty}
.dev{position:absolute;overflow:hidden;background:#fff;box-shadow:0 8px 28px rgba(8,28,52,.35)}
.dev img{width:100%;display:block}
`;

// The screen starts just under the headline, whatever the number of lines.
const place = (gap) => `<script>
const c = document.getElementById("c").getBoundingClientRect();
document.getElementById("d").style.top = Math.round(c.bottom + ${gap}) + "px";
</script>`;

/** Phone picture, laid out in 540 x 960 CSS pixels (shown at 2x = 1080 x 1920). */
function phoneHtml(img, [title]) {
  const body = `
    <div class="canvas" style="width:540px;height:960px">
      <div class="copy" id="c" style="left:30px;right:30px;top:34px"><h1 style="font-size:34px">${esc(title)}</h1></div>
      <div class="dev" id="d" style="left:30px;width:480px;border-radius:26px 26px 0 0"><img src="${dataUri(img)}"></div>
    </div>${place(24)}`;
  return `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`;
}

/** Tablet picture: just the app screen, no text (Google: "Exclude additional text that is not part of your core app experience"), 1280 x 720 CSS pixels. */
function tabletHtml(img) {
  return `<!doctype html><meta charset="utf-8"><style>${CSS}.t{width:1280px;height:720px;overflow:hidden;background:#fff}.t img{width:100%;height:100%;object-fit:cover;object-position:top;display:block}</style><div class="t"><img src="${dataUri(img)}"></div>`;
}

/** Feature graphic, 1024 x 500: the logo and one line on the left, two app screens on the right (no device frames). */
function featureHtml(img1, img2, [title, sub]) {
  const logo = dataUri(join(root, "public/brand/echobox-logo-on-dark.svg"), "image/svg+xml");
  const body = `
    <div class="canvas" style="width:1024px;height:500px">
      <div class="copy" style="left:48px;top:84px;width:340px">
        <img src="${logo}" style="width:170px;display:block">
        <h1 style="font-size:31px;margin-top:30px">${esc(title)}</h1>
        <p class="sub" style="font-size:15px;margin-top:14px">${esc(sub)}</p>
      </div>
      <div class="dev" style="left:470px;top:62px;width:232px;border-radius:18px"><img src="${dataUri(img1)}"></div>
      <div class="dev" style="left:728px;top:136px;width:232px;border-radius:18px 18px 0 0"><img src="${dataUri(img2)}"></div>
    </div>`;
  return `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`;
}

/** Alt text file for the Play Console; warns about anything over the 140 characters it accepts. */
function writeAlt(out, lang, files) {
  const lines = [`# Alt text (${lang})`, "", "One line per picture, to paste in the Play Console (140 characters at most).", ""];
  for (const [file, key] of files) {
    const text = ALT[lang][key];
    if (!text || text.length > 140) console.warn(`  ! alt text for ${key} (${lang}) is ${text ? text.length : 0} characters`);
    lines.push(`- \`${file}\`: ${text}`);
  }
  writeFileSync(join(out, "alt-text.md"), lines.join("\n") + "\n");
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
      const t = TEXT[lang];
      const alt = [];
      mkdirSync(join(out, "phone"), { recursive: true });

      let n = 0;
      for (const key of SETS.phone.filter((k) => raw[k])) {
        n++;
        const name = `${String(n).padStart(2, "0")}-${key}.png`;
        await render(browser, phoneHtml(raw[key], t[key]), { width: 540, height: 960 }, 2, join(out, "phone", name));
        alt.push([`phone/${name}`, key]);
      }
      n = 0;
      for (const key of SETS.tablet.filter((k) => raw[k])) {
        n++;
        for (const d of ["tablet-7", "tablet-10"]) mkdirSync(join(out, d), { recursive: true });
        const html = tabletHtml(raw[key]);
        const name = `${String(n).padStart(2, "0")}-${key}.png`;
        await render(browser, html, { width: 1280, height: 720 }, 1.5, join(out, "tablet-7", name));
        await render(browser, html, { width: 1280, height: 720 }, 2, join(out, "tablet-10", name));
        alt.push([`tablet-7/${name} and tablet-10/${name}`, key]);
      }
      if (raw.rider && raw.ordersPhone) {
        await render(browser, featureHtml(raw.rider, raw.ordersPhone, t.feature), { width: 1024, height: 500 }, 1, join(out, "feature-graphic.png"));
        alt.push(["feature-graphic.png", "feature"]);
      }
      writeAlt(out, lang, alt);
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
