import { useEffect, useRef, useState } from "react";
import type { CardSpec } from "../types";
import { getArtworkRect } from "../canvas/layout";
import { readBrowserFile } from "../browserFiles";
import { loadAllowedImageSource } from "../limits";
import "./artPicker.css";

const kinds = {
  infantry: ["步兵", "Infantry"],
  tank: ["装甲", "Armor"],
  fighter: ["战斗机", "Fighter"],
  bomber: ["轰炸机", "Bomber"],
  artillery: ["炮兵", "Artillery"],
  support: ["支援", "Support"],
  model: ["模型试验", "Model study"],
};
type Entry = {
  id: string;
  zh: string;
  en: string;
  artist: string;
  license: string;
  source: string;
  kind: keyof typeof kinds;
  tags: string;
  focus: [number, number];
};
type Props = {
  card: CardSpec;
  zh: boolean;
  image: HTMLImageElement | null;
  close: () => void;
  apply: (a: CardSpec["artwork"]) => void;
};
const base = import.meta.env.BASE_URL + "gallery/";
function useShelf(key: string) {
  const [ids, set] = useState<string[]>(() => {
    try {
      const a = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(a) ? a.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  return [
    ids,
    (next: string[]) => {
      set(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Temporary session */
      }
    },
  ] as const;
}
type Point = [number, number];
const bound = (n: number, max: number) => Math.min(max, Math.max(-max, n));
export function fitSelection(
  kind: CardSpec["kind"],
  img: Pick<HTMLImageElement, "naturalWidth" | "naturalHeight">,
  a: Point,
  b: Point,
) {
  const { width: w, height: h } = getArtworkRect(kind),
    W = img.naturalWidth,
    H = img.naturalHeight;
  const baseScale = Math.max(w / W, h / H);
  const scale = Math.max(
    1,
    Math.min(3, w / (Math.abs(b[0] - a[0]) * W * baseScale), h / (Math.abs(b[1] - a[1]) * H * baseScale)),
  );
  const width = W * baseScale * scale,
    height = H * baseScale * scale;
  const x = bound(((1 - a[0] - b[0]) * width) / 2, Math.min(300, Math.max(0, (width - w) / 2)));
  const y = bound(((1 - a[1] - b[1]) * height) / 2, Math.min(300, Math.max(0, (height - h) / 2)));
  return {
    crop: { x, y, scale },
    frame: {
      left: (((width - w) / 2 - x) / width) * 100 + "%",
      top: (((height - h) / 2 - y) / height) * 100 + "%",
      width: (w / width) * 100 + "%",
      height: (h / height) * 100 + "%",
    },
  };
}
function Crop({ card, image, apply, zh }: Props & { image: HTMLImageElement }) {
  const start = useRef<Point | null>(null);
  const [box, select] = useState(() => fitSelection(card.kind, image, [0, 0], [1, 1]));
  function point(e: React.PointerEvent): Point {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    ];
  }
  function move(e: React.PointerEvent) {
    if (start.current) select(fitSelection(card.kind, image, start.current, point(e)));
  }
  return (
    <>
      <p>
        {zh
          ? "拖框选择主体。亮区显示卡面实际范围，最大放大 3 倍。"
          : "Drag around the subject. The bright area shows the fitted crop, up to 3×."}
      </p>
      <div
        className="crop-box"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = point(e);
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          move(e);
          start.current = null;
        }}
        onPointerCancel={() => (start.current = null)}
      >
        <img src={image.src} draggable={false} alt={zh ? "原图" : "Original"} />
        <span style={box.frame} />
      </div>
      <button onClick={() => apply({ ...card.artwork, crop: box.crop })}>{zh ? "应用裁剪" : "Apply crop"}</button>
    </>
  );
}
function Gallery({ card, zh, apply }: Props) {
  const [items, set] = useState<Entry[]>(),
    [query, search] = useState(""),
    [kind, filter] = useState(""),
    [tab, show] = useState(0);
  const [fav, save] = useShelf("forge.favorites"),
    [recent, remember] = useShelf("forge.recent");
  const [failed, error] = useState(false),
    [busy, load] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    fetch(base + "index.json", { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!Array.isArray(data)) throw Error();
        set(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) error(true);
      });
    return () => controller.abort();
  }, []);
  async function choose(item: Entry) {
    const signal = request.current!.signal;
    load(item.id);
    error(false);
    try {
      const r = await fetch(base + item.id + ".webp", { signal });
      if (!r.ok) throw Error();
      const dataUrl = await readBrowserFile(
        new File([await r.blob()], item.id + ".webp", { type: "image/webp" }),
        "data-url",
      );
      const image = await loadAllowedImageSource(dataUrl, signal);
      if (signal.aborted) return;
      const [x, y] = item.focus;
      const { crop } = fitSelection(card.kind, image, [x - 0.5, y - 0.5], [x + 0.5, y + 0.5]);
      apply({ source: "upload", dataUrl, crop, galleryId: item.id });
      remember([item.id, ...recent.filter((id) => id !== item.id)].slice(0, 24));
    } catch {
      if (!signal.aborted) {
        error(true);
        load("");
      }
    }
  }
  const list = (items ?? []).filter(
    (i) =>
      (tab === 0 || (tab === 1 ? fav : recent).includes(i.id)) &&
      (!kind || kind === i.kind) &&
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((s) => [i.zh, i.en, i.artist, i.tags, ...kinds[i.kind]].join(" ").toLowerCase().includes(s)),
  );
  if (tab === 2) list.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
  return (
    <>
      <div className="art-filters">
        <input
          type="search"
          aria-label={zh ? "搜索卡图" : "Search art"}
          placeholder={zh ? "画名、作者、战场…" : "Title, artist, theater…"}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label={zh ? "分类" : "Category"} value={kind} onChange={(e) => filter(e.target.value)}>
          <option value="">{zh ? "全部类型" : "All types"}</option>
          {Object.entries(kinds)
            .filter(([id]) => items?.some((i) => i.kind === id))
            .map(([id, t]) => (
              <option key={id} value={id}>
                {t[zh ? 0 : 1]}
              </option>
            ))}
        </select>
        {(zh ? ["全部", "收藏", "最近使用"] : ["All", "Favorites", "Recent"]).map((t, j) => (
          <button key={t} aria-pressed={tab === j} onClick={() => show(j)}>
            {t}
          </button>
        ))}
      </div>
      {failed ? (
        <p role="alert">{zh ? "载入失败，请重试。" : "Failed to load. Try again."}</p>
      ) : (
        <p role="status">
          {busy || !items
            ? zh
              ? "加载中…"
              : "Loading…"
            : list.length
              ? list.length +
                (zh
                  ? " 幅 · 点击画面替换卡图，保留卡牌文字与属性"
                  : " works · Select art to keep your card text and stats")
              : zh
                ? "暂无匹配，试试其他条件。"
                : "No matches. Try another filter."}
        </p>
      )}
      <div className="art-grid">
        {list.map((i) => (
          <article key={i.id}>
            <button className="art-use" disabled={!!busy} onClick={() => void choose(i)}>
              <img loading="lazy" src={base + i.id + "-sm.webp"} alt="" />
              <strong>{zh ? i.zh : i.en}</strong>
            </button>
            <button
              className="art-star"
              aria-label={(zh ? "收藏 " : "Favorite ") + i.en}
              aria-pressed={fav.includes(i.id)}
              onClick={() => save(fav.includes(i.id) ? fav.filter((x) => x !== i.id) : [i.id, ...fav])}
            >
              {fav.includes(i.id) ? "★" : "☆"}
            </button>
            <small>
              {kinds[i.kind][zh ? 0 : 1]} · {i.artist}
            </small>
            {i.kind === "model" && (
              <small>
                {zh ? "缩放转码 · 再发布请署名并以相同许可分享" : "Resized · Credit and share adaptations alike"}{" "}
                <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
                  {zh ? "许可" : "Terms"}
                </a>
              </small>
            )}
            <a href={i.source} target="_blank" rel="noreferrer">
              {i.license} ↗
            </a>
          </article>
        ))}
      </div>
    </>
  );
}
export function ArtPicker(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { zh, image } = props;
  return (
    <dialog className="art-picker" ref={ref} onCancel={props.close} aria-labelledby="art-title">
      <header>
        <h2 id="art-title">{image ? (zh ? "框选裁剪" : "Crop artwork") : zh ? "卡图素材库" : "Artwork library"}</h2>
        <button onClick={props.close}>{zh ? "关闭" : "Close"}</button>
      </header>
      {image ? <Crop {...props} image={image} /> : <Gallery {...props} />}
    </dialog>
  );
}

export function ArtCredit({ id, zh }: { id?: string; zh: boolean }) {
  const [item, update] = useState<Entry>();
  useEffect(() => {
    if (!id) return;
    const c = new AbortController();
    fetch(base + "index.json", { signal: c.signal })
      .then((r) => r.json())
      .then((data: Entry[]) => {
        if (!c.signal.aborted) update(data.find((i) => i.id === id));
      })
      .catch(() => {});
    return () => c.abort();
  }, [id]);
  if (!item || item.id !== id) return null;
  return (
    <div className="art-credit">
      <a href={item.source} target="_blank" rel="noreferrer">
        {item.en} · {item.artist} ↗
      </a>{" "}
      · {item.license}
      {item.kind === "model" && (
        <p>
          {zh
            ? "模型图已缩放转码。分享时请附上作者、来源、许可链接和改动说明，改编作品沿用相同许可。"
            : "Resized and converted. Credit the artist, link the source and license, note changes and share adaptations alike."}{" "}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
            CC BY-SA 4.0
          </a>
        </p>
      )}
    </div>
  );
}
