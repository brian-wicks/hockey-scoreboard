import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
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

  it("offers the rink scoreboard design on a full screen too", () => {
    render(<JumbotronSettings gameState={state()} updateState={updateState} />);
    fireEvent.click(screen.getByRole("radio", { name: /Rink scoreboard/ }));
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
      radios.findIndex((t) => t?.includes("Rink scoreboard"))
    );
    expect(screen.getByRole("radio", { name: /Redesigned jumbotron/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Setting up at the rink")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /Rink scoreboard/ }));
    expect(updateState).toHaveBeenCalledWith({ jumbotronDesign: "rink" });

    const pixels = screen.getByLabelText(/Match screen pixels/);
    expect(pixels).toBeChecked();
    fireEvent.click(pixels);
    expect(updateState).toHaveBeenCalledWith({ jumbotronMatchScreenPixels: false });
  });

  it("disables gradients for the rink scoreboard design, which has none", () => {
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
});
