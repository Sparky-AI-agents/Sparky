import { MEDIA_URL_METHOD } from "./protocol.ts";

// Runs inside the sandboxed page, where nothing from this package exists, so it is plain JavaScript
// kept as a string. A local media element names its file by index (`data-sparky-src`); the host
// mints a URL for that exact file when the element scrolls into view, so no bytes load before then.
// Starting one media element pauses the others, and a file that can no longer be read is replaced
// by a short note.
const BODY = String.raw`
  if (window.parent === window) return;
  var sequence = 0;
  var requests = new Map();
  var pending = new Map();
  window.addEventListener("message", function (event) {
    var request = event.source === window.parent && event.data && requests.get(event.data.id);
    if (!request) return;
    requests.delete(event.data.id);
    if (event.data.error) request.reject(new Error(event.data.error.message));
    else request.resolve(event.data.result.url);
  });
  function mediaUrl(index) {
    return new Promise(function (resolve, reject) {
      var id = "sparky-media-" + ++sequence;
      requests.set(id, { resolve: resolve, reject: reject });
      window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: { index: index } }, "*");
    });
  }
  function unavailable(media, message) {
    var note = document.createElement("p");
    note.textContent = message;
    note.style.margin = "0";
    note.style.color = "var(--muted-foreground)";
    note.style.fontSize = "0.875rem";
    media.replaceWith(note);
  }
  function attach(element, retried, resumeAt) {
    var media = element.localName === "source" ? element.parentElement : element;
    media.removeAttribute("autoplay");
    mediaUrl(Number(element.getAttribute("data-sparky-src"))).then(function (url) {
      element.addEventListener("error", function onError() {
        element.removeEventListener("error", onError);
        if (!retried) attach(element, true, media.currentTime);
      });
      if (resumeAt > 0) {
        media.addEventListener("loadedmetadata", function seek() {
          media.removeEventListener("loadedmetadata", seek);
          media.currentTime = resumeAt;
        });
      }
      element.setAttribute("src", url);
      if (media !== element) media.load();
    }, function (error) {
      unavailable(media, error.message);
    });
  }
  var observer = "IntersectionObserver" in window
    ? new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          attach(pending.get(entry.target), false, 0);
        });
      })
    : null;
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-sparky-src]").forEach(function (element) {
      var media = element.localName === "source" ? element.parentElement : element;
      if (observer) {
        pending.set(media, element);
        observer.observe(media);
      } else {
        attach(element, false, 0);
      }
    });
  });
  document.addEventListener("play", function (event) {
    document.querySelectorAll("video,audio").forEach(function (media) {
      if (media !== event.target) media.pause();
    });
  }, true);
`;

export const HTML_RENDER_MEDIA_SCRIPT =
  "(function (method) {" + BODY + "})(" + JSON.stringify(MEDIA_URL_METHOD) + ");";
