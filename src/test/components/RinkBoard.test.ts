import { describe, expect, it } from "vitest";
import { rinkPeriodNumber } from "../../components/jumbotron/RinkBoard";

describe("rinkPeriodNumber", () => {
  it("keeps only the number of a numbered period", () => {
    expect(rinkPeriodNumber("1st")).toBe("1");
    expect(rinkPeriodNumber("2nd")).toBe("2");
    expect(rinkPeriodNumber("3rd")).toBe("3");
  });

  it("passes other periods through in capitals", () => {
    expect(rinkPeriodNumber("OT")).toBe("OT");
    expect(rinkPeriodNumber("so")).toBe("SO");
    expect(rinkPeriodNumber(undefined)).toBe("");
  });
});
