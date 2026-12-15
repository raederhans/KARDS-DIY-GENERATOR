import { describe, it, expect } from "vitest";
import { gradePixels, grades, normalizeTone } from "./artTone";
import { normalizeCardSpec, DEFAULT_CARD } from "./cardModel";
import { faceField } from "./canvas/layout";

describe("Artwork grade", () => {
  it("ignores unknown settings, clamps values and preserves neutral v1 projects", () => {
    expect(normalizeTone({ grain: Infinity, contrast: "3", softness: -12, noise: 11 })).toBeUndefined();
    expect(normalizeCardSpec(DEFAULT_CARD)).not.toHaveProperty("artTone");
    const project = normalizeCardSpec({ ...DEFAULT_CARD, artTone: { exposure: 120, warmth: -150, fade: 0 } });
    expect(normalizeCardSpec(JSON.parse(JSON.stringify(project))).artTone).toEqual({ exposure: 100, warmth: -100 });
  });

  it("keeps alpha intact, including under monochrome and softness", () => {
    for (const [, , tone] of grades) {
      const data = new Uint8ClampedArray(36);
      for (let i = 0; i < data.length; i++) data[i] = i * 6;
      const before = data.slice();
      gradePixels({ data, width: 3, height: 3 } as ImageData, tone, 1);
      expect(data.filter((_, i) => i % 4 === 3)).toEqual(before.filter((_, i) => i % 4 === 3));
      if (tone.saturation === -100) expect(data[16]).toEqual(data[18]);
      if (!Object.keys(tone).length) expect(data).toEqual(before);
    }
  });

  it("keeps grain tied to logical card pixels across export scales", () => {
    const render = (scale: number) => {
      const data = new Uint8ClampedArray(4 * scale * scale * 4).fill(128);
      gradePixels({ data, width: 2 * scale, height: 2 * scale } as ImageData, { grain: 100 }, scale);
      return data[4 * scale * (2 * scale + 1)];
    };
    expect(render(3)).toBe(render(1));
  });
});

describe("Card hit testing", () => {
  it("prioritizes controls overlapping the picture", () => {
    expect(faceField("tank", 73, 67, false)).toBe("card-operation-cost");
    expect(faceField("order", 73, 67, false)).toBe("card-deployment-cost");
    expect(faceField("hq", 250, 410, false)).toBe("card-hq-defense");
    expect(faceField("fighter", 85, 511, false)).toBe("card-attack");
    expect(faceField("tank", 85, 511, false)).toBe("artwork-upload");
    expect(faceField("countermeasure", 250, 475, false)).toBe("card-kind");
    expect(faceField("tank", 250, 580, true)).toBe("card-keyword-add");
    expect(faceField("tank", 250, 580, false)).toBe("card-body");
    expect(faceField("order", 250, 538, false)).toBe("card-title");
    expect(faceField("tank", -1, 580, true)).toBeNull();
  });
});
