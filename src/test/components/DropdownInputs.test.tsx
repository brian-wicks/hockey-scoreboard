import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, act } from "@testing-library/react";
import React from "react";
import { PenaltyReasonInput, SearchDropdownInput, popoverPosition, useDropdownPlacement } from "../../components/control-panel/DropdownInputs";

beforeEach(() => {
  // Run animation frames on the next tick: soon enough for scrollOptionIntoView, and
  // without recursing forever through useDropdownPlacement's frame-by-frame loop.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));

  // jsdom doesn't implement this; components call it while navigating options.
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  }
});

describe("useDropdownPlacement", () => {
  it("drops up when there is not enough space below", async () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({
        top: 300,
        bottom: 380,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as any;

    Object.defineProperty(window, "innerHeight", { value: 420, configurable: true });

    function Harness() {
      const { containerRef, dropUp, maxHeight } = useDropdownPlacement(true);
      return (
        <div>
          <div ref={containerRef} data-testid="container" />
          <div data-testid="dropUp">{String(dropUp)}</div>
          <div data-testid="maxHeight">{String(maxHeight)}</div>
        </div>
      );
    }

    render(<Harness />);

    // allow effect to run
    await act(async () => {});
    expect(screen.getByTestId("dropUp").textContent).toBe("true");
    expect(Number(screen.getByTestId("maxHeight").textContent)).toBeGreaterThanOrEqual(120);

    HTMLElement.prototype.getBoundingClientRect = original;
  });
});

describe("useDropdownPlacement with the on-screen keyboard", () => {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
  let fieldTop = 0;

  beforeEach(() => {
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ top: fieldTop, bottom: fieldTop + 30, left: 40, right: 200, width: 160, height: 30, x: 40, y: fieldTop, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true });
  });

  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    if (originalViewport) Object.defineProperty(window, "visualViewport", originalViewport);
    else delete (window as { visualViewport?: unknown }).visualViewport;
  });

  function Harness() {
    const { containerRef, dropUp, coords } = useDropdownPlacement(true);
    return (
      <div>
        <div ref={containerRef} />
        <div data-testid="placement">{coords ? `${dropUp ? "up" : "down"}@${coords.top}` : "none"}</div>
      </div>
    );
  }

  it("doesn't count the space behind the keyboard as room below the field", async () => {
    // The page is 1000px tall, but the keyboard leaves only the top 500px visible.
    Object.defineProperty(window, "visualViewport", { value: { offsetTop: 0, height: 500 }, configurable: true });
    fieldTop = 400;

    render(<Harness />);
    await act(async () => {});

    // Above the field, with its bottom edge 4px over the field (see popoverPosition).
    expect(screen.getByTestId("placement").textContent).toBe("up@396");
  });

  it("follows the field when Safari scrolls it into view without a scroll event", async () => {
    Object.defineProperty(window, "visualViewport", { value: { offsetTop: 0, height: 1000 }, configurable: true });
    fieldTop = 700;

    render(<Harness />);
    await act(async () => {});
    expect(screen.getByTestId("placement").textContent).toBe("down@734");

    fieldTop = 200;
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect(screen.getByTestId("placement").textContent).toBe("down@234");
  });

  it("anchors a drop-up list by its bottom edge with a transform instead of CSS bottom", () => {
    expect(popoverPosition({ left: 10, top: 396 }, true)).toEqual({ left: 10, top: 396, transform: "translateY(-100%)" });
    expect(popoverPosition({ left: 10, top: 734 }, false)).toEqual({ left: 10, top: 734 });
  });
});

describe("PenaltyReasonInput", () => {
  it("filters and selects an option with keyboard", () => {
    const onChange = vi.fn();
    render(<PenaltyReasonInput value="" onChange={onChange} inputClassName="x" />);

    const input = screen.getByPlaceholderText("Infraction");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "TRI" } });

    // should have matches; select with Enter
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalled();
    // most penalty codes are 2-4 letters; selection should be short
    expect(String(onChange.mock.calls.at(-1)?.[0] ?? "")).toMatch(/^[A-Z0-9]{2,6}$/);
  });

  it("shows 'No matches' when filter eliminates all options", () => {
    const onChange = vi.fn();
    render(<PenaltyReasonInput value="" onChange={onChange} inputClassName="x" />);
    const input = screen.getByPlaceholderText("Infraction");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "zzzz-not-a-penalty" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });
});

describe("SearchDropdownInput", () => {
  it("allows selecting an option with mouse and commits on blur", () => {
    const onChange = vi.fn();
    render(
      <SearchDropdownInput
        value=""
        onChange={onChange}
        inputClassName="x"
        placeholder="Player"
        options={[
          { value: "99", label: "Gretzky" },
          { value: "66", label: "Lemieux" },
        ]}
      />,
    );

    const input = screen.getByPlaceholderText("Player");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "gre" } });

    // Click the option (onMouseDown is used to avoid blur)
    fireEvent.mouseDown(screen.getByText(/99/i));
    expect(onChange).toHaveBeenCalledWith("99");

    // Blur should also commit whatever is in the inputValue.
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalled();
  });
});
