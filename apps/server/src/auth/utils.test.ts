import { describe, expect, it } from "vite-plus/test";

import { deriveAuthClientMetadata, resolveSessionCookieName } from "./utils.ts";

describe("session cookie isolation", () => {
  it("isolates loopback web servers by port and server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/sparky-agent-one",
      environmentId: "environment-one",
      development: true,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/sparky-agent-two",
      environmentId: "environment-two",
      development: true,
    });

    expect(first).toMatch(/^sparky_session_5775_[a-f0-9]{12}$/);
    expect(second).toMatch(/^sparky_session_5775_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  // regression: #8085 isolate remote web session cookies
  it("isolates remote web servers by server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 3773,
      host: "192.168.1.50",
      instanceKey: "/srv/sparky-one",
      environmentId: "environment-one",
      development: false,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "192.168.1.50",
      instanceKey: "/srv/sparky-two",
      environmentId: "environment-two",
      development: false,
    });

    expect(first).toMatch(/^sparky_session_[a-f0-9]{12}$/);
    expect(second).toMatch(/^sparky_session_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });
});
