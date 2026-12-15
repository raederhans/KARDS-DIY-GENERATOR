import {CustomMarks} from "./CustomMarks";
import { useEffect, useRef, useState } from "react";
import { CARD_TEXT_APPEARANCE_BOUNDS } from "../cardModel";
import type { CardRenderReport, TextFitReport } from "../canvas/cardRenderer";
import { CARD_KINDS, NATIONS, RARITIES, SETS, getKind } from "../presets";
import { translateKeywordLabel, translatePresetLabel, type Language, type UiText } from "../i18n";
import type { CardKind, CardSpec, CardUpdate } from "../types";
import {
  BODY_EFFECT_PRESETS,
  getBodyEffectPresetInsert,
  getBodyEffectPresetLabel,
  insertBodyTextAtSelection,
  wrapBodySelectionWithBold,
} from "../bodyMarkup";
import {
  BODY_MAX_LENGTH,
  CARD_FACE_VALUE_MAX,
  isAllowedImageDimensions,
  isAllowedImageFile,
  TITLE_MAX_LENGTH,
} from "../limits";
import {
  KEYWORD_PRESETS,
  MAX_CARD_KEYWORDS,
  canAddKeywordId,
  formatKeywordLineFromIds,
  reorderKeywordIds,
  resolveCardKeywordIds,
} from "../keywords";
import { readBrowserFile } from "../browserFiles";

type FieldPanelProps = {
  focusRequest?: { name: string };
  card: CardSpec;
  artworkRevision: number;
  language: Language;
  text: UiText["fieldPanel"];
  textFitReport?: CardRenderReport["text"] | null;
  onCardChange: (update: CardUpdate, mergeKey?: string) => void;
  onArtworkImportStart: () => number;
  isArtworkImportCurrent: (generation: number) => boolean;
  onArtworkChange: (
    artwork: CardSpec["artwork"],
    expectedArtworkRevision: number,
    generation: number,
  ) => void;
  onCardKindChange: (kind: CardKind) => void;
};

type ArtworkImportRequest = {
  id: number;
  artworkRevision: number;
  generation: number;
};

type ArtworkImportRequestState = {
  current: number;
};

export type FieldPanelSectionId =
  | "artwork"
  | "title"
  | "keywords"
  | "body"
  | "identity"
  | "values";

export type CollapsedFieldPanelSections = Partial<Record<FieldPanelSectionId, boolean>>;

type KeywordDragState = {
  keywordId: string;
  pointerId: number;
  startX: number;
  startIndex: number;
  targetIndex: number;
  startCenterX: number;
  otherChipCenters: number[];
  draggedWidth: number;
  gapX: number;
  minDeltaX: number;
  maxDeltaX: number;
  deltaX: number;
  didMove: boolean;
};

export type BodyBoldFeedbackKind = "applied" | "ready";

export type BodyBoldFeedback = {
  kind: BodyBoldFeedbackKind;
  body: string;
} | null;

export function createBodyBoldFeedback(
  currentBody: string,
  resultBody: string,
  selectionStart: number,
  selectionEnd: number,
): BodyBoldFeedback {
  if (resultBody === currentBody) {
    return null;
  }
  return {
    kind: selectionStart === selectionEnd ? "ready" : "applied",
    body: resultBody,
  };
}

export function getCurrentBodyBoldFeedback(
  feedback: BodyBoldFeedback,
  currentBody: string,
): BodyBoldFeedbackKind | null {
  return feedback?.body === currentBody ? feedback.kind : null;
}

export function applyKeywordSelection(card: CardSpec, keywordIds: string[]): CardSpec {
  return {
    ...card,
    keywords: keywordIds,
    keywordLine: formatKeywordLineFromIds(keywordIds),
    keywordLanguage: undefined,
  };
}

