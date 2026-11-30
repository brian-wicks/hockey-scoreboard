// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { fetchRemoteLogo, isPrivateAddress, MAX_LOGO_BYTES } from "../server/logoProxy";

const publicLookup = async () => [{ address: "93.184.216.34" }];

function imageResponse(body = "png-bytes", headers: Record<string, string> = {}) {
  return new Response(body, { status: 200, headers: { "content-type": "image/png", ...headers } });
}

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd12::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "localhost",
  ])("refuses %s", (address) => expect(isPrivateAddress(address)).toBe(true));

  it.each(["93.184.216.34", "172.32.0.1", "8.8.8.8", "2606:4700::1111"])("allows %s", (address) =>
    expect(isPrivateAddress(address)).toBe(false),
  );
});

describe("fetchRemoteLogo", () => {
  it("returns the image and its type", async () => {
    const fetch = vi.fn(async () => imageResponse());
    const result = await fetchRemoteLogo("https://logos.example/team.png", { fetch, lookup: publicLookup });
    expect(result.contentType).toBe("image/png");
    expect(result.body.toString()).toBe("png-bytes");
  });

  it("refuses hosts that resolve to a private address", async () => {
    const fetch = vi.fn();
    await expect(
      fetchRemoteLogo("https://internal.example/logo.png", { fetch, lookup: async () => [{ address: "10.0.0.5" }] }),
    ).rejects.toThrow("not allowed");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a redirect to a private address", async () => {
    const fetch = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }),
    );
    await expect(fetchRemoteLogo("https://logos.example/team.png", { fetch, lookup: publicLookup })).rejects.toThrow(
      "not allowed",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect to another public host", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://cdn.example/team.png" } }))
      .mockResolvedValueOnce(imageResponse());
    const result = await fetchRemoteLogo("https://logos.example/team.png", { fetch, lookup: publicLookup });
    expect(result.contentType).toBe("image/png");
    expect(fetch).toHaveBeenLastCalledWith(new URL("https://cdn.example/team.png"), expect.anything());
  });

  it("refuses anything that isn't an image, or is too big", async () => {
    const html = vi.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(fetchRemoteLogo("https://logos.example/", { fetch: html, lookup: publicLookup })).rejects.toThrow(
      "not an image",
    );
    const huge = vi.fn(async () => imageResponse("x", { "content-length": String(MAX_LOGO_BYTES + 1) }));
    await expect(
      fetchRemoteLogo("https://logos.example/big.png", { fetch: huge, lookup: publicLookup }),
    ).rejects.toThrow("too large");
  });

  it("refuses addresses that aren't http or https", async () => {
    await expect(fetchRemoteLogo("file:///etc/passwd", { fetch: vi.fn(), lookup: publicLookup })).rejects.toThrow(
      "http or https",
    );
  });
});
