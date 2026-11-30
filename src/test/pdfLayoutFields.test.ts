import { describe, expect, it } from "vitest";
import { getDefaultGamesheetPdfLayout } from "../utils/gamesheetPdf";
import {
  applyNumberInput,
  getLayoutValue,
  PAGE_FIELDS,
  SECTION_ROWS,
  shownAlign,
  shownNumber,
  TEAM_NAMES_SECTION,
  type LayoutField,
} from "../components/control-panel/pdfLayoutFields";

const allFields = [...PAGE_FIELDS, ...TEAM_NAMES_SECTION.fields, ...SECTION_ROWS.flat().flatMap((s) => s.fields)];
const numberField = (path: string) =>
  allFields.find((f): f is Extract<LayoutField, { kind: "number" }> => f.kind === "number" && f.path === path)!;
const alignField = (path: string) =>
  allFields.find((f): f is Extract<LayoutField, { kind: "align" }> => f.kind === "align" && f.path === path)!;

describe("gamesheet layout fields", () => {
  const layout = getDefaultGamesheetPdfLayout();

  it("points every field at a value the default layout has", () => {
    expect(allFields).toHaveLength(177);
    for (const field of allFields) {
      if (field.kind === "number" && field.shownWhenUnset !== undefined) continue;
      expect(getLayoutValue(layout, field.path), field.path).toBeDefined();
    }
  });

  it("sets a nested value without touching the rest of the layout", () => {
    const next = applyNumberInput(layout, numberField("awayGoals.cols.scorerX"), "123");
    expect(next.awayGoals.cols.scorerX).toBe(123);
    expect(next.awayGoals.cols.timeX).toBe(layout.awayGoals.cols.timeX);
    expect(next.homeGoals).toBe(layout.homeGoals);
    expect(layout.awayGoals.cols.scorerX).not.toBe(123);
  });

  it("turns an empty entry into 0, 1 or the previous value, depending on the field", () => {
    expect(applyNumberInput(layout, numberField("awayRoster.numX"), "").awayRoster.numX).toBe(0);
    expect(applyNumberInput(layout, numberField("scale"), "").scale).toBe(1);
    expect(applyNumberInput(layout, numberField("awayRoster.size"), "").awayRoster.size).toBe(layout.awayRoster.size);
  });

  it("keeps max lines and the debug grid step above their minimums", () => {
    expect(applyNumberInput(layout, numberField("homeGoals.maxLines"), "-4").homeGoals.maxLines).toBe(1);
    expect(applyNumberInput(layout, numberField("debugGridStep"), "3").debugGridStep).toBe(10);
  });

  it("shows sensible values when the layout has none", () => {
    const bare = { ...layout, awayPeriodGoals: { ...layout.awayPeriodGoals, cols: { ...layout.awayPeriodGoals.cols, totalX: undefined } } };
    expect(shownNumber(bare, numberField("awayPeriodGoals.cols.totalX"))).toBe(0);
    const label = { ...layout, homePeriodLabel: { ...layout.homePeriodLabel, pimAlign: undefined, align: "right" as const } };
    expect(shownAlign(label, alignField("homePeriodLabel.pimAlign"))).toBe("right");
    const noAlign = { ...layout, teamNames: { ...layout.teamNames, align: undefined as never } };
    expect(shownAlign(noAlign, alignField("teamNames.align"))).toBe("left");
  });
});
