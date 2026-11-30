import { useEffect, useRef, useState } from "react";
import { GameEvent, TeamState, useStore } from "../../store";
import { buildGamesheetPdfBytes, GamesheetPdfLayout, getDefaultGamesheetPdfLayout, type SavedGamesheetPdfLayout } from "../../utils/gamesheetPdf";
import { getSampleGamesheetInput } from "../../utils/gamesheetSampleData";
import { ANCHOR_GROUPS } from "../../utils/gamesheetAnchors";
import { TemplateUploadError, uploadGamesheetTemplate } from "../../lib/uploadGamesheetTemplate";
import PdfLayoutCanvas from "./PdfLayoutCanvas";
import {
  applyNumberInput,
  PAGE_FIELDS,
  SECTION_ROWS,
  setLayoutValue,
  shownAlign,
  shownNumber,
  TEAM_NAMES_SECTION,
  type LayoutField,
} from "./pdfLayoutFields";
import { Panel } from "./ui/primitives";

const PDF_LAYOUT_STORAGE_KEY = "gamesheetPdfLayoutV1";

function AlignSelect({
  value,
  onChange,
}: {
  value: "left" | "center" | "right";
  onChange: (next: "left" | "center" | "right") => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as "left" | "center" | "right")}
      className="control-panel-select bg-canvas border border-line focus:border-ink focus:outline-none text-ink rounded-sm px-2 py-1 text-xs"
    >
      <option value="left">Left</option>
      <option value="center">Center</option>
      <option value="right">Right</option>
    </select>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step = "1",
  small = false,
}: {
  label: string;
  value: number | undefined;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  step?: string;
  small?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={small ? "text-xs text-muted" : "text-xs text-muted"}>{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={onChange}
        className={`bg-canvas border border-line focus:border-ink focus:outline-none text-ink rounded-sm px-2 py-1 ${small ? "text-xs" : "text-sm"} tabular-nums`}
      />
    </label>
  );
}

function AlignField({
  label,
  value,
  onChange,
  small = false,
}: {
  label: string;
  value: "left" | "center" | "right";
  onChange: (next: "left" | "center" | "right") => void;
  small?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={small ? "text-xs text-muted" : "text-xs text-muted"}>{label}</span>
      <AlignSelect value={value} onChange={onChange} />
    </label>
  );
}


/** One field from pdfLayoutFields.ts, bound to the layout. */
function LayoutFieldInput({
  field,
  layout,
  onChange,
  small = true,
}: {
  field: LayoutField;
  layout: GamesheetPdfLayout;
  onChange: React.Dispatch<React.SetStateAction<GamesheetPdfLayout>>;
  small?: boolean;
}) {
  if (field.kind === "align") {
    return (
      <AlignField
        label={field.label}
        small={small}
        value={shownAlign(layout, field)}
        onChange={(next) => onChange((p) => setLayoutValue(p, field.path, next))}
      />
    );
  }
  return (
    <NumberField
      label={field.label}
      small={small}
      step={field.step}
      value={shownNumber(layout, field)}
      onChange={(e) => {
        const input = e.target.value;
        onChange((p) => applyNumberInput(p, field, input));
      }}
    />
  );
}

