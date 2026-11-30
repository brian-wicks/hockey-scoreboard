import { describe, expect, it } from "vitest";
import { findEdgeCuts } from "../../components/overlay/useLogoEdgeMask";

// An 8×4 logo box; the board's edge runs down the middle (between columns 3 and 4).
const W = 8;
const H = 4;
function alphaFrom(rows: string[]) {
  return rows.flatMap((row) => [...row].map((c) => (c === "#" ? 255 : c === "+" ? 128 : 0)));
}

describe("findEdgeCuts", () => {
  const logo = alphaFrom([
    "........", // nothing on this row
    "...##...", // solid right at the edge
    "..+.....", // only semi-transparent pixels, which don't count
    ".#....#.", // two arms of a star with a gap between them
  ]);

  it("stops a home board at the first solid pixel coming out from its inside", () => {
    // Home boards extend to the right, so they walk columns 7 → 4. Rows 0 and 2 have no
    // solid pixel, so they take the nearest row's cut (row 2 is level between 1 and 3,
    // and takes the one further in).
    expect(findEdgeCuts(logo, W, H, 0, 4, "home")).toEqual([0, 0, 2, 2]);
  });

  it("stops an away board at the first solid pixel coming out from its inside", () => {
    // Away boards extend to the left, so they walk columns 0 → 3.
    expect(findEdgeCuts(logo, W, H, 0, 4, "away")).toEqual([0, 0, 2, 2]);
  });

  it("lines the board's rows up with the middle of the logo", () => {
    expect(findEdgeCuts(logo, W, H, 1, 2, "home")).toEqual([0, 0]);
  });

  it("leaves the board alone when the logo has nothing solid beside it", () => {
    expect(findEdgeCuts(alphaFrom(["........", "..+.....", "........", "........"]), W, H, 0, 4, "home")).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("useLogoEdgeMask", () => {
  it("fetches logos from other sites through the server, and reads this site's logos directly", async () => {
    const { renderHook, waitFor } = await import("@testing-library/react");
    const { vi } = await import("vitest");
    const { useLogoEdgeMask } = await import("../../components/overlay/useLogoEdgeMask");
    const fetchProxied = vi.fn(async () => new Blob());

    renderHook(() => useLogoEdgeMask("https://buiha.org.uk/logo.png", "away", fetchProxied));
    await waitFor(() => expect(fetchProxied).toHaveBeenCalledWith("away", "https://buiha.org.uk/logo.png"));

    fetchProxied.mockClear();
    renderHook(() => useLogoEdgeMask("/uploads/user/logo.png", "home", fetchProxied));
    renderHook(() => useLogoEdgeMask("data:image/png;base64,AAAA", "home", fetchProxied));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchProxied).not.toHaveBeenCalled();
  });

  it("fetches the new logo when the team's logo changes, such as on switching games", async () => {
    const { renderHook, waitFor } = await import("@testing-library/react");
    const { vi } = await import("vitest");
    const { useLogoEdgeMask } = await import("../../components/overlay/useLogoEdgeMask");
    const fetchProxied = vi.fn(async () => new Blob());

    const { rerender } = renderHook(({ logo }) => useLogoEdgeMask(logo, "home", fetchProxied), {
      initialProps: { logo: "https://logos.example/metros.png" },
    });
    await waitFor(() => expect(fetchProxied).toHaveBeenCalledWith("home", "https://logos.example/metros.png"));

    rerender({ logo: "https://logos.example/wildcats.png" });
    await waitFor(() => expect(fetchProxied).toHaveBeenCalledWith("home", "https://logos.example/wildcats.png"));
  });
});
