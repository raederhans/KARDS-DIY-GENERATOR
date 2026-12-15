import { grades, toneControls, toneKeys, type Tone } from "../artTone";
import type { Language } from "../i18n";

export function TonePanel({
  tone = {},
  language,
  change,
}: {
  tone?: Tone;
  language: Language;
  change: (tone: Tone, key?: string) => void;
}) {
  const zh = language === "zh";
  const preset = grades.findIndex(([, , values]) => toneKeys.every((k) => (values[k] ?? 0) === (tone[k] ?? 0)));
  return (
    <section className="project-section art-tone">
      <label>
        {zh ? "卡图调色" : "Artwork color"}
        <select name="art-grade" value={preset} onChange={(e) => change(grades[Number(e.target.value)][2])}>
          <option value="-1" disabled>
            {zh ? "自定义" : "Custom"}
          </option>
          {grades.map(([cn, en], i) => (
            <option value={i} key={en}>
              {zh ? cn : en}
            </option>
          ))}
        </select>
      </label>
      <details className="fine-tune">
        <summary>{zh ? "微调卡图" : "Fine-tune artwork"}</summary>
        {toneKeys.map((key) => {
          const [cn, en, min, max] = toneControls[key];
          return (
            <label key={key}>
              <span>{zh ? cn : en}</span>
              <input
                type="range"
                name={"tone-" + key}
                min={min}
                max={max}
                value={tone[key] ?? 0}
                onChange={(e) => change({ ...tone, [key]: e.target.valueAsNumber }, key)}
              />
              <output>{tone[key] ?? 0}</output>
            </label>
          );
        })}
        <button type="button" onClick={() => change({})}>
          {zh ? "恢复原图色彩" : "Reset colors"}
        </button>
      </details>
    </section>
  );
}
