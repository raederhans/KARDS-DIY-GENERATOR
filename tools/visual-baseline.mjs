import { createServer } from "vite";
import { chromium } from "playwright";
import { mkdir, writeFile, readFile } from "node:fs/promises";

const server = await createServer({ server: { host: "127.0.0.1", port: 5189 }, logLevel: "error" });
await server.listen();
const out = ".runtime/visual";
try {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector(".card-canvas");
    const rows = await page.evaluate(async (all) => {
      const catalog = await import("/src/devPreviewCatalog.ts");
      const { resolveDevPreviewSampleCard } = await import("/src/devPreviewState.ts");
      const { loadAssetPackFromUrl } = await import("/src/assetPack.ts");
      const { renderCard } = await import("/src/canvas/cardRenderer.ts");
      const { getCardFaceLayout } = await import("/src/canvas/layout.ts");
      const assets = await loadAssetPackFromUrl(catalog.DEV_PREVIEW_ASSET_PACK_URL);
      const image = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      };
      function surface(width = 500, height = 702) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        return canvas.getContext("2d", { willReadFrequently: true });
      }
      const textureImage = await image("/textures/ambientcg-paper001-960.png");
      await Promise.all([...document.fonts].map((font) => font.load()));
      await document.fonts.ready;
      const cases = [
        "t70",
        "24th_uan",
        "37mm_bofors_gun",
        "a26_invader",
        "i16_ishak",
        "cup_of_tea",
        "careless_talk",
        "washington_hq",
      ];
      const results = {};
      for (const sample of [...catalog.DEV_PREVIEW_REFERENCE_SAMPLES, ...catalog.DEV_PREVIEW_HQ_SAMPLES]) {
        if (!all && !cases.includes(sample.id)) continue;
        for (const language of ["zh", "en"]) {
          const card = await resolveDevPreviewSampleCard(
            sample,
            async (url) => (await fetch(url)).json(),
            async ({ sourceUrl, sourceRect: r }) => {
              const ctx = surface(r.width, r.height);
              ctx.drawImage(await image(sourceUrl), r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
              return ctx.canvas.toDataURL();
            },
            language,
          );
          const a = surface(),
            b = surface();
          b.drawImage(await image(sample.referenceUrls?.[language] ?? sample.referenceUrl), 0, 0, 500, 702);
          const t = card.appearance.texture;
          renderCard(a.canvas, card, card.artwork.dataUrl ? await image(card.artwork.dataUrl) : null, {
            assets,
            fonts: assets.fonts,
            language,
            textureImage,
            textureSeed: t.seed,
            textureIntensity: t.intensity,
            textureMottle: t.mottle,
            textureRandomness: t.randomness,
          });
          const layout = getCardFaceLayout(card.kind);
          if (b.getImageData(0, 0, 500, 702).data.every((v, i) => i % 4 === 3 || v < 5)) {
            results[sample.id + "." + language] = {};
            continue;
          }
          const zones = {
            title: layout.title ? [102, 14, 304, 75] : [25, 514, 450, 54],
            body: [36, 566, 428, 100],
            paper: [14, 570, 20, 90],
            frame: [2, 40, 9, 610],
          };
          for (const key of ["costBoard", "attackBoard", "defenseBoard", "hqDefenseBoard", "typeIcon"]) {
            const r = layout[key];
            if (r) zones[key] = [r.x, r.y, r.width, r.height];
          }
          // Mean absolute RGB channel error on a 0–255 scale. No art score.
          const row = (results[sample.id + "." + language] = {});
          for (const [key, rect] of Object.entries(zones)) {
            const x = a.getImageData(...rect).data,
              y = b.getImageData(...rect).data;
            let sum = 0;
            for (let i = 0; i < x.length; i++) if (i % 4 !== 3) sum += Math.abs(x[i] - y[i]);
            row[key] = +(sum / (x.length * 0.75)).toFixed(2);
          }
        }
      }
      if (Object.keys(results).length !== (all ? 148 : cases.length * 2)) throw Error("Incomplete visual sample set");
      return results;
    }, process.argv.includes("--all"));
    await mkdir(out, { recursive: true });
    console.log(
      "Empty references skipped:",
      Object.keys(rows).filter((id) => !Object.keys(rows[id]).length),
    );
    const report = { chromium: browser.version(), platform: process.platform, rows };
    await writeFile(out + "/report.json", JSON.stringify(report, null, 2) + "\n");
    const means = (data) =>
      Object.fromEntries(
        [...new Set(Object.values(data).flatMap(Object.keys))].map((key) => {
          const values = Object.values(data)
            .map((row) => row[key])
            .filter(Number.isFinite);
          return [key, +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)];
        }),
      );
    // English HQ fixtures were produced by this project's own generator.
    const independent = Object.fromEntries(
      Object.entries(rows).filter(([id, row]) => !id.endsWith("_hq.en") && Object.keys(row).length),
    );
    console.log(
      browser.version(),
      "rendered",
      Object.keys(rows).length,
      "external comparisons",
      Object.keys(independent).length,
      means(independent),
    );
    if (process.argv.includes("--compare")) {
      const baseline = JSON.parse(await readFile("tools/visual-baseline.json", "utf8"));
      if (baseline.chromium !== report.chromium || baseline.platform !== report.platform)
        console.warn("Different runtime, review font and browser drift.");
      for (const [id, row] of Object.entries(baseline.rows)) {
        for (const [zone, score] of Object.entries(row)) {
          if (!Number.isFinite(rows[id]?.[zone])) throw Error("Missing baseline region " + id + " " + zone);
          if (Math.abs(rows[id][zone] - score) > 1) console.warn("Review", id, zone, score, rows[id][zone]);
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