export function loadPdfLayout(): GamesheetPdfLayout {
  try {
    const raw = localStorage.getItem(PDF_LAYOUT_STORAGE_KEY);
    if (!raw) return getDefaultGamesheetPdfLayout();
    const parsed = JSON.parse(raw) as SavedGamesheetPdfLayout;
    const merged = { ...getDefaultGamesheetPdfLayout(), ...parsed } as GamesheetPdfLayout;

    // Back-compat: legacy teamNames used homeY/awayY (from bottom).
    const savedTeamNames = parsed.teamNames;
    if (savedTeamNames && typeof savedTeamNames.homeY === "number" && typeof savedTeamNames.homeYFromTop !== "number") {
      merged.teamNames = { ...merged.teamNames, homeYFromTop: 0, awayYFromTop: 0, homeY: savedTeamNames.homeY };
    }
    if (savedTeamNames && typeof savedTeamNames.awayY === "number" && typeof savedTeamNames.awayYFromTop !== "number") {
      merged.teamNames = { ...merged.teamNames, awayY: savedTeamNames.awayY };
    }

    // Back-compat: legacy shots used `y` (from bottom).
    const savedHomeShots = parsed.homeShots;
    if (savedHomeShots && typeof savedHomeShots.y === "number" && typeof (savedHomeShots.yFromTop ?? null) !== "number") {
      merged.homeShots = { ...merged.homeShots, y: savedHomeShots.y };
    }
    const savedAwayShots = parsed.awayShots;
    if (savedAwayShots && typeof savedAwayShots.y === "number" && typeof (savedAwayShots.yFromTop ?? null) !== "number") {
      merged.awayShots = { ...merged.awayShots, y: savedAwayShots.y };
    }

    // Back-compat: older saved layouts used `awayRoster.x` / `homeRoster.x`.
    const savedAwayRoster = parsed.awayRoster;
    if (savedAwayRoster && typeof savedAwayRoster.x === "number" && typeof (savedAwayRoster.numX ?? merged.awayRoster.numX) !== "number") {
      merged.awayRoster = { ...merged.awayRoster, numX: savedAwayRoster.x, nameX: savedAwayRoster.x + 20 };
    }
    const savedHomeRoster = parsed.homeRoster;
    if (savedHomeRoster && typeof savedHomeRoster.x === "number" && typeof (savedHomeRoster.numX ?? merged.homeRoster.numX) !== "number") {
      merged.homeRoster = { ...merged.homeRoster, numX: savedHomeRoster.x, nameX: savedHomeRoster.x + 20 };
    }

    // Back-compat: if roster stat columns/aligns are missing, keep defaults.
    merged.awayRoster = { ...getDefaultGamesheetPdfLayout().awayRoster, ...merged.awayRoster };
    merged.homeRoster = { ...getDefaultGamesheetPdfLayout().homeRoster, ...merged.homeRoster };
    merged.awayNmRoster = { ...getDefaultGamesheetPdfLayout().awayNmRoster, ...merged.awayNmRoster };
    merged.homeNmRoster = { ...getDefaultGamesheetPdfLayout().homeNmRoster, ...merged.homeNmRoster };

    // Back-compat: older saved layouts used `awayPenalties.x` / `homePenalties.x`.
    const savedAwayPenalties = parsed.awayPenalties;
    if (savedAwayPenalties && typeof savedAwayPenalties.x === "number" && !savedAwayPenalties.cols) {
      merged.awayPenalties = {
        ...merged.awayPenalties,
        yFromTop: savedAwayPenalties.yFromTop ?? merged.awayPenalties.yFromTop,
        lineHeight: savedAwayPenalties.lineHeight ?? merged.awayPenalties.lineHeight,
        size: savedAwayPenalties.size ?? merged.awayPenalties.size,
        maxLines: savedAwayPenalties.maxLines ?? merged.awayPenalties.maxLines,
        cols: {
          ...merged.awayPenalties.cols,
          playerNumX: savedAwayPenalties.x,
          pimX: savedAwayPenalties.x + 34,
          offenceX: savedAwayPenalties.x + 66,
          givenX: savedAwayPenalties.x + 210,
          startX: savedAwayPenalties.x + 278,
          endX: savedAwayPenalties.x + 330,
        },
      };
    }
    const savedHomePenalties = parsed.homePenalties;
    if (savedHomePenalties && typeof savedHomePenalties.x === "number" && !savedHomePenalties.cols) {
      merged.homePenalties = {
        ...merged.homePenalties,
        yFromTop: savedHomePenalties.yFromTop ?? merged.homePenalties.yFromTop,
        lineHeight: savedHomePenalties.lineHeight ?? merged.homePenalties.lineHeight,
        size: savedHomePenalties.size ?? merged.homePenalties.size,
        maxLines: savedHomePenalties.maxLines ?? merged.homePenalties.maxLines,
        cols: {
          ...merged.homePenalties.cols,
          playerNumX: savedHomePenalties.x,
          pimX: savedHomePenalties.x + 34,
          offenceX: savedHomePenalties.x + 66,
          givenX: savedHomePenalties.x + 210,
          startX: savedHomePenalties.x + 278,
          endX: savedHomePenalties.x + 330,
        },
      };
    }

    // Back-compat: older saved layouts used `awayGoals.x` / `homeGoals.x` and a single `align`.
    const savedAwayGoals = parsed.awayGoals;
    if (savedAwayGoals && typeof savedAwayGoals.x === "number" && !savedAwayGoals.cols) {
      merged.awayGoals = {
        ...merged.awayGoals,
        yFromTop: savedAwayGoals.yFromTop ?? merged.awayGoals.yFromTop,
        lineHeight: savedAwayGoals.lineHeight ?? merged.awayGoals.lineHeight,
        size: savedAwayGoals.size ?? merged.awayGoals.size,
        maxLines: savedAwayGoals.maxLines ?? merged.awayGoals.maxLines,
        cols: merged.awayGoals.cols,
        aligns: {
          ...merged.awayGoals.aligns,
          time: savedAwayGoals.align ?? merged.awayGoals.aligns.time,
          scorer: savedAwayGoals.align ?? merged.awayGoals.aligns.scorer,
          assist1: savedAwayGoals.align ?? merged.awayGoals.aligns.assist1,
          assist2: savedAwayGoals.align ?? merged.awayGoals.aligns.assist2,
        },
        x: savedAwayGoals.x,
      };
    }
    const savedHomeGoals = parsed.homeGoals;
    if (savedHomeGoals && typeof savedHomeGoals.x === "number" && !savedHomeGoals.cols) {
      merged.homeGoals = {
        ...merged.homeGoals,
        yFromTop: savedHomeGoals.yFromTop ?? merged.homeGoals.yFromTop,
        lineHeight: savedHomeGoals.lineHeight ?? merged.homeGoals.lineHeight,
        size: savedHomeGoals.size ?? merged.homeGoals.size,
        maxLines: savedHomeGoals.maxLines ?? merged.homeGoals.maxLines,
        cols: merged.homeGoals.cols,
        aligns: {
          ...merged.homeGoals.aligns,
          time: savedHomeGoals.align ?? merged.homeGoals.aligns.time,
          scorer: savedHomeGoals.align ?? merged.homeGoals.aligns.scorer,
          assist1: savedHomeGoals.align ?? merged.homeGoals.aligns.assist1,
          assist2: savedHomeGoals.align ?? merged.homeGoals.aligns.assist2,
        },
        x: savedHomeGoals.x,
      };
    }

    const savedAwayNmRoster = parsed.awayNmRoster;
    if (savedAwayNmRoster && typeof savedAwayNmRoster.x === "number" && !savedAwayNmRoster.cols) {
      merged.awayNmRoster = {
        ...merged.awayNmRoster,
        yFromTop: savedAwayNmRoster.yFromTop ?? merged.awayNmRoster.yFromTop,
        lineHeight: savedAwayNmRoster.lineHeight ?? merged.awayNmRoster.lineHeight,
        size: savedAwayNmRoster.size ?? merged.awayNmRoster.size,
        maxLines: savedAwayNmRoster.maxLines ?? merged.awayNmRoster.maxLines,
        cols: { ...merged.awayNmRoster.cols, numX: savedAwayNmRoster.x, nameX: savedAwayNmRoster.x + 20 },
      };
    }
    const savedHomeNmRoster = parsed.homeNmRoster;
    if (savedHomeNmRoster && typeof savedHomeNmRoster.x === "number" && !savedHomeNmRoster.cols) {
      merged.homeNmRoster = {
        ...merged.homeNmRoster,
        yFromTop: savedHomeNmRoster.yFromTop ?? merged.homeNmRoster.yFromTop,
        lineHeight: savedHomeNmRoster.lineHeight ?? merged.homeNmRoster.lineHeight,
        size: savedHomeNmRoster.size ?? merged.homeNmRoster.size,
        maxLines: savedHomeNmRoster.maxLines ?? merged.homeNmRoster.maxLines,
        cols: { ...merged.homeNmRoster.cols, numX: savedHomeNmRoster.x, nameX: savedHomeNmRoster.x + 20 },
      };
    }

    return merged;
  } catch {
    return getDefaultGamesheetPdfLayout();
  }
}

