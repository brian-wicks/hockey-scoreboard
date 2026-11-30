import type { GamesheetPdfLayout } from "../../utils/gamesheetPdf";

/**
 * Every number and alignment in the gamesheet layout that the "Fine-tune coordinates" section
 * lets the operator edit, grouped the way the section shows them.
 */

export type Align = "left" | "center" | "right";

/**
 * What an empty or zero entry turns into: 0, 1, or the value the field had before. Sizes and
 * line heights keep their value, so clearing the box to type a new number doesn't collapse the
 * text on the sheet.
 */
type WhenEmpty = "zero" | "one" | "keep";

export type LayoutField =
  | {
      kind: "number";
      label: string;
      /** Dot path into the layout, such as "awayGoals.cols.timeX". */
      path: string;
      step?: string;
      whenEmpty: WhenEmpty;
      /** The smallest value the field accepts. */
      min?: number;
      /** What the box shows when the layout has no value. */
      shownWhenUnset?: number;
    }
  | {
      kind: "align";
      label: string;
      path: string;
      /** Read when `path` has no value, before falling back to left. */
      fallbackPath?: string;
    };

export interface LayoutSection {
  title: string;
  fields: LayoutField[];
}

const x = (label: string, path: string): LayoutField => ({ kind: "number", label, path, whenEmpty: "zero" });
const total = (label: string, path: string): LayoutField => ({ ...x(label, path), shownWhenUnset: 0 } as LayoutField);
const size = (label: string, path: string): LayoutField => ({ kind: "number", label, path, step: "0.5", whenEmpty: "keep" });
const maxLines = (path: string): LayoutField => ({ kind: "number", label: "Max lines", path, whenEmpty: "keep", min: 1 });
const align = (label: string, path: string, fallbackPath?: string): LayoutField => ({ kind: "align", label, path, fallbackPath });

type Side = "away" | "home";
const sideName = (side: Side) => (side === "away" ? "Away" : "Home");

/** Scale and offset, shown above the boxes. */
export const PAGE_FIELDS: LayoutField[] = [
  { kind: "number", label: "Scale", path: "scale", step: "0.01", whenEmpty: "one" },
  { kind: "number", label: "Offset X", path: "offsetX", step: "1", whenEmpty: "zero" },
  { kind: "number", label: "Offset Y", path: "offsetY", step: "1", whenEmpty: "zero" },
];

export const TEAM_NAMES_SECTION: LayoutSection = {
  title: "Team names",
  fields: [
    { kind: "number", label: "Home X", path: "teamNames.homeX", step: "1", whenEmpty: "keep" },
    { kind: "number", label: "Home Y from top", path: "teamNames.homeYFromTop", whenEmpty: "keep" },
    size("Name font size", "teamNames.size"),
    align("Alignment", "teamNames.align"),
    { kind: "number", label: "Away X", path: "teamNames.awayX", step: "1", whenEmpty: "keep" },
    { kind: "number", label: "Away Y from top", path: "teamNames.awayYFromTop", whenEmpty: "keep" },
  ],
};

function rosterSection(side: Side): LayoutSection {
  const s = `${side}Roster`;
  return {
    title: `${sideName(side)} roster`,
    fields: [
      x("# X", `${s}.numX`),
      x("Name X", `${s}.nameX`),
      x("G X", `${s}.goalsX`),
      x("A X", `${s}.assistsX`),
      x("PIM X", `${s}.pimX`),
      x("Y from top", `${s}.yFromTop`),
      size("Line height", `${s}.lineHeight`),
      size("Font size", `${s}.size`),
      maxLines(`${s}.maxLines`),
      align("# align", `${s}.numAlign`),
      align("Name align", `${s}.nameAlign`),
      align("G align", `${s}.goalsAlign`),
      align("A align", `${s}.assistsAlign`),
      align("PIM align", `${s}.pimAlign`),
    ],
  };
}

function goalsSection(side: Side): LayoutSection {
  const s = `${side}Goals`;
  return {
    title: `${sideName(side)} goals`,
    fields: [
      x("X", `${s}.cols.timeX`),
      x("Scorer # X", `${s}.cols.scorerX`),
      x("Assist 1 X", `${s}.cols.assist1X`),
      x("Assist 2 X", `${s}.cols.assist2X`),
      x("Y from top", `${s}.yFromTop`),
      size("Line height", `${s}.lineHeight`),
      size("Font size", `${s}.size`),
      maxLines(`${s}.maxLines`),
      align("Time align", `${s}.aligns.time`),
      align("Scorer align", `${s}.aligns.scorer`),
      align("A1 align", `${s}.aligns.assist1`),
      align("A2 align", `${s}.aligns.assist2`),
    ],
  };
}

function penaltiesSection(side: Side): LayoutSection {
  const s = `${side}Penalties`;
  return {
    title: `${sideName(side)} penalties`,
    fields: [
      x("Player # X", `${s}.cols.playerNumX`),
      x("PIM X", `${s}.cols.pimX`),
      x("Offence X", `${s}.cols.offenceX`),
      x("Given X", `${s}.cols.givenX`),
      x("Start X", `${s}.cols.startX`),
      x("End X", `${s}.cols.endX`),
      align("Player # align", `${s}.aligns.playerNum`),
      align("PIM align", `${s}.aligns.pim`),
      align("Offence align", `${s}.aligns.offence`),
      align("Given align", `${s}.aligns.given`),
      align("Start align", `${s}.aligns.start`),
      align("End align", `${s}.aligns.end`),
      x("Y from top", `${s}.yFromTop`),
      size("Line height", `${s}.lineHeight`),
      size("Font size", `${s}.size`),
      maxLines(`${s}.maxLines`),
    ],
  };
}

