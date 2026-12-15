import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
const dir = "public/gallery/";
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const report = read("research/gallery-audit.json");
const items = read(dir + "index.json");
const holds = read("research/exclusions.json");
assert.equal(sha(dir + "index.json"), report.catalog, "Gallery changed. Recheck rights and run the image audit.");
assert.equal(sha("research/art-index.tsv"), report.index);
const refs = readFileSync("research/art-index.tsv", "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .map((r) => r.split("\t"));
assert.equal(new Set(refs.map((r) => r[0])).size, refs.length);
for (const [pool, n] of Object.entries({
  active: 900,
  reserve: 712,
  spawn: 89,
  vet: 44,
  supplement: 944,
  legacy: 69,
  "legacy-hq": 5,
})) {
  assert.equal(refs.filter((r) => r[1] === pool).length, n, "Incomplete coverage: " + pool);
}
assert.ok(report.control.inliers >= 8);
const expected = ["index.json"];
assert.deepEqual(items.map((i) => i.id).sort(), Object.keys(report.images).sort());
for (const i of items) {
  const row = report.images[i.id];
  assert.match(i.id, /^[a-z0-9-]+$/);
  assert.ok(i.artist && i.zh && i.en && i.source.startsWith("https://commons.wikimedia.org/wiki/File:"));
  assert.match(i.originalSHA256, /^[a-f0-9]{64}$/);
  assert.ok(
    (i.medium === "painting" && i.license === "PD-US") ||
      (i.kind === "model" && i.medium === "model" && i.license === "CC BY-SA 4.0"),
  );
  assert.ok(row.status === "clear" && row.distance > 10 && row.inliers < 6, "Suspect art: " + i.id);
  assert.ok(
    !holds.some((h) => h.source === i.source || h.originalSHA256 === i.originalSHA256 || h.sha256 === row.sha256),
  );
  for (const [file, hash] of [
    [i.id + ".webp", row.sha256],
    [i.id + "-sm.webp", row.thumb],
  ]) {
    expected.push(file);
    assert.equal(sha(dir + file), hash, file);
  }
}
assert.deepEqual(readdirSync(dir).sort(), expected.sort());
console.log(items.length + " audited gallery items, " + refs.length + " reference records");
