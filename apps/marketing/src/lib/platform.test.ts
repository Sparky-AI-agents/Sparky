import { expect, it } from "vite-plus/test";

import { detectPlatform } from "./platform";

it.each([
  {
    name: "Android",
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36",
    maxTouchPoints: 5,
  },
  {
    // iPad Safari sends a desktop Mac user agent by default.
    name: "iPad with a desktop user agent",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15",
    maxTouchPoints: 5,
  },
])("$name visitors get no desktop download", ({ userAgent, maxTouchPoints }) => {
  expect(detectPlatform(userAgent, maxTouchPoints)).toBeNull();
});

it("macOS visitors get the mac download", () => {
  expect(
    detectPlatform(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15",
      0,
    ),
  ).toEqual({ os: "mac" });
});

it.each([
  {
    userAgent: "Mozilla/5.0 (X11; Linux aarch64; rv:128.0) Gecko/20100101 Firefox/128.0",
    arch: "arm64",
  },
  {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
    arch: undefined,
  },
])("Linux visitors keep the architecture their browser reports ($arch)", ({ userAgent, arch }) => {
  expect(detectPlatform(userAgent, 0)).toEqual({ os: "linux", arch });
});
