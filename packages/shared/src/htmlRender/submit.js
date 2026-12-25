import { SUBMIT_METHOD, SUBMIT_STATE_METHOD } from "./protocol.ts";

// A page sends only from a click the reader made in it, so load and timers cannot answer.
export function installSubmit() {
  let available = false;
  let answered = false;
  let trustedClick = false;
  let pending;
  let sequence = 0;
  let disabled = [];

  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      trustedClick = true;
      setTimeout(() => {
        trustedClick = false;
      });
    },
    true,
  );

  function setAnswered(value) {
    if (answered === value) return;
    answered = value;
    if (answered) {
      for (const control of document.querySelectorAll("button,input,select,textarea")) {
        if (control.disabled) continue;
        control.disabled = true;
        disabled.push(control);
      }
    } else {
      for (const control of disabled) control.disabled = false;
      disabled = [];
    }
  }

  window.addEventListener("message", ({ source, data }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0") return;
    if (data.method === SUBMIT_STATE_METHOD) {
      available = data.params?.available === true;
      setAnswered(data.params?.sent === true);
    } else if (pending && data.id === pending.id) {
      const { resolve, reject } = pending;
      pending = undefined;
      if (data.error) reject(new Error(data.error.message));
      else {
        setAnswered(true);
        resolve();
      }
    }
  });

  window.t3 = {
    submit(value, options) {
      return new Promise((resolve, reject) => {
        if (!available) throw new Error("Sending is not available here.");
        // Keep the typographic apostrophe: the server scans the page with this bundle in it, and a
        // straight one re-pairs the quotes, which hides local image paths from that scan.
        if (answered) throw new Error("This page’s answer was already sent.");
        if (pending) throw new Error("Already sending.");
        if (!trustedClick) throw new Error("Send from a click in this page.");
        const id = "sparky-submit-" + ++sequence;
        window.parent.postMessage(
          {
            jsonrpc: "2.0",
            id,
            method: SUBMIT_METHOD,
            params: {
              value: value ?? null,
              label: typeof options?.label === "string" ? options.label : "",
            },
          },
          "*",
        );
        pending = { id, resolve, reject };
      });
    },
  };
}
