export const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
export const OPEN_LINK_METHOD = "ui/open-link";
export const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
// Custom bridge forwards app shortcuts because focused frames otherwise capture them.
export const SHORTCUTS_METHOD = "sparky/notifications/shortcuts";
export const KEY_DOWN_METHOD = "sparky/notifications/keydown";
export const OPEN_IMAGE_METHOD = "sparky/notifications/open-image";
export const MEDIA_URL_METHOD = "sparky/media/url";

export const THEME_FRAGMENT_KEY = "sparky-theme";

export const CONTAIN_SCROLL_FRAGMENT_KEY = "sparky-contain-scroll";

export const FILE_PREVIEW_SCROLL_METHOD = "sparky/notifications/file-preview-scroll";
export const FILE_PREVIEW_RESTORE_SCROLL_METHOD = "sparky/file-preview/restore-scroll";
export const FILE_PREVIEW_SCROLL_RESTORED_METHOD =
  "sparky/notifications/file-preview-scroll-restored";

export const SUBMIT_METHOD = "sparky/submit";
export const SUBMIT_STATE_METHOD = "sparky/notifications/submit-state";
