import {ArtPicker} from "./ArtPicker";
import { faceField } from "../canvas/layout";
import { useEffect, useRef, useState } from "react";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  isPointInsideArtwork,
  renderCard,
  type CardRenderReport,
} from "../canvas/cardRenderer";
import type { RenderCardOptions } from "../canvas/renderAssets";
import { translateKeywordLabel, translatePresetLabel, type Language, type UiText } from "../i18n";
import { getKind, getNation, getRarity, getSet } from "../presets";
import { KEYWORD_PRESETS } from "../keywords";
import type { CardSpec } from "../types";

type CardCanvasProps = {
  onEditField?: (name: string) => void;
  onSelectArt?: (art:CardSpec["artwork"])=>void;
  onCompare?: () => void;
  card: CardSpec;
  language: Language;
  text: UiText["canvas"];
  artworkImage: HTMLImageElement | null;
  onCropChange: (crop: CardSpec["artwork"]["crop"]) => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  renderOptions?: RenderCardOptions;
  referenceImageUrl?: string | null;
  fallbackReference?: string;
  referenceLabel?: string | null;
  fontsReady?: boolean;
  onRenderReport?: (
    card: CardSpec,
    renderOptions: RenderCardOptions | undefined,
    fontsReady: boolean,
    report: CardRenderReport | null,
  ) => void;
};

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  cropX: number;
  cropY: number;
};

