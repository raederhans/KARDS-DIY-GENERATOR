#!/usr/bin/env node

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const host = "127.0.0.1";
const port = 5184;
const appUrl = `http://${host}:${port}`;
const outputRoot = path.resolve(".runtime/kards-editor-quality-smoke/latest");
const reportPath = path.join(outputRoot, "report.json");
const viteCliPath = path.resolve("node_modules/vite/bin/vite.js");
let activeReport = null;

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});

async function main() {
  await fs.mkdir(outputRoot, { recursive: true });
  const server = startDevServer();
  const report = {
    generatedAt: new Date().toISOString(),
    appUrl,
    scope: "Undo/Redo, appearance preset, diff explanation, keyboard contracts, and Canvas text alternative",
    ok: false,
    checks: [],
    errors: [],
  };
  activeReport = report;

  try {
    await waitForServer(server);
    await runBrowserChecks(report);
    report.ok = true;
  } catch (error) {
    report.errors.push(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    await stopDevServer(server);
    await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: report.ok, checks: report.checks.length, reportPath }, null, 2));
  }
}

function startDevServer() {
  const output = [];
  const child = spawn(
    process.execPath,
    [viteCliPath, "--host", host, "--port", String(port), "--strictPort"],
    {
      cwd: process.cwd(),
      env: { ...process.env, BROWSER: "none" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  return { child, output };
}

async function waitForServer(server) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(`Vite exited before startup.\n${server.output.join("")}`);
    }
    try {
      const response = await fetch(appUrl, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {
      // Startup polling is expected to fail until Vite is ready.
    }
    await delay(250);
  }
  throw new Error(`Vite did not become ready at ${appUrl}.\n${server.output.join("")}`);
}

async function runBrowserChecks(report) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => window.localStorage.clear());
    const page = await context.newPage();
    page.on("pageerror", (error) => report.errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") report.errors.push(`console: ${message.text()}`);
    });
    const response = await page.goto(appUrl, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) {
      throw new Error(`Editor navigation failed with HTTP ${response?.status() ?? "unknown"}`);
    }
    const title = page.locator('input[name="card-title"]');
    await title.waitFor({ state: "visible" });
    if ((await page.locator("html").getAttribute("lang")) !== "en") {
      await page.locator("button.language-toggle").click();
      await page.waitForFunction(() => document.documentElement.lang === "en");
    }

    const undo = page.locator('button[aria-keyshortcuts="Control+Z Meta+Z"]');
    const redo = page.locator('button[aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"]');
    const initialTitle = await title.inputValue();
    await assert(await undo.isDisabled(), "Undo starts disabled for a clean editor");
    await title.fill("Runtime history title");
    await assert(await undo.isEnabled(), "Editing enables Undo");
    await undo.click();
    await assert((await title.inputValue()) === initialTitle, "Undo restores the previous title");
    await redo.focus();
    await page.keyboard.press("Control+Shift+Z");
    await assert((await title.inputValue()) === "Runtime history title", "Keyboard Redo restores the edit");
    await page.keyboard.press("Shift+Tab");
    await assert(
      await undo.evaluate((element) => element === document.activeElement),
      "Keyboard navigation reaches Undo",
    );
    const focusStyle = await undo.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    await assert(
      focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth !== "0px",
      "History controls have a visible focus outline",
    );
    await page.keyboard.press("Control+Z");
    await assert((await title.inputValue()) === initialTitle, "Keyboard Undo works outside text fields");
    await redo.click();
    const textUndoPrevented = await title.evaluate((element) => {
      const event = new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      return !element.dispatchEvent(event);
    });
    await assert(!textUndoPrevented, "Text fields keep their native Undo keyboard behavior");

    await page.locator('select[name="appearance-preset"]').selectOption("clear-reading");
    await page.getByRole("button", { name: "Apply appearance preset" }).click();
    const textureIntensity = page.locator('input[name="card-texture-intensity"]');
    await assert((await textureIntensity.inputValue()) === "0.45", "Appearance preset updates serialized controls");
    await undo.click();
    await assert((await textureIntensity.inputValue()) === "1.1", "Appearance preset is one Undo step");
    await redo.click();

    const canvas = page.locator("canvas.card-canvas");
    await assert(
      (await canvas.getAttribute("aria-describedby")) === "card-preview-summary canvas-hint",
      "Canvas references its readable summary and input hint",
    );
    await assert(
      (await page.locator("#card-preview-summary").textContent())?.includes("Runtime history title"),
      "Canvas text alternative reflects current card content",
    );

    const appearanceTab = page.getByRole("tab", { name: "Appearance" });
    await appearanceTab.focus();
    await page.keyboard.press("ArrowRight");
    await assert(
      await page.getByRole("tab", { name: "Library" }).evaluate((element) => element === document.activeElement),
      "Workbench tabs move focus with ArrowRight",
    );

    await page.getByRole("tab", { name: "Reference" }).click();
    const comparisonImage = await canvas.screenshot({ type: "png" });
    await page.locator('input[name="reference-card-image"]').setInputFiles({
      name: "current-preview.png",
      mimeType: "image/png",
      buffer: comparisonImage,
    });
    await page.getByText("Channel threshold: 12").waitFor();
    await assert(await page.getByText("Review level").isVisible(), "Diff exposes a textual review level");
    await assert(await page.locator(".diff-locator[role=img]").isVisible(), "Diff exposes a locatable changed area");
    await assert(await page.locator(".is-single").isVisible(), "Single-card default");
    for (const width of [1440, 1120, 1024, 1280]) {
      await page.setViewportSize({width,height:768});
      const fits = await page.evaluate(() => {
        const bar = document.querySelector(".top-bar");
        const stage = document.querySelector(".stage-scroll");
        const card = document.querySelector(".card-canvas").getBoundingClientRect();
        return bar.scrollWidth<=bar.clientWidth && stage.scrollWidth<=stage.clientWidth+1 &&
          card.width>250 && card.bottom<window.innerHeight;
      });
      await assert(fits, "Editor fits " + width);
    }
    await page.screenshot({path:path.join(outputRoot,"workspace.png")});
    const box = await canvas.boundingBox();
    await canvas.click({position:{x:box.width*0.258,y:box.height*0.73}});
    await page.waitForFunction(() => document.activeElement?.name === "card-attack");
    await assert(true, "Scaled stat click focuses attack instead of cropping");
    await page.locator("#workbench-tab-appearance").click();
    const grade = page.locator('[name="art-grade"]');
    await grade.selectOption("2");
    await assert(await grade.inputValue()==="2","Tone-only edit survives normalization");
    await undo.click();
    await assert(await grade.inputValue()==="0","Undo restores original colors");
    await redo.click();
    const file = page.waitForEvent("download");
    await page.locator(".quick-tools").getByText("Save project").click();
    const project = JSON.parse(await fs.readFile(await (await file).path(),"utf8"));
    await assert(project.artTone?.saturation===-100,"Project embeds the grade");
    await page.locator(".quick-tools").getByText("New").click();
    await page.locator(".new-card button").filter({hasText:"HQ"}).click();
    await assert(await page.locator('[name="card-hq-defense"]').isVisible(),"New HQ changes available fields");
    await undo.click();
    await assert(await title.inputValue()==="Runtime history title","New card is reversible");
    await grade.selectOption("0");
    const picker = page.waitForEvent("filechooser");
    await page.locator(".quick-tools").getByText("Open").click();
    await (await picker).setFiles({ name:"test.card.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(project)) });
    await page.waitForFunction(() => document.querySelector('[name="art-grade"]').value==="2");
    await assert(true,"Opening a project restores the grade");
    await page.locator(".quick-tools").getByText("Export").click();
    await page.locator('[name="card-export-scale"]').selectOption("3");
    const png = page.waitForEvent("download",{timeout:12000});
    await page.locator(".export-workbench .primary-action").click();
    const bytes = await fs.readFile(await (await png).path());
    await assert(bytes.readUInt32BE(16)===1500 && bytes.readUInt32BE(20)===2106,"3x PNG dimensions");
    await page.locator(".stage-tools").getByText("Compare").click();
    await assert(await page.locator(".reference-card-image").isVisible(),"Comparison toggle shows the reference");


    await page.locator(".language-toggle").click();
    await page.locator("#workbench-tab-reference").click();
    await page.locator('input[name="reference-search"]').fill("灯火管制");
    await page.locator(".reference-sample-row").filter({hasText:"灯火管制"}).click();
    await page.waitForFunction(() => {
      const img=document.querySelector(".reference-card-image");
      return img?.src.endsWith("/blackout.png") && img.naturalWidth>0;
    },null,{timeout:5000});
    await assert(await page.getByText(/中文图不可用/).isVisible(), "Blank reference gets a labeled fallback");
    await page.locator(".stage-tools button").last().click();
    await page.locator("#workbench-tab-appearance").click();
    await page.locator(".quick-tools button").first().click();
    await page.locator(".new-card button").filter({hasText:"坦克"}).click();
    await page.screenshot({path:path.join(outputRoot,"workspace-zh.png")});
    const library = page.locator(".stage-tools").getByText("素材库");
    await library.click();
    const gallery = page.locator(".art-picker");
    await gallery.locator(".art-use").first().waitFor();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".art-use img")).slice(0,8).every(img=>img.naturalWidth));
    await page.screenshot({path:path.join(outputRoot,"gallery.png")});
    await gallery.locator("input").fill("Gnatek");
    await assert(await gallery.locator(".art-use").count() === 1, "Search by artist");
    await gallery.locator(".art-star").click();
    await gallery.getByText("收藏",{exact:true}).click();
    await gallery.locator(".art-use").click();
    await gallery.waitFor({state:"detached",timeout:6000});
    await page.locator(".stage-tools").getByText("框选").click();
    const cropBounds=await page.locator(".crop-box").boundingBox();
    await page.mouse.move(cropBounds.x+cropBounds.width*.23,cropBounds.y+cropBounds.height*.2);
    await page.mouse.down();
    await page.mouse.move(cropBounds.x+cropBounds.width*.7,cropBounds.y+cropBounds.height*.7);
    await page.mouse.up();
    await gallery.getByText("应用裁剪").click();
    await undo.click();
    await redo.click();
    await library.click();
    await gallery.getByText("最近使用").click();
    await gallery.locator(".art-use").first().waitFor();
    await assert(await gallery.locator(".art-star").getAttribute("aria-pressed")==="true","Recent art retains favorite");
    await page.keyboard.press("Escape");
    await page.locator('[name="free-keyword"]').fill("雪地");
    await page.locator('[name="free-keyword"]').press("Enter");
    for(const key of ["nationIcon","setIcon"]){
      await page.locator('[name="'+key+'"]').setInputFiles("public/gallery/red-arrow-sm.webp");
      await page.locator(".badge-line img").nth(key==="nationIcon"?0:1).waitFor({state:"attached",timeout:4000});
    }
    const saveArt=async()=>{
      const download=page.waitForEvent("download");
      await page.locator(".quick-tools").getByText("保存项目").click();
      return JSON.parse(await fs.readFile(await (await download).path(),"utf8"));
    };
    const saved=await saveArt();
    await assert(saved.artwork.galleryId==="red-arrow" && saved.artwork.crop.scale>1 && saved.artwork.dataUrl.startsWith("data:image/webp"),"Cropped art survives undo/redo and save");
    await assert(saved.nation==="custom" && saved.set==="custom" && saved.keywords.includes("user/雪地"),"Custom badges and keyword");
    const openArt=page.waitForEvent("filechooser");
    await page.locator(".quick-tools").getByText("打开").click();
    saved.title="round trip";
    await (await openArt).setFiles({name:"saved.card.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
    await page.waitForFunction(()=>document.querySelector('[name="card-title"]').value==="round trip",null,{timeout:5000});
    const reopened=await saveArt();
    await assert(reopened.setIcon===saved.setIcon && reopened.nationIcon===saved.nationIcon && reopened.artwork.galleryId==="red-arrow" && reopened.keywords.includes("user/雪地"),"Gallery art and badges reopen");
    await library.click();
    await gallery.locator("select").selectOption("model");
    await assert(await gallery.locator(".art-use").count()===2,"Model pilot is limited to two licensed works");
    await gallery.locator(".art-use").first().click();
    await gallery.waitFor({state:"detached"});
    await page.locator(".quick-tools").getByText("导出").click();
    await page.locator(".art-credit a").first().waitFor({timeout:5000});
    await assert((await page.locator(".art-credit").innerText()).includes("CC BY-SA 4.0"),"Model credit visible at export");
    await assert(report.errors.length === 0, `Browser emitted errors: ${report.errors.join(" | ")}`);
  } finally {
    await browser.close();
  }
}

async function assert(condition, label) {
  if (!condition) {
    throw new Error(label);
  }
  activeReport?.checks.push(label);
  return condition;
}

async function stopDevServer(server) {
  if (hasChildExited(server.child)) return;
  if (!server.child.pid) {
    throw new Error("Vite process has no PID; cannot verify shutdown");
  }

  await stopProcessTree(server.child.pid);
  const didExit = await waitForChildExit(server.child, 5_000);
  if (!didExit) {
    throw new Error(`Vite process tree did not stop (PID ${server.child.pid})`);
  }
}

async function stopProcessTree(pid) {
  if (process.platform === "win32") {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      killer.once("exit", resolve);
      killer.once("error", resolve);
    });
    return;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  await delay(500);
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // The process already stopped after SIGTERM.
  }
}

function waitForChildExit(child, timeoutMs) {
  if (hasChildExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.removeListener("exit", handleExit);
      resolve(hasChildExited(child));
    }, timeoutMs);
    function handleExit() {
      clearTimeout(timeout);
      resolve(true);
    }
    child.once("exit", handleExit);
  });
}

function hasChildExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
