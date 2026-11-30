// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { DATA_COLLECTION, filterOperatorBodies } from "../../instrument";
import { captureFromPosts, closeCapture, countEvents } from "./sentryCapture";

describe("Sentry request body capture", () => {
  afterEach(closeCapture);

  it("skips the body on operator routes before any scrubbing runs", async () => {
    const sent = await captureFromPosts("3f2b8c1e-9a47-4d21-8f6e-0c1d2e3f4a5b", { integrations: filterOperatorBodies });
    expect(countEvents(sent)).toBe(2);
    expect(sent.join()).not.toContain("123456");
    expect(sent.join()).toContain("kept-body");
  });

  it("sends no cookies, user details or PIN with the app's data collection settings", async () => {
    const sent = await captureFromPosts(
      "3f2b8c1e-9a47-4d21-8f6e-0c1d2e3f4a5b",
      { integrations: filterOperatorBodies, dataCollection: DATA_COLLECTION },
      { Cookie: "session=sdk-cookie-value", "X-Forwarded-For": "203.0.113.9" },
    );
    expect(countEvents(sent)).toBe(2);
    expect(sent.join()).not.toContain("sdk-cookie-value");
    expect(sent.join()).not.toContain("203.0.113.9");
    expect(sent.join()).not.toContain("123456");
    expect(sent.join()).toContain("kept-body");
  });
});
