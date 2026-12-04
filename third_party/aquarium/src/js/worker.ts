/// <reference lib="webworker" />
/**
 * Default `js`-sandbox worker entry, used when the host doesn't supply its own
 * via `configureAgent({ spawnJsWorker })`. Exposes only the base modules
 * (fs, path, os, buffer, console) — no document libraries.
 *
 * A host that needs extra native modules in the sandbox provides its own worker
 * that imports `startSandboxWorker` from `@temporarybeasts/aquarium/worker` and
 * passes them in. See `./workerRuntime`.
 */

import { startSandboxWorker } from "./workerRuntime";

startSandboxWorker();
