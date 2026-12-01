import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TeamEditModal from "../../components/team/TeamEditModal";
import TeamImportModal from "../../components/team/TeamImportModal";
import { useStore } from "../../store";

vi.mock("../../store", () => ({
  useStore: vi.fn(),
}));

const existingTeam = {
  name: "Boston Bruins",
  team: { name: "Boston Bruins", abbreviation: "BOS", logo: "", color: "#ffb81c", players: [] },
  updatedAt: Date.now(),
};

const nameInput = () => screen.getByText("Team name").nextElementSibling as HTMLInputElement;

/** Types into a field the way a person does: focused, so the modal's blur-then-act path runs. */
function typeInto(input: HTMLInputElement, value: string) {
  input.focus();
  fireEvent.change(input, { target: { value } });
}

describe("form modals and the keyboard", () => {
  const saveTeamToLibrary = vi.fn().mockResolvedValue(undefined);
  const deleteTeamFromLibrary = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useStore).mockReturnValue({
      user: { uid: "123", getIdToken: vi.fn().mockResolvedValue("token") },
      teamLibrary: [existingTeam],
      saveTeamToLibrary,
      deleteTeamFromLibrary,
    } as any);
  });

  it("saves a new team when Enter is pressed in the name field", async () => {
    const onClose = vi.fn();
    render(<TeamEditModal entry={null} onClose={onClose} />);

    typeInto(nameInput(), "New Team");
    fireEvent.keyDown(nameInput(), { key: "Enter" });

    await waitFor(() => expect(saveTeamToLibrary).toHaveBeenCalledWith("New Team", expect.objectContaining({ name: "New Team" })));
    expect(onClose).toHaveBeenCalled();
  });

  it("applies the same check as the Save button when Enter is pressed without a name", async () => {
    render(<TeamEditModal entry={null} onClose={vi.fn()} />);

    fireEvent.keyDown(document.body, { key: "Enter" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Team name is required.");
    expect(saveTeamToLibrary).not.toHaveBeenCalled();
  });

  it("closes straight away on Escape when nothing has been entered", async () => {
    const onClose = vi.fn();
    render(<TeamEditModal entry={existingTeam} onClose={onClose} />);

    fireEvent.keyDown(document.body, { key: "Escape" });

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("asks before Escape throws away typed changes, and a second Escape keeps editing", async () => {
    const onClose = vi.fn();
    render(<TeamEditModal entry={existingTeam} onClose={onClose} />);

    typeInto(nameInput(), "Boston B's");
    fireEvent.keyDown(nameInput(), { key: "Escape" });

    expect(await screen.findByText("Discard your changes?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Escape on the question only closes the question.
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Discard your changes?")).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    expect(nameInput().value).toBe("Boston B's");

    // The close button asks too, and Discard closes.
    fireEvent.click(screen.getByLabelText("Close"));
    fireEvent.click(await screen.findByText("Discard"));
    expect(onClose).toHaveBeenCalled();
    expect(saveTeamToLibrary).not.toHaveBeenCalled();
  });

  it("leaves Escape to an open colour picker", async () => {
    const onClose = vi.fn();
    render(<TeamEditModal entry={existingTeam} onClose={onClose} />);

    fireEvent.click(screen.getByLabelText("Team color swatch"))
    expect(screen.getByLabelText("Team color swatch")).toHaveAttribute("aria-expanded", "true");;
    fireEvent.keyDown(document.body, { key: "Escape" });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByLabelText("Team color swatch")).toHaveAttribute("aria-expanded", "false");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes the import window on Escape before any files are chosen", async () => {
    const onClose = vi.fn();
    render(<TeamImportModal onClose={onClose} />);

    fireEvent.keyDown(document.body, { key: "Escape" });

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
