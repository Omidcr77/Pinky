import fs from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

const appUrl = process.env.PINKI_APP_URL || "http://localhost:5173";
const apiUrl = process.env.PINKI_API_URL || "http://localhost:4000";
const outDir = path.resolve("qa-screenshots");
const browserCandidates = [
  process.env.PINKI_BROWSER,
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"
].filter(Boolean);

const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 900, height: 720 },
  { name: "phone", width: 390, height: 844 }
];

async function api(pathname, body) {
  const response = await fetch(`${apiUrl}${pathname}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`${pathname}: ${response.status} ${await response.text()}`);
  return response.json();
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  const executablePath = await findBrowser();

  const browser = await puppeteer.launch({ headless: true, executablePath });
  try {
    for (const viewport of viewports) {
      const created = await api("/api/games/create-ai", { name: `QA ${viewport.name}` });
      const started = await api(`/api/games/${created.game.id}/start`, { playerId: created.player.id });
      const game = started.game;
      const player = game.viewer || created.player;
      const page = await browser.newPage();
      page.on("console", (message) => console.log(`[${viewport.name}] console ${message.type()}: ${message.text()}`));
      page.on("pageerror", (error) => console.log(`[${viewport.name}] pageerror: ${error.message}`));
      await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
      await page.evaluateOnNewDocument(({ game, player }) => {
        localStorage.setItem("pinki.gameId", game.id);
        localStorage.setItem("pinki.code", game.code);
        localStorage.setItem("pinki.playerId", player.id);
        localStorage.setItem("pinki.playerName", player.name);
      }, { game, player });
      await page.goto(appUrl, { waitUntil: "networkidle0" });
      try {
        await page.waitForSelector("main", { timeout: 15000 });
      } catch (error) {
        await page.screenshot({ path: path.join(outDir, `${viewport.name}-failed.png`), fullPage: false });
        const bodyText = await page.evaluate(() => document.body.innerText);
        await fs.writeFile(path.join(outDir, `${viewport.name}-failed.txt`), bodyText);
        throw error;
      }
      await page.screenshot({ path: path.join(outDir, `${viewport.name}.png`), fullPage: false });
      const metrics = await page.evaluate(() => ({
        viewport: { width: window.innerWidth, height: window.innerHeight },
        body: { width: document.body.scrollWidth, height: document.body.scrollHeight },
        overflowingX: document.body.scrollWidth > window.innerWidth,
        overflowingY: document.body.scrollHeight > window.innerHeight,
        buttons: [...document.querySelectorAll("button")].map((button) => {
          const rect = button.getBoundingClientRect();
          return { text: button.textContent.trim(), x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }).slice(0, 20)
      }));
      await fs.writeFile(path.join(outDir, `${viewport.name}.json`), JSON.stringify(metrics, null, 2));
      await page.close();
    }
  } finally {
    await browser.close();
  }

  console.log(`Saved screenshots to ${outDir}`);
}

async function findBrowser() {
  for (const candidate of browserCandidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
