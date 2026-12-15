import { useEffect, useRef, useState } from "react";
import { isAllowedImageFile, loadAllowedImageSource } from "../limits";
import { readBrowserFile } from "../browserFiles";
import type { CardSpec, CardUpdate } from "../types";

export type Mark = "nationIcon" | "setIcon";
export function useMark(url?: string) {
  const [ready, setReady] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    setReady(null);
    if (!url) return;
    const controller = new AbortController();
    loadAllowedImageSource(url, controller.signal)
      .then((image) => {
        if (!controller.signal.aborted) setReady({ url, image });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [url]);
  return ready?.url === url ? ready?.image : undefined;
}
export function CustomMarks({ card, zh, change }: { card: CardSpec; zh: boolean; change: (u: CardUpdate) => void }) {
  const [error, setError] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    return () => {
      generation.current++;
    };
  }, [card]);
  async function pick(file: File, key: Mark) {
    const request = ++generation.current;
    setError(false);
    try {
      if (!(await isAllowedImageFile(file))) throw Error();
      const img = await loadAllowedImageSource(await readBrowserFile(file, "data-url"));
      const canvas = document.createElement("canvas");
      const ratio = Math.min(1, 192 / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const value = canvas.toDataURL("image/png");
      if (request !== generation.current) return;
      change((c) => ({ ...c, [key]: value, [key === "nationIcon" ? "nation" : "set"]: "custom" }));
    } catch {
      if (request === generation.current) setError(true);
    }
  }
  return (
    <details className="fine-tune">
      <summary>{zh ? "自定义徽标与标题栏" : "Custom badges & banner"}</summary>
      {(["nationIcon", "setIcon"] as const).map((key) => (
        <div className="badge-line" key={key}>
          <label className="file-button">
            {key === "nationIcon" ? (zh ? "阵营图标" : "Nation icon") : zh ? "卡包图标" : "Set icon"}
            <input
              type="file"
              name={key}
              accept="image/png,image/jpeg,image/webp"
              disabled={key === "setIcon" && card.kind === "hq"}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void pick(f, key);
              }}
            />
          </label>
          {card[key] && (
            <>
              <img src={card[key]} alt="" />
              <button
                type="button"
                aria-label={(zh ? "清除 " : "Remove ") + key}
                onClick={() => change((c) => ({ ...c, [key]: undefined }))}
              >
                ×
              </button>
            </>
          )}
        </div>
      ))}
      <label className="badge-line">
        {zh ? "自定义阵营色" : "Custom nation color"}
        <input
          name="banner-color"
          type="color"
          value={card.bannerColor ?? "#63634a"}
          onChange={(e) => {
            const color = e.target.value;
            change((c) => ({ ...c, nation: "custom", bannerColor: color }));
          }}
        />
      </label>
      {error && (
        <p role="alert">
          {zh ? "请选择 5 MB 以内的 PNG、JPG 或 WebP。" : "Choose a valid PNG, JPG or WebP up to 5 MB."}
        </p>
      )}
    </details>
  );
}