function loadPdfLayoutFromUnknown(data: unknown): GamesheetPdfLayout {
  try {
    localStorage.setItem(PDF_LAYOUT_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
  return loadPdfLayout();
}

function savePdfLayout(layout: GamesheetPdfLayout) {
  localStorage.setItem(PDF_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
}

interface PdfLayoutSettingsProps {
  homeTeam: TeamState;
  awayTeam: TeamState;
  eventLog: GameEvent[];
}

export default function PdfLayoutSettings({ homeTeam, awayTeam, eventLog }: PdfLayoutSettingsProps) {
  const { user } = useStore();
  const [pdfLayout, setPdfLayout] = useState<GamesheetPdfLayout>(() => loadPdfLayout());
  const [fileLayoutStatus, setFileLayoutStatus] = useState<"idle" | "loading" | "saving" | "loaded" | "saved" | "error">("idle");
  const [showPdfPreview, setShowPdfPreview] = useState(true);
  const [previewDebug, setPreviewDebug] = useState(false);
  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [useSampleData, setUseSampleData] = useState(false);
  const [visibleGroups, setVisibleGroups] = useState<string[]>([]);
  const [templateStatus, setTemplateStatus] = useState<"idle" | "uploading" | "error">("idle");
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const sampleInputRef = useRef(getSampleGamesheetInput());
  const hasLoadedLayoutRef = useRef(false);
  const lastSavedLayoutRef = useRef<GamesheetPdfLayout | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  // The timer below starts during render, so StrictMode's trial unmount can't clear it
  // without losing the first preview. It checks this when it fires instead.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const lastPreviewDepsRef = useRef<{
    showPdfPreview: boolean;
    previewDebug: boolean;
    useSampleData: boolean;
    pdfLayout: GamesheetPdfLayout;
    homeTeam: TeamState;
    awayTeam: TeamState;
    eventLog: GameEvent[];
  } | null>(null);

  if (lastSavedLayoutRef.current !== pdfLayout) {
    lastSavedLayoutRef.current = pdfLayout;
    savePdfLayout(pdfLayout);
  }

  if (!hasLoadedLayoutRef.current && user) {
    hasLoadedLayoutRef.current = true;
    setFileLayoutStatus("loading");
    user.getIdToken().then((token) => {
      fetch("/api/pdf-layout", {
        headers: { "Authorization": `Bearer ${token}` }
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((data) => {
          setPdfLayout(loadPdfLayoutFromUnknown(data));
          setFileLayoutStatus("loaded");
        })
        .catch(() => {
          setFileLayoutStatus("idle");
        });
    });
  }

  const previewDeps = {
    showPdfPreview,
    previewDebug,
    useSampleData,
    pdfLayout,
    homeTeam,
    awayTeam,
    eventLog,
  };
  const lastPreviewDeps = lastPreviewDepsRef.current;
  const previewDepsChanged =
    !lastPreviewDeps ||
    lastPreviewDeps.showPdfPreview !== previewDeps.showPdfPreview ||
    lastPreviewDeps.previewDebug !== previewDeps.previewDebug ||
    lastPreviewDeps.useSampleData !== previewDeps.useSampleData ||
    lastPreviewDeps.pdfLayout !== previewDeps.pdfLayout ||
    lastPreviewDeps.homeTeam !== previewDeps.homeTeam ||
    lastPreviewDeps.awayTeam !== previewDeps.awayTeam ||
    lastPreviewDeps.eventLog !== previewDeps.eventLog;
  lastPreviewDepsRef.current = previewDeps;

  if (!showPdfPreview) {
    if (previewTimerRef.current) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  } else if (previewDepsChanged) {
    if (previewTimerRef.current) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    previewTimerRef.current = window.setTimeout(() => {
      // A preview still waiting to build when the panel closes would never be seen.
      if (!isMountedRef.current) return;
      setIsGeneratingPreview(true);
      const source = useSampleData ? sampleInputRef.current : { homeTeam, awayTeam, eventLog };
      buildGamesheetPdfBytes(source, { layout: pdfLayout, debug: previewDebug })
        .then((bytes) => {
          setPreviewBytes(bytes);
        })
        .catch(() => {
          setPreviewBytes(null);
        })
        .finally(() => {
          setIsGeneratingPreview(false);
        });
    }, 300);
  }

  const handleTemplateFile = async (file: File | undefined) => {
    if (!file) return;
    if (!user) {
      setTemplateStatus("error");
      setTemplateError("Sign in to upload a template.");
      return;
    }
    setTemplateStatus("uploading");
    setTemplateError(null);
    try {
      const url = await uploadGamesheetTemplate(user.uid, file);
      setPdfLayout((prev) => ({ ...prev, templateUrl: url }));
      setTemplateStatus("idle");
    } catch (error) {
      setTemplateStatus("error");
      setTemplateError(
        error instanceof TemplateUploadError ? error.message : "Upload failed. Please try again.",
      );
    }
  };

  return (
    <Panel className="p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-sm text-ink font-semibold">Gamesheet layout</div>
              <div className="text-xs text-muted">
                Drag each field onto your blank template to line it up with the printed boxes.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    setFileLayoutStatus("saving");
                    const token = await user?.getIdToken();
                    const res = await fetch("/api/pdf-layout", {
                      method: "POST",
                      headers: { 
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                      },
                      body: JSON.stringify(pdfLayout),
                    });
                    if (!res.ok) {
                      setFileLayoutStatus("error");
                      setTimeout(() => setFileLayoutStatus("idle"), 2000);
                      return;
                    }
                    setFileLayoutStatus("saved");
                    setTimeout(() => setFileLayoutStatus("idle"), 1200);
                  } catch {
                    setFileLayoutStatus("error");
                    setTimeout(() => setFileLayoutStatus("idle"), 2000);
                  }
                }}
                className="px-2 py-1 text-xs rounded-sm bg-action hover:bg-action-hover border border-ink text-canvas"
              >
                Save layout
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    setFileLayoutStatus("loading");
                    const token = await user?.getIdToken();
                    const res = await fetch("/api/pdf-layout", {
                      headers: { "Authorization": `Bearer ${token}` }
                    });
                    if (!res.ok) {
                      setFileLayoutStatus("error");
                      setTimeout(() => setFileLayoutStatus("idle"), 2000);
                      return;
                    }
                    const data = (await res.json()) as unknown;
                    setPdfLayout(loadPdfLayoutFromUnknown(data));
                    setFileLayoutStatus("loaded");
                    setTimeout(() => setFileLayoutStatus("idle"), 1200);
                  } catch {
                    setFileLayoutStatus("error");
                    setTimeout(() => setFileLayoutStatus("idle"), 2000);
                  }
                }}
                className="px-2 py-1 text-xs rounded-sm bg-canvas border border-line hover:bg-surface text-ink"
              >
                Revert to saved
              </button>
              <button
                type="button"
                onClick={() => setPdfLayout(getDefaultGamesheetPdfLayout())}
                className="px-2 py-1 text-xs rounded-sm bg-canvas border border-line hover:bg-surface text-ink"
              >
                Reset defaults
              </button>
              <div className="text-xs text-muted min-w-[90px] text-right">
                {fileLayoutStatus === "saving"
                  ? "Saving..."
                  : fileLayoutStatus === "saved"
                    ? "Saved"
                    : fileLayoutStatus === "loading"
                      ? "Loading..."
                      : fileLayoutStatus === "loaded"
                        ? "Loaded"
                        : fileLayoutStatus === "error"
                          ? "Error"
                          : ""}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={showPdfPreview}
                onChange={(e) => setShowPdfPreview(e.target.checked)}
                className="accent-ink"
              />
              Live preview
            </label>
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={previewDebug}
                onChange={(e) => setPreviewDebug(e.target.checked)}
                className="accent-ink"
                disabled={!showPdfPreview}
              />
              Debug grid
            </label>
            <label className="flex items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={useSampleData}
                onChange={(e) => setUseSampleData(e.target.checked)}
                className="accent-ink"
                disabled={!showPdfPreview}
              />
              Show sample data
            </label>
            <div className="ml-auto text-xs text-muted">
              {showPdfPreview ? (isGeneratingPreview ? "Updating preview..." : "Preview ready") : "Preview off"}
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDropTarget(true);
            }}
            onDragLeave={() => setIsDropTarget(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDropTarget(false);
              void handleTemplateFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-sm border border-dashed p-3 text-xs transition-colors ${
              isDropTarget ? "border-ink bg-surface" : "border-line bg-canvas"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-ink">
                  {templateStatus === "uploading"
                    ? "Uploading template..."
                    : pdfLayout.templateUrl
                      ? "Using your uploaded blank template"
                      : "Using the built-in blank template"}
                </div>
                <div className="text-muted">Drop a blank gamesheet PDF here to use your own.</div>
              </div>
              <div className="flex items-center gap-2">
                <label className="px-2 py-1 rounded-sm bg-canvas border border-line hover:bg-surface text-ink cursor-pointer">
                  Choose PDF
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      void handleTemplateFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                {pdfLayout.templateUrl && (
                  <button
                    type="button"
                    onClick={() => setPdfLayout((prev) => ({ ...prev, templateUrl: undefined }))}
                    className="px-2 py-1 rounded-sm bg-canvas border border-line hover:bg-surface text-ink"
                  >
                    Use built-in
                  </button>
                )}
              </div>
            </div>
            {templateError && (
              <div className="mt-2 rounded-sm border border-danger bg-canvas px-2 py-1 text-danger">
                {templateError}
              </div>
            )}
          </div>

          {showPdfPreview && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 rounded-sm border border-line bg-canvas p-2">
                <span className="text-xs font-semibold text-muted mr-1">Show handles for</span>
                <button
                  type="button"
                  onClick={() => setVisibleGroups([])}
                  className={`px-2 py-0.5 rounded-sm text-xs border ${
                    visibleGroups.length === 0
                      ? "bg-ink border-ink text-canvas"
                      : "bg-canvas border-line text-ink hover:bg-surface"
                  }`}
                >
                  All
                </button>
                {ANCHOR_GROUPS.map((group) => {
                  const active = visibleGroups.includes(group);
                  return (
                    <button
                      key={group}
                      type="button"
                      onClick={() =>
                        setVisibleGroups((prev) =>
                          active ? prev.filter((g) => g !== group) : [...prev, group],
                        )
                      }
                      className={`px-2 py-0.5 rounded-sm text-xs border ${
                        active
                          ? "bg-ink border-ink text-canvas"
                          : "bg-canvas border-line text-ink hover:bg-surface"
                      }`}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>
              <div className="rounded-sm border border-line bg-canvas p-2">
                <PdfLayoutCanvas
                  pdfBytes={previewBytes}
                  layout={pdfLayout}
                  onChange={setPdfLayout}
                  visibleGroups={visibleGroups}
                />
              </div>
              <div className="text-xs text-muted">
                Drag a handle to move its column. Dragging up or down moves the whole row.
                Arrow keys nudge by 1pt, Shift+arrow by 10pt.
              </div>
            </div>
          )}

          <details className="rounded-sm border border-line bg-canvas p-3">
          <summary className="cursor-pointer text-xs font-semibold text-ink select-none">
            Fine-tune coordinates
            <span className="ml-2 font-normal text-muted">
              every position as a number, for nudges the handles can't hit precisely
            </span>
          </summary>
          <div className="mt-3">

          <div className="grid grid-cols-1 min-[760px]:grid-cols-3 gap-3">
            {PAGE_FIELDS.map((field) => (
              <LayoutFieldInput key={field.path} field={field} layout={pdfLayout} onChange={setPdfLayout} small={false} />
            ))}
          </div>

          <div className="mt-4 border border-line rounded-sm p-3">
            <div className="text-xs font-semibold text-ink mb-2">{TEAM_NAMES_SECTION.title}</div>
            <div className="grid grid-cols-1 min-[760px]:grid-cols-3 gap-3">
              {TEAM_NAMES_SECTION.fields.map((field) => (
                <LayoutFieldInput key={field.path} field={field} layout={pdfLayout} onChange={setPdfLayout} />
              ))}
            </div>
          </div>

          {SECTION_ROWS.map((row) => (
            <div key={row[0].title} className="mt-4 grid grid-cols-1 min-[760px]:grid-cols-2 gap-4">
              {row.map((section) => (
                <div key={section.title} className="border border-line rounded-sm p-3">
                  <div className="text-xs font-semibold text-ink mb-2">{section.title}</div>
                  <div className="grid grid-cols-2 gap-2">
                    {section.fields.map((field) => (
                      <LayoutFieldInput key={field.path} field={field} layout={pdfLayout} onChange={setPdfLayout} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}

          <div className="mt-3 text-xs text-muted">
            Tip: turn on <span className="tabular-nums">Debug grid</span> above, then adjust scale/offset until the grid matches
            the template boxes. Settings persist in this browser.
          </div>

          </div>
          </details>
    </Panel>
  );
}
