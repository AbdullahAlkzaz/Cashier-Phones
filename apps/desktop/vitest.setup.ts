// Renderer modules read `window` at import time (lib/api.ts); tests run in the node environment.
(globalThis as { window?: unknown }).window ??= globalThis;
