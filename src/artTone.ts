// Values are relative to the source image. Omit a neutral grade from v1 projects.
export const toneControls = {
  exposure: ["曝光", "Exposure", -100, 100],
  contrast: ["对比度", "Contrast", -100, 100],
  saturation: ["饱和度", "Saturation", -100, 100],
  warmth: ["色温", "Warmth", -100, 100],
  fade: ["褪色", "Fade", 0, 100],
  grain: ["颗粒", "Grain", 0, 100],
  vignette: ["暗角", "Vignette", 0, 100],
  softness: ["柔化", "Softness", 0, 100],
} as const;
export type Tone = Partial<Record<keyof typeof toneControls, number>>;
export const toneKeys = Object.keys(toneControls) as (keyof Tone)[];
export const grades: [string, string, Tone][] = [
  ["原图", "Original", {}],
  ["军事插画", "Illustration", { saturation: -22, contrast: 9, warmth: 14, grain: 14, vignette: 18 }],
  ["战地摄影", "Monochrome", { saturation: -100, contrast: 16, grain: 35, vignette: 30 }],
  ["复古海报", "Poster", { contrast: 32, saturation: 16, warmth: 20, fade: 12 }],
  ["旧式彩印", "Faded print", { saturation: -30, fade: 35, warmth: 25, grain: 30 }],
  ["水彩", "Watercolor", { softness: 65, exposure: 10, contrast: -12, fade: 15 }],
];

export function normalizeTone(raw: unknown): Tone | undefined {
  if (!raw || typeof raw !== "object") return;
  const tone: Tone = {};
  for (const key of toneKeys) {
    const value = (raw as Tone)[key];
    const [, , min, max] = toneControls[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      const bounded = Math.round(Math.min(max, Math.max(min, value)));
      if (bounded) tone[key] = bounded;
    }
  }
  return Object.keys(tone).length ? tone : undefined;
}

// Work only inside the artwork window, before drawing any face elements.
// Use logical pixels for a stable grain pattern at 1x, 2x and 3x.
export function gradePixels({ data, width, height }: ImageData, tone: Tone, scale: number) {
  const gain = 2 ** ((tone.exposure ?? 0) / 100);
  const contrast = 1 + (tone.contrast ?? 0) / 100;
  const saturation = 1 + (tone.saturation ?? 0) / 100;
  const warmth = (tone.warmth ?? 0) * 0.33;
  const fade = (tone.fade ?? 0) * 0.005;
  const grain = (tone.grain ?? 0) * 0.5;
  const vignette = (tone.vignette ?? 0) * 0.003;
  const softness = (tone.softness ?? 0) / 100;
  const source = softness ? data.slice() : data;
  for (let y = 0, i = 0; y < height; y++) {
    const dy = (2 * y + 1) / height - 1;
    for (let x = 0; x < width; x++, i += 4) {
      const luma = source[i] * 0.2126 + source[i + 1] * 0.7152 + source[i + 2] * 0.0722;
      const dx = (2 * x + 1) / width - 1;
      const light = gain * (1 - vignette * (dx * dx + dy * dy));
      const hash = Math.imul(((x / scale) | 0) ^ Math.imul((y / scale) | 0, 374761393), 668265263);
      const noise = grain * (((hash ^ (hash >>> 13)) & 255) / 255 - 0.5);
      for (let c = 0; c < 3; c++) {
        let value = source[i + c];
        if (softness && x >= scale && x < width - scale && y >= scale && y < height - scale) {
          const n = i + c,
            h = 4 * scale,
            v = h * width;
          value += softness * ((source[n - h] + source[n + h] + source[n - v] + source[n + v]) / 4 - value);
        }
        value = (luma + (value - luma) * saturation) * light + (1 - c) * warmth;
        data[i + c] = ((value - 128) * contrast + 128) * (1 - fade) + 161 * fade + noise;
      }
    }
  }
}
