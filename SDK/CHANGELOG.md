# Changelog

## 6.0.0
- Packaged with `tsup` (CJS, ESM, and `.d.ts`) with `exports` map and `sideEffects: false`.
- Added publishable-key + short-lived user-token (`setUserToken`) auth support.
- Added event batching (`enqueueEvent`, `flush`, `flushOnUnload`), `setConsent`, `getAnonymousId`, `alias`, and `trackPageView`.
- Added V5 multimodal helpers (`trackImage`, `searchByImage`, `trackVoice`, `searchByVoice`, `getJobStatus`).
