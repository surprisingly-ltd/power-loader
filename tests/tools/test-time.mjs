// Time limits in the test suites, for slow machines (a busy shared CI runner, an emulated CPU):
//   POWERLOADER_TEST_TIME_SCALE=4         multiplies every limit and wait: the Firefox runners' phases, each
//                                         check's waits inside Firefox, and the unit tests' (default 1)
//   POWERLOADER_FIREFOX_PHASE_TIMEOUT=900 seconds each Firefox phase may take, whatever its usual limit (180 s for
//                                         the suite, 20 minutes with the model, 240 s for the organisation build)
function number(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number, not ${JSON.stringify(raw)}`);
  return value;
}

export const timeScale = number('POWERLOADER_TEST_TIME_SCALE', 1);
/** A limit or wait in milliseconds, scaled for this machine. */
export const limit = (ms) => Math.round(ms * timeScale);
/** A Firefox phase's limit in milliseconds: POWERLOADER_FIREFOX_PHASE_TIMEOUT if set, otherwise ms scaled. */
export const phaseLimit = (ms) => {
  const seconds = number('POWERLOADER_FIREFOX_PHASE_TIMEOUT', 0);
  return seconds ? Math.round(seconds * 1000) : limit(ms);
};
/** Polls fn until it returns something truthy (or stops throwing an assertion), up to ms scaled. */
export async function eventually(fn, ms = 5000) {
  const end = Date.now() + limit(ms);
  for (;;) {
    try {
      const value = await fn();
      if (value !== false) return value;
      if (Date.now() >= end) throw new Error(`Timed out after ${limit(ms)} ms`);
    } catch (error) {
      if (Date.now() >= end) throw error;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}