export function FieldPanel({
  focusRequest,
  card,
  artworkRevision,
  language,
  text,
  textFitReport = null,
  onCardChange,
  onArtworkImportStart,
  isArtworkImportCurrent,
  onArtworkChange,
  onCardKindChange,
}: FieldPanelProps) {
  const [word,setWord]=useState("");
  const [keywordDrag, setKeywordDrag] = useState<KeywordDragState | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<CollapsedFieldPanelSections>({});
  const [isArtworkDragActive, setIsArtworkDragActive] = useState(false);
  const [bodyBoldFeedback, setBodyBoldFeedback] = useState<BodyBoldFeedback>(null);
  const suppressKeywordClickRef = useRef(false);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const artworkDragDepthRef = useRef(0);
  const artworkImportRequestRef = useRef<ArtworkImportRequestState>({ current: 0 });
  const artworkRevisionRef = useRef(artworkRevision);
  artworkRevisionRef.current = artworkRevision;
  const kind = getKind(card.kind);
  const selectedKeywordIds = resolveCardKeywordIds(card);
  const availableKeywords = KEYWORD_PRESETS.filter((keyword) => canAddKeywordId(selectedKeywordIds, keyword.id));
  const currentBodyBoldFeedback = getCurrentBodyBoldFeedback(bodyBoldFeedback, card.body);
  const bodyBoldFeedbackText = currentBodyBoldFeedback === "applied"
    ? text.bodyBoldApplied
    : currentBodyBoldFeedback === "ready"
      ? text.bodyBoldReady
      : text.bodyBoldHint;

  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusRequest) return;
    const field = panel.current?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      '[name="' + focusRequest.name + '"]',
    );
    if (!field) return;
    const section = field.closest(".field-section-body");
    if (section?.hasAttribute("hidden")) {
      const id = section.id.replace("field-section-", "") as FieldPanelSectionId;
      setCollapsedSections(prev => ({ ...prev, [id]: false }));
    }
    const frame = requestAnimationFrame(() => {
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block:"nearest" });
      if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type !== "file")) field.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  function update(next: Partial<CardSpec>, mergeKey?: string) {
    onCardChange((currentCard) => ({ ...currentCard, ...next }), mergeKey);
  }

  function updateCost(key: keyof CardSpec["costs"], value: string) {
    const nextValue = key === "operation" && value === "" ? 0 : normalizeNumberFieldValue(value, 0, CARD_FACE_VALUE_MAX);
    onCardChange((currentCard) => ({
      ...currentCard,
      costs: {
        ...currentCard.costs,
        [key]: nextValue,
      },
    }), getFieldPanelMergeKey("costs", key));
  }

  function updateStat(key: keyof CardSpec["stats"], value: string) {
    const max = CARD_FACE_VALUE_MAX;
    const min = key === "hqDefense" ? 1 : 0;
    const nextValue = normalizeNumberFieldValue(value, min, max);
    onCardChange((currentCard) => ({
      ...currentCard,
      stats: {
        ...currentCard.stats,
        [key]: nextValue,
      },
    }), getFieldPanelMergeKey("stats", key));
  }

  function updateKeywords(keywordIds: string[]) {
    onCardChange((currentCard) => applyKeywordSelection(currentCard, keywordIds));
  }

  function updateTextAppearance(
    role: keyof CardSpec["appearance"]["text"],
    next: Partial<CardSpec["appearance"]["text"]["title"]>,
  ) {
    const property = Object.keys(next)[0] ?? "value";
    onCardChange((currentCard) => ({
      ...currentCard,
      appearance: {
        ...currentCard.appearance,
        text: {
          ...currentCard.appearance.text,
          [role]: {
            ...currentCard.appearance.text[role],
            ...next,
          },
        },
      },
    }), getFieldPanelMergeKey("appearance:text", role, property));
  }

  function addKeyword(keywordId: string) {
    if (!canAddKeywordId(selectedKeywordIds, keywordId)) {
      return;
    }

    updateKeywords([...selectedKeywordIds, keywordId]);
  }

  function removeKeyword(keywordId: string) {
    updateKeywords(selectedKeywordIds.filter((selectedKeywordId) => selectedKeywordId !== keywordId));
  }

  function handleKeywordClick(keywordId: string) {
    if (suppressKeywordClickRef.current) {
      suppressKeywordClickRef.current = false;
      return;
    }

    removeKeyword(keywordId);
  }

  function handleKeywordPointerDown(event: React.PointerEvent<HTMLButtonElement>, keywordId: string, startIndex: number) {
    if (event.button !== 0 || selectedKeywordIds.length < 2) {
      return;
    }

    const chip = event.currentTarget;
    const chipList = chip.parentElement;
    if (!chipList) {
      return;
    }

    const chipRect = chip.getBoundingClientRect();
    const chipListRect = chipList.getBoundingClientRect();
    const chipListStyle = window.getComputedStyle(chipList);
    const gapX = Number.parseFloat(chipListStyle.columnGap || chipListStyle.gap) || 0;
    const otherChipCenters = Array.from(chipList.querySelectorAll<HTMLButtonElement>("[data-keyword-chip]"))
      .map((keywordChip) => {
        const rect = keywordChip.getBoundingClientRect();
        return rect.left + rect.width / 2;
      })
      .filter((_, keywordIndex) => keywordIndex !== startIndex);

    chip.setPointerCapture(event.pointerId);
    setKeywordDrag({
      keywordId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startIndex,
      targetIndex: startIndex,
      startCenterX: chipRect.left + chipRect.width / 2,
      otherChipCenters,
      draggedWidth: chipRect.width,
      gapX,
      minDeltaX: chipListRect.left - chipRect.left,
      maxDeltaX: chipListRect.right - chipRect.right,
      deltaX: 0,
      didMove: false,
    });
  }

  function handleKeywordPointerMove(event: React.PointerEvent<HTMLButtonElement>, keywordId: string) {
    setKeywordDrag((currentDrag) => {
      if (!currentDrag || currentDrag.keywordId !== keywordId || currentDrag.pointerId !== event.pointerId) {
        return currentDrag;
      }

      const deltaX = clamp(event.clientX - currentDrag.startX, currentDrag.minDeltaX, currentDrag.maxDeltaX);
      const centerX = currentDrag.startCenterX + deltaX;
      const targetIndex = resolveKeywordDropIndex(centerX, currentDrag.otherChipCenters);
      return {
        ...currentDrag,
        deltaX,
        targetIndex,
        didMove: currentDrag.didMove || Math.abs(deltaX) > 6,
      };
    });
  }

  function handleKeywordPointerUp(event: React.PointerEvent<HTMLButtonElement>, keywordId: string) {
    if (!keywordDrag || keywordDrag.keywordId !== keywordId || keywordDrag.pointerId !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const completedDrag = keywordDrag;
    setKeywordDrag(null);
    if (!completedDrag.didMove) {
      return;
    }

    suppressKeywordClickRef.current = true;
    window.setTimeout(() => {
      suppressKeywordClickRef.current = false;
    }, 0);
    const currentIndex = selectedKeywordIds.indexOf(completedDrag.keywordId);
    if (currentIndex === -1) {
      return;
    }

    updateKeywords(reorderKeywordIds(selectedKeywordIds, currentIndex, completedDrag.targetIndex));
  }

  function handleKeywordPointerCancel(event: React.PointerEvent<HTMLButtonElement>, keywordId: string) {
    if (!keywordDrag || keywordDrag.keywordId !== keywordId || keywordDrag.pointerId !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setKeywordDrag(null);
  }

  function insertBodyEffect(presetId: string) {
    const insertion = getBodyEffectPresetInsert(language, presetId);
    if (!insertion) {
      return;
    }

    const textarea = bodyTextareaRef.current;
    const currentBody = textarea?.value ?? card.body;
    const selectionStart = textarea?.selectionStart ?? currentBody.length;
    const selectionEnd = textarea?.selectionEnd ?? selectionStart;
    const result = insertBodyTextAtSelection(currentBody, insertion, selectionStart, selectionEnd, BODY_MAX_LENGTH);
    update({ body: result.value });
    setBodyBoldFeedback(null);
    window.requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(result.cursor, result.cursor);
    });
  }

  function addBodyBoldMarkers() {
    const textarea = bodyTextareaRef.current;
    const currentBody = textarea?.value ?? card.body;
    const selectionStart = textarea?.selectionStart ?? currentBody.length;
    const selectionEnd = textarea?.selectionEnd ?? selectionStart;
    const result = wrapBodySelectionWithBold(currentBody, selectionStart, selectionEnd, BODY_MAX_LENGTH);
    update({ body: result.value });
    setBodyBoldFeedback(createBodyBoldFeedback(currentBody, result.value, selectionStart, selectionEnd));
    window.requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(result.cursor, result.cursor);
    });
  }

  function getKeywordChipTransform(keywordId: string, index: number): string | undefined {
    if (!keywordDrag) {
      return undefined;
    }

    if (keywordDrag.keywordId === keywordId) {
      return `translateX(${keywordDrag.deltaX}px)`;
    }

    const shiftX = keywordDrag.draggedWidth + keywordDrag.gapX;
    if (keywordDrag.targetIndex > keywordDrag.startIndex && index > keywordDrag.startIndex && index <= keywordDrag.targetIndex) {
      return `translateX(${-shiftX}px)`;
    }

    if (keywordDrag.targetIndex < keywordDrag.startIndex && index >= keywordDrag.targetIndex && index < keywordDrag.startIndex) {
      return `translateX(${shiftX}px)`;
    }

    return undefined;
  }

  function updateCrop(key: keyof CardSpec["artwork"]["crop"], value: string) {
    const normalizedValue = normalizeArtworkCropInput(key, value);
    if (normalizedValue === undefined) {
      return;
    }
    onCardChange((currentCard) => ({
      ...currentCard,
      artwork: {
        ...currentCard.artwork,
        crop: {
          ...currentCard.artwork.crop,
          [key]: normalizedValue,
        },
      },
    }), getFieldPanelMergeKey("artwork:crop", key));
  }

  async function importArtworkFile(file: File | null | undefined): Promise<boolean> {
    if (!file) {
      return false;
    }

    const request = beginArtworkImportRequest(
      artworkImportRequestRef.current,
      artworkRevision,
      onArtworkImportStart(),
    );

    try {
      const isImportable = await isImportableArtworkFile(file);
      if (!isCurrentArtworkImportRequest(
        artworkImportRequestRef.current,
        request,
        artworkRevisionRef.current,
        isArtworkImportCurrent,
      )) {
        return false;
      }
      const hasAllowedDimensions = isImportable && await hasAllowedArtworkDimensions(file);
      if (!isCurrentArtworkImportRequest(
        artworkImportRequestRef.current,
        request,
        artworkRevisionRef.current,
        isArtworkImportCurrent,
      )) {
        return false;
      }
      if (!isImportable || !hasAllowedDimensions) {
        runForCurrentArtworkImportRequest(
          artworkImportRequestRef.current,
          request,
          artworkRevisionRef.current,
          isArtworkImportCurrent,
          () => window.alert(text.invalidArtwork),
        );
        return false;
      }
      const dataUrl = await readBrowserFile(file, "data-url");
      return runForCurrentArtworkImportRequest(
        artworkImportRequestRef.current,
        request,
        artworkRevisionRef.current,
        isArtworkImportCurrent,
        () => onArtworkChange({
          source: "upload",
          dataUrl,
          crop: { x: 0, y: 0, scale: 1 },
        }, request.artworkRevision, request.generation),
      );
    } catch {
      runForCurrentArtworkImportRequest(
        artworkImportRequestRef.current,
        request,
        artworkRevisionRef.current,
        isArtworkImportCurrent,
        () => window.alert(text.invalidArtwork),
      );
      return false;
    }
  }

  function handleArtworkUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    void importArtworkFile(input.files?.[0]).finally(() => {
      input.value = "";
    });
  }

  function handleArtworkDragEnter(event: React.DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    artworkDragDepthRef.current += 1;
    setIsArtworkDragActive(true);
  }

  function handleArtworkDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleArtworkDragLeave(event: React.DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) {
      return;
    }

    artworkDragDepthRef.current = Math.max(0, artworkDragDepthRef.current - 1);
    if (artworkDragDepthRef.current === 0) {
      setIsArtworkDragActive(false);
    }
  }

  function handleArtworkDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    artworkDragDepthRef.current = 0;
    setIsArtworkDragActive(false);
    void importArtworkFile(event.dataTransfer.files?.[0]);
  }

  function toggleSection(sectionId: FieldPanelSectionId) {
    setCollapsedSections((currentSections) => toggleFieldPanelSection(currentSections, sectionId));
  }

  return (
    <aside ref={panel} className="panel field-panel" aria-label={text.aria}>
      <FieldPanelSection
        id="identity"
        title={text.identitySection}
        collapsed={Boolean(collapsedSections.identity)}
        toggleLabel={text.toggleSection(text.identitySection)}
        onToggle={toggleSection}
      >
        <div className="select-grid">
          <label>
            <span>{text.nation}</span>
            <select name="card-nation" value={card.nation} onChange={(event) => update({ nation: event.target.value })}>
              {NATIONS.map((nation) => (
                <option key={nation.id} value={nation.id}>
                  {translatePresetLabel(language, "nation", nation.id, nation.label)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>{text.type}</span>
            <select
              name="card-kind"
              value={card.kind}
              onChange={(event) => onCardKindChange(event.target.value as CardKind)}
            >
              {CARD_KINDS.map((kindOption) => (
                <option key={kindOption.id} value={kindOption.id}>
                  {translatePresetLabel(language, "kind", kindOption.id, kindOption.label)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>{text.rarity}</span>
            <select
              name="card-rarity"
              value={card.rarity}
              disabled={card.kind === "hq"}
              onChange={(event) => update({ rarity: event.target.value })}
            >
              {RARITIES.map((rarity) => (
                <option key={rarity.id} value={rarity.id}>
                  {translatePresetLabel(language, "rarity", rarity.id, rarity.label)}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>{text.set}</span>
            <select
              name="card-set"
              value={card.set}
              disabled={card.kind === "hq"}
              onChange={(event) => update({ set: event.target.value })}
            >
              {SETS.map((set) => (
                <option key={set.id} value={set.id}>
                  {translatePresetLabel(language, "set", set.id, set.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <CustomMarks card={card} zh={language==="zh"} change={onCardChange}/>
      </FieldPanelSection>

      <FieldPanelSection
        id="values"
        title={text.valuesSection}
        collapsed={Boolean(collapsedSections.values)}
        toggleLabel={text.toggleSection(text.valuesSection)}
        onToggle={toggleSection}
      >
        <div className="number-grid">
          {card.kind !== "hq" ? (
            <NumberField
              label={text.cost}
              name="card-deployment-cost"
              value={card.costs.deployment}
              max={CARD_FACE_VALUE_MAX}
              onChange={(value) => updateCost("deployment", value)}
            />
          ) : null}
          {kind.hasOperationCost ? (
            <NumberField
              label={text.operation}
              name="card-operation-cost"
              value={card.costs.operation}
              max={CARD_FACE_VALUE_MAX}
              onChange={(value) => updateCost("operation", value)}
            />
          ) : null}
          {kind.hasStats ? (
            <>
              <NumberField
                label={text.attack}
                name="card-attack"
                value={card.stats.attack}
                max={CARD_FACE_VALUE_MAX}
                onChange={(value) => updateStat("attack", value)}
              />
              <NumberField
                label={text.defense}
                name="card-defense"
                value={card.stats.defense}
                max={CARD_FACE_VALUE_MAX}
                onChange={(value) => updateStat("defense", value)}
              />
            </>
          ) : null}
          {card.kind === "hq" ? (
            <NumberField
              label={text.hqDefense}
              name="card-hq-defense"
              value={card.stats.hqDefense}
              min={1}
              max={CARD_FACE_VALUE_MAX}
              onChange={(value) => updateStat("hqDefense", value)}
            />
          ) : null}
        </div>
      </FieldPanelSection>

      <FieldPanelSection
        id="title"
        title={text.title}
        collapsed={Boolean(collapsedSections.title)}
        toggleLabel={text.toggleSection(text.title)}
        onToggle={toggleSection}
      >
        <div className="field-block">
          <input
            aria-label={text.title}
            aria-describedby={textFitReport?.title ? "title-text-fit-status" : undefined}
            name="card-title"
            value={card.title}
            maxLength={TITLE_MAX_LENGTH}
            onChange={(event) => update({ title: event.target.value }, getFieldPanelMergeKey("text", "title"))}
          />
          {textFitReport?.title ? (
            <TextFitStatus id="title-text-fit-status" label={text.title} report={textFitReport.title} text={text} />
          ) : null}
        </div>
        <details className="fine-tune"><summary>{text.titleAppearance}</summary>
        <div className="text-appearance-grid" aria-label={text.titleAppearance}>
          <TextAppearanceRange
            label={text.fontSize}
            name="card-title-font-scale"
            value={card.appearance.text.title.fontScale}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.fontScale}
            onChange={(value) => updateTextAppearance("title", { fontScale: value })}
          />
          <TextAppearanceRange
            label={text.horizontalScale}
            name="card-title-scale-x"
            value={card.appearance.text.title.scaleX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleX}
            onChange={(value) => updateTextAppearance("title", { scaleX: value })}
          />
          <TextAppearanceRange
            label={text.verticalScale}
            name="card-title-scale-y"
            value={card.appearance.text.title.scaleY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleY}
            onChange={(value) => updateTextAppearance("title", { scaleY: value })}
          />
          <TextAppearanceRange
            label={text.offsetX}
            name="card-title-offset-x"
            value={card.appearance.text.title.offsetX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetX}
            onChange={(value) => updateTextAppearance("title", { offsetX: value })}
          />
          <TextAppearanceRange
            label={text.offsetY}
            name="card-title-offset-y"
            value={card.appearance.text.title.offsetY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetY}
            onChange={(value) => updateTextAppearance("title", { offsetY: value })}
          />
          <label className="text-toggle">
            <span>{text.titleBold}</span>
            <input
              name="card-title-bold"
              type="checkbox"
              checked={card.appearance.text.title.bold}
              onChange={(event) => updateTextAppearance("title", { bold: event.target.checked })}
            />
          </label>
        </div>
        </details>
      </FieldPanelSection>

      {card.kind !== "hq" ? (
        <FieldPanelSection
          id="keywords"
          title={text.keywords}
          collapsed={Boolean(collapsedSections.keywords)}
          toggleLabel={text.toggleSection(text.keywords)}
          onToggle={toggleSection}
        >
        <div className="field-block keyword-field">
          <div className="keyword-chip-list">
            {selectedKeywordIds.map((keywordId, index) => {
              const keyword = KEYWORD_PRESETS.find((keywordOption) => keywordOption.id === keywordId);
              const label = keyword ? translateKeywordLabel(language, keyword.id, keyword.label) : keywordId.replace(/^user\//,"");
              const isDragging = keywordDrag?.keywordId === keywordId;
              const chipTransform = getKeywordChipTransform(keywordId, index);
              return (
                <button
                  key={keywordId}
                  type="button"
                  className={`keyword-chip${isDragging ? " is-dragging" : ""}${chipTransform && !isDragging ? " is-shifting" : ""}`}
                  data-keyword-chip="true"
                  data-keyword-id={keywordId}
                  aria-label={text.removeKeyword(label)}
                  style={chipTransform ? { transform: chipTransform } : undefined}
                  onClick={() => handleKeywordClick(keywordId)}
                  onPointerDown={(event) => handleKeywordPointerDown(event, keywordId, index)}
                  onPointerMove={(event) => handleKeywordPointerMove(event, keywordId)}
                  onPointerUp={(event) => handleKeywordPointerUp(event, keywordId)}
                  onPointerCancel={(event) => handleKeywordPointerCancel(event, keywordId)}
                >
                  <span>{label}</span>
                  <strong aria-hidden="true">×</strong>
                </button>
              );
            })}
          </div>
          <select
            aria-label={text.keywords}
            name="card-keyword-add"
            value=""
            disabled={selectedKeywordIds.length >= MAX_CARD_KEYWORDS || availableKeywords.length === 0}
            onChange={(event) => addKeyword(event.target.value)}
          >
            <option value="">{text.addKeyword}</option>
            {availableKeywords.map((keyword) => (
              <option key={keyword.id} value={keyword.id}>
                {translateKeywordLabel(language, keyword.id, keyword.label)}
              </option>
            ))}
          </select>
          <form className="badge-line" onSubmit={e=>{e.preventDefault();if(canAddKeywordId(selectedKeywordIds,"user/"+word.trim())){addKeyword("user/"+word.trim());setWord("")}}}>
            <input name="free-keyword" aria-label={language==="zh"?"自定义词条":"Custom keyword"} placeholder={language==="zh"?"自定义词条":"Custom keyword"} value={word} maxLength={18} onChange={e=>setWord(e.target.value)}/>
            <button disabled={!canAddKeywordId(selectedKeywordIds,"user/"+word.trim())} type="submit">{language==="zh"?"添加":"Add"}</button>
          </form>
        </div>
        <details className="fine-tune"><summary>{text.keywordAppearance}</summary>
        <div className="text-appearance-grid" aria-label={text.keywordAppearance}>
          <TextAppearanceRange
            label={text.fontSize}
            name="card-keyword-font-scale"
            value={card.appearance.text.keywords.fontScale}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.fontScale}
            onChange={(value) => updateTextAppearance("keywords", { fontScale: value })}
          />
          <TextAppearanceRange
            label={text.horizontalScale}
            name="card-keyword-scale-x"
            value={card.appearance.text.keywords.scaleX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleX}
            onChange={(value) => updateTextAppearance("keywords", { scaleX: value })}
          />
          <TextAppearanceRange
            label={text.verticalScale}
            name="card-keyword-scale-y"
            value={card.appearance.text.keywords.scaleY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleY}
            onChange={(value) => updateTextAppearance("keywords", { scaleY: value })}
          />
          <TextAppearanceRange
            label={text.offsetX}
            name="card-keyword-offset-x"
            value={card.appearance.text.keywords.offsetX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetX}
            onChange={(value) => updateTextAppearance("keywords", { offsetX: value })}
          />
          <TextAppearanceRange
            label={text.offsetY}
            name="card-keyword-offset-y"
            value={card.appearance.text.keywords.offsetY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetY}
            onChange={(value) => updateTextAppearance("keywords", { offsetY: value })}
          />
        </div>
        </details>
        </FieldPanelSection>
      ) : null}

      <FieldPanelSection
        id="body"
        title={text.body}
        collapsed={Boolean(collapsedSections.body)}
        toggleLabel={text.toggleSection(text.body)}
        onToggle={toggleSection}
      >
        <div className="field-block body-field">
          <div className="body-effect-buttons" aria-label={text.addBodyEmphasis}>
            <button
              type="button"
              className="body-effect-button"
              onClick={addBodyBoldMarkers}
              aria-label={text.addBodyBold}
              aria-describedby="body-bold-feedback"
            >
              {text.addBodyBold}
            </button>
            {BODY_EFFECT_PRESETS.map((preset) => (
              <button key={preset.id} type="button" className="body-effect-button" onClick={() => insertBodyEffect(preset.id)}>
                {getBodyEffectPresetLabel(language, preset.id)}
              </button>
            ))}
          </div>
          <textarea
            aria-label={text.body}
            aria-describedby={textFitReport?.body ? "body-bold-feedback body-text-fit-status" : "body-bold-feedback"}
            ref={bodyTextareaRef}
            name="card-body"
            value={card.body}
            rows={5}
            maxLength={BODY_MAX_LENGTH}
            onChange={(event) => {
              setBodyBoldFeedback(null);
              update({ body: event.target.value }, getFieldPanelMergeKey("text", "body"));
            }}
          />
          <p id="body-bold-feedback" className="status-line" role="status" aria-live="polite">
            {bodyBoldFeedbackText}
          </p>
          {textFitReport?.body ? (
            <TextFitStatus id="body-text-fit-status" label={text.body} report={textFitReport.body} text={text} />
          ) : null}
        </div>
        <details className="fine-tune"><summary>{text.bodyAppearance}</summary>
        <div className="text-appearance-grid" aria-label={text.bodyAppearance}>
          <TextAppearanceRange
            label={text.fontSize}
            name="card-body-font-scale"
            value={card.appearance.text.body.fontScale}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.fontScale}
            onChange={(value) => updateTextAppearance("body", { fontScale: value })}
          />
          <TextAppearanceRange
            label={text.horizontalScale}
            name="card-body-scale-x"
            value={card.appearance.text.body.scaleX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleX}
            onChange={(value) => updateTextAppearance("body", { scaleX: value })}
          />
          <TextAppearanceRange
            label={text.verticalScale}
            name="card-body-scale-y"
            value={card.appearance.text.body.scaleY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.scaleY}
            onChange={(value) => updateTextAppearance("body", { scaleY: value })}
          />
          <TextAppearanceRange
            label={text.offsetX}
            name="card-body-offset-x"
            value={card.appearance.text.body.offsetX}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetX}
            onChange={(value) => updateTextAppearance("body", { offsetX: value })}
          />
          <TextAppearanceRange
            label={text.offsetY}
            name="card-body-offset-y"
            value={card.appearance.text.body.offsetY}
            bounds={CARD_TEXT_APPEARANCE_BOUNDS.offsetY}
            onChange={(value) => updateTextAppearance("body", { offsetY: value })}
          />
        </div>
        </details>
      </FieldPanelSection>

      <FieldPanelSection
        id="artwork"
        title={text.artwork}
        collapsed={Boolean(collapsedSections.artwork)}
        toggleLabel={text.toggleSection(text.artwork)}
        onToggle={toggleSection}
      >
        <div
          className={`artwork-drop-zone${isArtworkDragActive ? " is-drag-active" : ""}`}
          onDragEnter={handleArtworkDragEnter}
          onDragOver={handleArtworkDragOver}
          onDragLeave={handleArtworkDragLeave}
          onDrop={handleArtworkDrop}
        >
          <div className="field-block">
            <input
              aria-label={text.artwork}
              name="artwork-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleArtworkUpload}
            />
          </div>

          <button type="button" onClick={() => update({ artwork: { ...card.artwork, crop: {x:0,y:0,scale:1} } })}>
            {language === "zh" ? "重置裁切" : "Reset crop"}
          </button>
          <div className="crop-grid">
            <label className="crop-control">
              <span className="crop-control-header">
                <span>{text.artX}</span>
                <input
                  className="crop-value-input"
                  name="artwork-crop-x-value"
                  type="number"
                  min="-300"
                  max="300"
                  step="1"
                  value={card.artwork.crop.x}
                  onChange={(event) => updateCrop("x", event.target.value)}
                />
              </span>
              <input
                name="artwork-crop-x"
                type="range"
                min="-300"
                max="300"
                value={card.artwork.crop.x}
                onChange={(event) => updateCrop("x", event.target.value)}
              />
            </label>
            <label className="crop-control">
              <span className="crop-control-header">
                <span>{text.artY}</span>
                <input
                  className="crop-value-input"
                  name="artwork-crop-y-value"
                  type="number"
                  min="-300"
                  max="300"
                  step="1"
                  value={card.artwork.crop.y}
                  onChange={(event) => updateCrop("y", event.target.value)}
                />
              </span>
              <input
                name="artwork-crop-y"
                type="range"
                min="-300"
                max="300"
                value={card.artwork.crop.y}
                onChange={(event) => updateCrop("y", event.target.value)}
              />
            </label>
            <label className="crop-control">
              <span className="crop-control-header">
                <span>{text.zoom}</span>
                <input
                  className="crop-value-input"
                  name="artwork-crop-scale-value"
                  type="number"
                  min="0.6"
                  max="3"
                  step="0.05"
                  value={card.artwork.crop.scale}
                  onChange={(event) => updateCrop("scale", event.target.value)}
                />
              </span>
              <input
                name="artwork-crop-scale"
                type="range"
                min="0.6"
                max="3"
                step="0.05"
                value={card.artwork.crop.scale}
                onChange={(event) => updateCrop("scale", event.target.value)}
              />
            </label>
          </div>
        </div>
      </FieldPanelSection>

    </aside>
  );
}

function TextFitStatus({
  id,
  label,
  report,
  text,
}: {
  id: string;
  label: string;
  report: TextFitReport;
  text: UiText["fieldPanel"];
}) {
  const message = report.state === "truncated"
    ? text.textFitTruncated(label, report.requestedFontSize, report.resolvedFontSize)
    : report.state === "adjusted"
      ? text.textFitAdjusted(report.requestedFontSize, report.resolvedFontSize)
      : text.textFitFits(report.resolvedFontSize);
  return (
    <p
      id={id}
      className={`text-fit-status is-${report.state} ${report.state === "truncated" ? "status-warning" : "status-line"}`}
      role="status"
      aria-live="polite"
    >
      {message}
    </p>
  );
}

export function toggleFieldPanelSection(
  sections: CollapsedFieldPanelSections,
  sectionId: FieldPanelSectionId,
): CollapsedFieldPanelSections {
  return {
    ...sections,
    [sectionId]: !sections[sectionId],
  };
}

export function isImportableArtworkFile(file: Pick<File, "name" | "type" | "size" | "slice">): Promise<boolean> {
  return isAllowedImageFile(file);
}

export function beginArtworkImportRequest(
  state: ArtworkImportRequestState,
  artworkRevision: number,
  generation: number,
): ArtworkImportRequest {
  state.current += 1;
  return { id: state.current, artworkRevision, generation };
}

export function getFieldPanelMergeKey(...segments: string[]): string {
  return segments.join(":");
}

export function isCurrentArtworkImportRequest(
  state: ArtworkImportRequestState,
  request: ArtworkImportRequest,
  artworkRevision: number,
  isGenerationCurrent: (generation: number) => boolean,
): boolean {
  return request.id === state.current
    && request.artworkRevision === artworkRevision
    && isGenerationCurrent(request.generation);
}

export function runForCurrentArtworkImportRequest(
  state: ArtworkImportRequestState,
  request: ArtworkImportRequest,
  artworkRevision: number,
  isGenerationCurrent: (generation: number) => boolean,
  action: () => void,
): boolean {
  if (!isCurrentArtworkImportRequest(state, request, artworkRevision, isGenerationCurrent)) {
    return false;
  }
  action();
  return true;
}

export function normalizeArtworkCropInput(
  key: keyof CardSpec["artwork"]["crop"],
  value: string,
): number | undefined {
  if (value === "") {
    return undefined;
  }
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return undefined;
  }
  const bounds = key === "scale" ? { min: 0.6, max: 3 } : { min: -300, max: 300 };
  return clamp(numericValue, bounds.min, bounds.max);
}

export function hasDraggedFiles(dataTransfer: Pick<DataTransfer, "items" | "files">): boolean {
  if (dataTransfer.items.length > 0) {
    return Array.from(dataTransfer.items).some((item) => item.kind === "file");
  }

  return dataTransfer.files.length > 0;
}

function hasAllowedArtworkDimensions(file: File): Promise<boolean> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(isAllowedImageDimensions(image));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(false);
    };
    image.src = url;
  });
}

export function FieldPanelSection({
  id,
  title,
  collapsed,
  toggleLabel,
  onToggle,
  children,
}: {
  id: FieldPanelSectionId;
  title: string;
  collapsed: boolean;
  toggleLabel: string;
  onToggle: (sectionId: FieldPanelSectionId) => void;
  children: React.ReactNode;
}) {
  const contentId = `field-section-${id}`;
  const toggleButtonRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (shouldRestoreCollapsedSectionFocus(collapsed, document.activeElement, bodyRef.current)) {
      toggleButtonRef.current?.focus();
    }
  }, [collapsed]);

  return (
    <section className={`field-section${collapsed ? " is-collapsed" : ""}`} aria-labelledby={`${contentId}-heading`}>
      <div className="field-section-header">
        <h2 id={`${contentId}-heading`}>{title}</h2>
        <button
          ref={toggleButtonRef}
          type="button"
          className="section-toggle"
          aria-label={toggleLabel}
          aria-controls={contentId}
          aria-expanded={!collapsed}
          onClick={() => onToggle(id)}
        >
          <span aria-hidden="true" />
        </button>
      </div>
      <div ref={bodyRef} id={contentId} className="field-section-body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}

export function shouldRestoreCollapsedSectionFocus(
  collapsed: boolean,
  activeElement: Element | null,
  sectionBody: Element | null,
): boolean {
  return Boolean(collapsed && activeElement && sectionBody?.contains(activeElement));
}

function NumberField({
  label,
  name,
  value,
  min = 0,
  max,
  onChange,
}: {
  label: string;
  name: string;
  value: number | undefined;
  min?: number;
  max: number;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      <span>{label}</span>
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function TextAppearanceRange({
  label,
  name,
  value,
  bounds,
  onChange,
}: {
  label: string;
  name: string;
  value: number;
  bounds: { min: number; max: number };
  onChange: (value: number) => void;
}) {
  const displayValue = bounds.min < 0 ? `${value > 0 ? "+" : ""}${value}` : `${Math.round(value * 100)}%`;

  return (
    <label className="text-appearance-control">
      <span>
        <span>{label}</span>
        <strong>{displayValue}</strong>
      </span>
      <input
        name={name}
        type="range"
        min={bounds.min}
        max={bounds.max}
        step={bounds.min < 0 ? "1" : "0.05"}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function resolveKeywordDropIndex(centerX: number, otherChipCenters: number[]): number {
  return otherChipCenters.filter((chipCenter) => centerX > chipCenter).length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeNumberFieldValue(value: string, min: number, max: number): number | undefined {
  if (value === "") {
    return undefined;
  }

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return undefined;
  }

  return clamp(Math.round(numericValue), min, max);
}
