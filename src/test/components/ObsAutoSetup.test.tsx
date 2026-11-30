import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OBSSetupGuide from "../../components/control-panel/OBSSetupGuide";
import { isLocalMode } from "../../lib/localMode";

vi.mock("../../store", () => {
  const user = { getIdToken: async () => "token" };
  const state = { user, login: vi.fn() };
  const useStore = (selector: (s: typeof state) => unknown) => selector(state);
  useStore.getState = () => state;
  return { useStore };
});
vi.mock("../../lib/localMode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/localMode")>()),
  isLocalMode: vi.fn(() => true),
}));

const respond = (status: number, body: object) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);

const notSetUp = { connected: false, port: 4455, hasPassword: false, lastSync: null };
const setUp = { connected: true, port: 4455, hasPassword: true, lastSync: { at: 1, ok: true } };

describe("OBS setup in the desktop app", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.mocked(isLocalMode).mockReturnValue(true);
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
  });

  afterEach(cleanup);

  it("sets up OBS with the port and password", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === "POST" ? respond(200, { ...setUp, scenes: [] }) : respond(200, notSetUp),
    );
    render(<OBSSetupGuide isOpen onClose={() => {}} />);

    fireEvent.change(await screen.findByLabelText("Server password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up OBS" }));

    expect(await screen.findByText(/Done\. The scenes are in OBS\./)).toBeTruthy();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toMatch(/\/api\/obs\/setup$/);
    expect(JSON.parse(post[1].body)).toEqual({ port: 4455, password: "secret" });
  });

  it("shows why setup failed", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST" ? respond(502, { error: "Couldn't reach OBS." }) : respond(200, notSetUp),
    );
    render(<OBSSetupGuide isOpen onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up OBS" }));
    expect(await screen.findByText("Couldn't reach OBS.")).toBeTruthy();
  });

  it("keeps the saved password when setting up again", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST" ? respond(200, setUp) : respond(200, setUp),
    );
    render(<OBSSetupGuide isOpen onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up again" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(post[1].body)).toEqual({ port: 4455 });
  });

  it("still offers the steps for doing it by hand", async () => {
    fetchMock.mockImplementation(() => respond(200, notSetUp));
    render(<OBSSetupGuide isOpen onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set it up by hand" }));
    expect(screen.getByText("1. Get your overlay link")).toBeTruthy();
  });

  it("shows only the steps by hand on the website", async () => {
    vi.mocked(isLocalMode).mockReturnValue(false);
    render(<OBSSetupGuide isOpen onClose={() => {}} />);
    expect(screen.getByText("1. Get your overlay link")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up OBS" })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/obs"))).toBe(false);
  });
});
