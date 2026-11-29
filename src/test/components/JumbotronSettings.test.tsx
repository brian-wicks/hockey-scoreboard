import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import JumbotronSettings from "../../components/control-panel/JumbotronSettings";
import type { GameState } from "../../store";

const updateState = vi.fn();

const state = (extra: Partial<GameState> = {}) =>
  ({ jumbotronGradientsEnabled: true, ...extra }) as GameState;

describe("JumbotronSettings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("starts on full screen with the redesigned jumbotron", () => {
    render(<JumbotronSettings gameState={state()} updateState={updateState} />);
    expect(screen.getByRole("radio", { name: /Full screen/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /Redesigned jumbotron/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Setting up at the rink")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Match screen pixels/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open jumbotron/ })).toHaveAttribute("href", "/jumbotron");
  });

  it("offers the original design on a full screen too", () => {
    render(<JumbotronSettings gameState={state()} updateState={updateState} />);
    fireEvent.click(screen.getByRole("radio", { name: /Original design/ }));
    expect(updateState).toHaveBeenCalledWith({ jumbotronDesign: "rink" });
  });

  it("switches to the rink LED corner", () => {
    render(<JumbotronSettings gameState={state()} updateState={updateState} />);
    fireEvent.click(screen.getByRole("radio", { name: /Rink LED corner/ }));
    expect(updateState).toHaveBeenCalledWith({ jumbotronLayout: "rink" });
  });

  it("toggles team colour gradients", () => {
    render(<JumbotronSettings gameState={state()} updateState={updateState} />);
    fireEvent.click(screen.getByLabelText(/Team colour gradients/));
    expect(updateState).toHaveBeenCalledWith({ jumbotronGradientsEnabled: false });
  });

  it("shows the corner options and setup steps in the corner layout", () => {
    render(<JumbotronSettings gameState={state({ jumbotronLayout: "rink" })} updateState={updateState} />);
    const radios = screen.getAllByRole("radio").map((radio) => radio.textContent);
    expect(radios.findIndex((t) => t?.includes("Redesigned jumbotron"))).toBeLessThan(
      radios.findIndex((t) => t?.includes("Original design"))
    );
    expect(screen.getByRole("radio", { name: /Redesigned jumbotron/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Setting up at the rink")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /Original design/ }));
    expect(updateState).toHaveBeenCalledWith({ jumbotronDesign: "rink" });

    const pixels = screen.getByLabelText(/Match screen pixels/);
    expect(pixels).toBeChecked();
    fireEvent.click(pixels);
    expect(updateState).toHaveBeenCalledWith({ jumbotronMatchScreenPixels: false });
  });

  it("disables gradients for the original design, which has none", () => {
    const { rerender } = render(
      <JumbotronSettings gameState={state({ jumbotronLayout: "rink" })} updateState={updateState} />
    );
    expect(screen.getByLabelText(/Team colour gradients/)).toBeEnabled();

    rerender(
      <JumbotronSettings
        gameState={state({ jumbotronLayout: "rink", jumbotronDesign: "rink" })}
        updateState={updateState}
      />
    );
    expect(screen.getByLabelText(/Team colour gradients/)).toBeDisabled();
  });

  describe("board size slider", () => {
    afterEach(() => vi.useRealTimers());

    it("only shows in the corner layout", () => {
      render(<JumbotronSettings gameState={state()} updateState={updateState} />);
      expect(screen.queryByLabelText("Board size")).not.toBeInTheDocument();
    });

    it("shows the size as a percentage and in pixels, keeping 800x360's shape", () => {
      render(
        <JumbotronSettings gameState={state({ jumbotronLayout: "rink", jumbotronCornerScale: 1.05 })} updateState={updateState} />
      );
      expect(screen.getByLabelText("Board size")).toHaveValue("1.05");
      expect(screen.getByText("105.0%")).toBeInTheDocument();
      expect(screen.getByText(/840 × 378/)).toBeInTheDocument();
    });

    it("limits how often it sends while dragging, and always sends where it stopped", () => {
      vi.useFakeTimers();
      render(<JumbotronSettings gameState={state({ jumbotronLayout: "rink" })} updateState={updateState} />);
      const slider = screen.getByLabelText("Board size");

      fireEvent.change(slider, { target: { value: "1.01" } });
      fireEvent.change(slider, { target: { value: "1.02" } });
      fireEvent.change(slider, { target: { value: "1.03" } });
      expect(updateState).toHaveBeenCalledTimes(1);
      expect(updateState).toHaveBeenLastCalledWith({ jumbotronCornerScale: 1.01 });

      vi.advanceTimersByTime(150);
      expect(updateState).toHaveBeenCalledTimes(2);
      expect(updateState).toHaveBeenLastCalledWith({ jumbotronCornerScale: 1.03 });
    });

    it("moves 1% at a time with Shift and an arrow key", () => {
      render(
        <JumbotronSettings gameState={state({ jumbotronLayout: "rink", jumbotronCornerScale: 1.005 })} updateState={updateState} />
      );
      const slider = screen.getByLabelText("Board size");
      fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
      expect(updateState).toHaveBeenLastCalledWith({ jumbotronCornerScale: 1.015 });
      expect(slider).toHaveValue("1.015");
    });

    it("leaves plain arrow keys to the slider's own 0.1% steps", () => {
      render(<JumbotronSettings gameState={state({ jumbotronLayout: "rink" })} updateState={updateState} />);
      const event = fireEvent.keyDown(screen.getByLabelText("Board size"), { key: "ArrowRight" });
      expect(event).toBe(true);
      expect(updateState).not.toHaveBeenCalled();
    });

    it("stops at the end of the range with Shift held", () => {
      render(
        <JumbotronSettings gameState={state({ jumbotronLayout: "rink", jumbotronCornerScale: 0.755 })} updateState={updateState} />
      );
      fireEvent.keyDown(screen.getByLabelText("Board size"), { key: "ArrowDown", shiftKey: true });
      expect(updateState).toHaveBeenLastCalledWith({ jumbotronCornerScale: 0.75 });
    });

    it("goes back to the middle, 100%, on a double-click", () => {
      render(
        <JumbotronSettings gameState={state({ jumbotronLayout: "rink", jumbotronCornerScale: 1.2 })} updateState={updateState} />
      );
      fireEvent.doubleClick(screen.getByLabelText("Board size"));
      expect(updateState).toHaveBeenLastCalledWith({ jumbotronCornerScale: 1 });
    });

    it("resets to 100%", () => {
      render(
        <JumbotronSettings gameState={state({ jumbotronLayout: "rink", jumbotronCornerScale: 0.9 })} updateState={updateState} />
      );
      fireEvent.click(screen.getByRole("button", { name: "Reset to 100%" }));
      expect(updateState).toHaveBeenCalledWith({ jumbotronCornerScale: 1 });
      expect(screen.getByRole("button", { name: "Reset to 100%" })).toBeDisabled();
    });
  });
});
