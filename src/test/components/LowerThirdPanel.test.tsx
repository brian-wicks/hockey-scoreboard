import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import LowerThirdPanel from "../../components/control-panel/LowerThirdPanel";

describe("LowerThirdPanel Component", () => {
  const mockUpdateState = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders without overlay or jumbotron controls", () => {
    render(<LowerThirdPanel updateState={mockUpdateState} />);
    expect(screen.getByText("Lower third")).toBeInTheDocument();
    expect(screen.queryByText(/overlay$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/jumbotron/i)).not.toBeInTheDocument();
  });

  it("handles lower third inputs and toggle", () => {
    const lowerThird = { active: false, title: "Initial Title", subtitle: "Initial Subtitle" };
    render(<LowerThirdPanel updateState={mockUpdateState} lowerThird={lowerThird} />);

    fireEvent.click(screen.getByText("Show"));
    expect(mockUpdateState).toHaveBeenCalledWith({
      lowerThird: expect.objectContaining({ active: true }),
    });

    mockUpdateState.mockClear();
    const title = screen.getByPlaceholderText("Title");
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: "New Title" } });
    expect(mockUpdateState).not.toHaveBeenCalled();
    fireEvent.blur(title);
    expect(mockUpdateState).toHaveBeenCalledTimes(1);
    expect(mockUpdateState).toHaveBeenCalledWith({
      lowerThird: expect.objectContaining({ title: "New Title" }),
    });

    fireEvent.click(screen.getByText("Clear"));
    expect(mockUpdateState).toHaveBeenCalledWith({
      lowerThird: { active: false, title: "", subtitle: "" },
    });
  });

  it("starts on the card style and switches to the ticker", () => {
    render(<LowerThirdPanel updateState={mockUpdateState} />);
    expect(screen.getByRole("button", { name: "Card" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Ticker" }));
    expect(mockUpdateState).toHaveBeenCalledWith({ lowerThirdStyle: "ticker" });
  });
});