export function CardCanvas({
  onEditField,
  onCompare, onSelectArt,
  card,
  language,
  text,
  artworkImage,
  onCropChange,
  canvasRef,
  renderOptions,
  referenceImageUrl,
  fallbackReference,
  referenceLabel,
  fontsReady = true,
  onRenderReport,
}: CardCanvasProps) {
  const [failedReference, setFailedReference] = useState<string>();
  const useFallback =
    !!fallbackReference && failedReference === referenceImageUrl && fallbackReference !== referenceImageUrl;
  const [picker,openPicker]=useState<"gallery"|"crop"|null>(null);
  const [zoom, setZoom] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const kindLabel = translatePresetLabel(language, "kind", card.kind, getKind(card.kind).label);
  const nationLabel = translatePresetLabel(language, "nation", card.nation, getNation(card.nation).label);
  const rarityLabel = translatePresetLabel(language, "rarity", card.rarity, getRarity(card.rarity).label);
  const setLabel = translatePresetLabel(language, "set", card.set, getSet(card.set).label);
  const keywordLabels =
    (card.keywords ?? [])
      .map((keywordId) => {
        const keyword = KEYWORD_PRESETS.find((candidate) => candidate.id === keywordId);
        return translateKeywordLabel(language, keywordId, keyword?.label ?? keywordId.replace(/^user\//,""));
      })
      .join(", ") || text.summaryEmpty;
  const displayValue = (value: number | undefined) => (value === undefined ? text.summaryEmpty : String(value));

  useEffect(() => {
    if (canvasRef.current) {
      const report = renderCard(canvasRef.current, card, artworkImage, renderOptions);
      onRenderReport?.(card, renderOptions, fontsReady, fontsReady ? report : null);
    }
  }, [artworkImage, canvasRef, card, fontsReady, onRenderReport, renderOptions]);

  function getCanvasPoint(event: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { x: 0, y: 0 };
    }
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CARD_WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * CARD_HEIGHT,
    };
  }

  function isInsideArtwork(x: number, y: number): boolean {
    return (
      isPointInsideArtwork(card.kind, x, y) && faceField(card.kind, x, y, !!card.keywords?.length) === "artwork-upload"
    );
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!artworkImage) {
      return;
    }
    const point = getCanvasPoint(event);
    if (!isInsideArtwork(point.x, point.y)) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    setDragState({
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      cropX: card.artwork.crop.x,
      cropY: card.artwork.crop.y,
    });
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    const point = getCanvasPoint(event);
    onCropChange({
      ...card.artwork.crop,
      x: clamp(dragState.cropX + point.x - dragState.startX, -300, 300),
      y: clamp(dragState.cropY + point.y - dragState.startY, -300, 300),
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (dragState?.pointerId === event.pointerId) {
      setDragState(null);
    }
  }

  function handleWheel(event: React.WheelEvent<HTMLCanvasElement>) {
    if (!artworkImage) {
      return;
    }
    const point = getCanvasPoint(event);
    if (!isInsideArtwork(point.x, point.y)) {
      return;
    }

    event.preventDefault();
    const direction = event.deltaY > 0 ? -0.06 : 0.06;
    onCropChange({
      ...card.artwork.crop,
      scale: clamp(Number((card.artwork.crop.scale + direction).toFixed(2)), 0.6, 3),
    });
  }

  return (
    <section className="canvas-stage" aria-label={text.aria} ref={previewRef}>
      {picker && (picker==="gallery"||artworkImage) && <ArtPicker card={card} zh={language==="zh"} image={picker==="crop"?artworkImage:null}
        close={()=>openPicker(null)} apply={art=>{
          if(picker==="crop") onCropChange(art.crop);
          else onSelectArt?.(art);
          openPicker(null);
        }}/>}
      <div className="stage-tools">
        <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
          {zoom ? (language === "zh" ? "适应窗口" : "Fit") : "100%"}
        </button>
        <button type="button" onClick={() => onEditField?.("artwork-upload")}>
          {language === "zh" ? "更换卡图" : "Replace art"}
        </button>
        {onSelectArt && <button type="button" onClick={()=>openPicker("gallery")}>{language==="zh"?"素材库":"Library"}</button>}
        <button type="button" disabled={!artworkImage} onClick={()=>openPicker("crop")}>{language==="zh"?"框选":"Crop"}</button>
        <button type="button" aria-pressed={!!referenceImageUrl} onClick={onCompare}>
          {language === "zh" ? "对照" : "Compare"}
        </button>
      </div>
      <div className={zoom ? "stage-scroll full-size" : "stage-scroll"}>
        <div className={referenceImageUrl ? "canvas-comparison" : "canvas-comparison is-single"}>
          <figure className="card-preview-frame">
            <canvas
              ref={canvasRef}
              width={CARD_WIDTH}
              height={CARD_HEIGHT}
              className={artworkImage ? "card-canvas is-draggable" : "card-canvas"}
              role="img"
              aria-label={text.generatedAria}
              aria-describedby="card-preview-summary canvas-hint"
              onClick={(event) => {
                const { x, y } = getCanvasPoint(event);
                const name = faceField(card.kind, x, y, !!card.keywords?.length);
                if (name && (name !== "artwork-upload" || event.detail === 2)) onEditField?.(name);
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
            />
            <figcaption>{text.generated}</figcaption>
          </figure>
          {referenceImageUrl ? (
            <figure className="card-preview-frame">
              <img
                key={referenceImageUrl}
                className="reference-card-image"
                src={useFallback ? fallbackReference : referenceImageUrl}
                alt={text.officialReferenceAlt}
                onError={() => setFailedReference(referenceImageUrl)}
                onLoad={(event) => {
                  if (useFallback || !fallbackReference || referenceImageUrl === fallbackReference) return;
                  // Some bundled AVIF references decode successfully but produce only black pixels.
                  const probe = document.createElement("canvas");
                  probe.width = probe.height = 12;
                  const ctx = probe.getContext("2d");
                  if (!ctx) return;
                  ctx.drawImage(event.currentTarget, 0, 0, 12, 12);
                  if (ctx.getImageData(0, 0, 12, 12).data.every((v, i) => i % 4 === 3 || v < 5))
                    setFailedReference(referenceImageUrl);
                }}
              />
              <figcaption>
                {referenceLabel ? text.officialReferenceWithLabel(referenceLabel) : text.officialReference}
                {useFallback && (language === "zh" ? " · 中文图不可用，显示英文版" : " · English fallback")}
              </figcaption>
            </figure>
          ) : null}
        </div>
      </div>
      <div id="card-preview-summary" className="sr-only">
        <p>
          <strong>{text.summaryHeading}</strong>
        </p>
        <p>{text.summaryIdentity(kindLabel, nationLabel, rarityLabel, setLabel)}</p>
        <p>{card.title}</p>
        <p>{text.summaryCosts(displayValue(card.costs.deployment), displayValue(card.costs.operation))}</p>
        <p>
          {text.summaryStats(
            displayValue(card.stats.attack),
            displayValue(card.stats.defense),
            displayValue(card.stats.hqDefense),
          )}
        </p>
        <p>{text.summaryKeywords(keywordLabels)}</p>
        <p>{card.body}</p>
        <p>{text.keyboardAlternative}</p>
      </div>
      <p id="canvas-hint" className="canvas-hint">
        {language === "zh"
          ? "点击文字或数值编辑 · 双击换图 · 拖动和滚轮裁切"
          : "Click to edit · Double-click to replace art · Drag or scroll to crop"}
      </p>
    </section>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
