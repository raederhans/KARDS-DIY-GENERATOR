import { describe, it, expect } from "vitest";
import { fitSelection } from "./ArtPicker";
import { normalizeCardSpec } from "../cardModel";
import { canAddKeywordId, formatKeywordLineFromIds } from "../keywords";
import { getArtworkRect } from "../canvas/layout";

describe("gallery and custom cards", () => {
  const img = { naturalWidth: 1300, naturalHeight: 700 };
  for (const kind of ["tank", "hq", "order"] as const) {
    it("keeps the visible frame within the original for " + kind, () => {
      const rect = getArtworkRect(kind);
      const result = fitSelection(kind, img, [0.97, 0.9], [0.9, 0.89]);
      expect(result).toEqual(fitSelection(kind, img, [0.9, 0.89], [0.97, 0.9]));
      const { x, y, scale } = result.crop;
      const ratio = Math.max(rect.width / img.naturalWidth, rect.height / img.naturalHeight) * scale;
      expect(scale).toBe(3);
      expect(Math.abs(x)).toBeLessThanOrEqual(Math.min(300, (img.naturalWidth * ratio - rect.width) / 2));
      expect(Math.abs(y)).toBeLessThanOrEqual(Math.min(300, (img.naturalHeight * ratio - rect.height) / 2));
    });
  }
  it("keeps free keywords readable and rejects blank, duplicate and oversized ones", () => {
    expect(formatKeywordLineFromIds(["guard", "user/雪地"])).toBe("GUARD, 雪地");
    expect(canAddKeywordId(["user/雪地"], "user/雪地")).toBe(false);
    expect(canAddKeywordId([], "user/ ")).toBe(false);
    expect(canAddKeywordId([], "user/" + "x".repeat(19))).toBe(false);
  });
  it("rejects external icons, invalid colors and untrusted gallery paths", () => {
    const card = normalizeCardSpec({
      nationIcon: "https://example.org/badge",
      setIcon: "data:image/svg+xml,test",
      bannerColor: "not-a-color",
      artwork: { source: "upload", dataUrl: "data:image/png;base64,AAAA", galleryId: "../test" },
    });
    expect([card.nationIcon, card.setIcon, card.bannerColor, card.artwork.galleryId]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