const SHOTS_SECTION: LayoutSection = {
  title: "Shots on goal",
  fields: [
    { kind: "number", label: "Home X", path: "homeShots.x", step: "1", whenEmpty: "keep" },
    { kind: "number", label: "Away X", path: "awayShots.x", step: "1", whenEmpty: "keep" },
    x("Home Y from top", "homeShots.yFromTop"),
    size("Home font size", "homeShots.size"),
    align("Home align", "homeShots.align"),
    x("Away Y from top", "awayShots.yFromTop"),
    size("Away font size", "awayShots.size"),
    align("Away align", "awayShots.align"),
  ],
};

const periodColumns = (s: string) => [
  x("P1 X", `${s}.cols.p1X`),
  x("P2 X", `${s}.cols.p2X`),
  x("P3 X", `${s}.cols.p3X`),
  x("OT X", `${s}.cols.otX`),
  total("Total X (0=off)", `${s}.cols.totalX`),
];

function periodGoalsSection(side: Side): LayoutSection {
  const s = `${side}PeriodGoals`;
  const label = `${side}PeriodLabel`;
  return {
    title: `${sideName(side)} goals by period`,
    fields: [
      x("Label X", `${label}.goalsX`),
      ...periodColumns(s),
      x("Y from top", `${s}.yFromTop`),
      size("Font size", `${s}.size`),
      align("Align", `${s}.align`),
      size("Label size", `${label}.size`),
      align("Label align", `${label}.align`),
    ],
  };
}

function periodPimSection(side: Side): LayoutSection {
  const s = `${side}PeriodPim`;
  const label = `${side}PeriodLabel`;
  return {
    title: `${sideName(side)} PIM by period`,
    fields: [
      x("Label X", `${label}.pimX`),
      ...periodColumns(s),
      x("Y from top", `${s}.yFromTop`),
      size("Font size", `${s}.size`),
      align("Align", `${s}.align`),
      align("Label align", `${label}.pimAlign`, `${label}.align`),
    ],
  };
}

function nmRosterSection(side: Side): LayoutSection {
  const s = `${side}NmRoster`;
  return {
    title: `${sideName(side)} NM roster`,
    fields: [
      x("Num X", `${s}.cols.numX`),
      x("Name X", `${s}.cols.nameX`),
      x("Time X", `${s}.cols.timeX`),
      ...periodColumns(s),
      x("Y from top", `${s}.yFromTop`),
      size("Line height", `${s}.lineHeight`),
      size("Font size", `${s}.size`),
      maxLines(`${s}.maxLines`),
      align("Num align", `${s}.aligns.num`),
      align("Name align", `${s}.aligns.name`),
      align("Time align", `${s}.aligns.time`),
      align("P1 align", `${s}.aligns.p1`),
    ],
  };
}

const ADVANCED_SECTION: LayoutSection = {
  title: "Advanced",
  fields: [
    { kind: "number", label: "Right column X ratio", path: "rightColumnXRatio", step: "0.01", whenEmpty: "keep" },
    { kind: "number", label: "Debug grid step", path: "debugGridStep", step: "10", whenEmpty: "keep", min: 10 },
  ],
};

/** The boxes below the team names, a row at a time, away team first. */
export const SECTION_ROWS: LayoutSection[][] = [
  [rosterSection("away"), rosterSection("home")],
  [goalsSection("away"), goalsSection("home")],
  [penaltiesSection("away"), penaltiesSection("home")],
  [SHOTS_SECTION],
  [periodGoalsSection("away"), periodGoalsSection("home")],
  [periodPimSection("away"), periodPimSection("home")],
  [nmRosterSection("away"), nmRosterSection("home")],
  [ADVANCED_SECTION],
];

/** Reads a value from the layout by dot path. */
export function getLayoutValue(layout: GamesheetPdfLayout, path: string): unknown {
  let value: unknown = layout;
  for (const key of path.split(".")) {
    value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  }
  return value;
}

/** A copy of the layout with one value changed, copying each object along the path. */
export function setLayoutValue(layout: GamesheetPdfLayout, path: string, value: unknown): GamesheetPdfLayout {
  const set = (target: unknown, keys: string[]): Record<string, unknown> => {
    const [key, ...rest] = keys;
    const current = (target && typeof target === "object" ? target : {}) as Record<string, unknown>;
    return { ...current, [key]: rest.length === 0 ? value : set(current[key], rest) };
  };
  return set(layout, path.split(".")) as unknown as GamesheetPdfLayout;
}

/** The layout after the operator types `input` into a number field. */
export function applyNumberInput(
  layout: GamesheetPdfLayout,
  field: Extract<LayoutField, { kind: "number" }>,
  input: string,
): GamesheetPdfLayout {
  const fallback = field.whenEmpty === "zero" ? 0 : field.whenEmpty === "one" ? 1 : getLayoutValue(layout, field.path);
  let next = Number(input) || fallback;
  if (field.min !== undefined) next = Math.max(field.min, next as number);
  return setLayoutValue(layout, field.path, next);
}

export function shownNumber(layout: GamesheetPdfLayout, field: Extract<LayoutField, { kind: "number" }>) {
  const value = getLayoutValue(layout, field.path) as number | undefined;
  return value ?? field.shownWhenUnset;
}

export function shownAlign(layout: GamesheetPdfLayout, field: Extract<LayoutField, { kind: "align" }>): Align {
  const value = getLayoutValue(layout, field.path) ?? (field.fallbackPath ? getLayoutValue(layout, field.fallbackPath) : undefined);
  return (value as Align | undefined) ?? "left";
}
