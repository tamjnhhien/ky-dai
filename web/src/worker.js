import { createEngine } from "./core.js";

const engineReady = createEngine();

self.addEventListener("message", async (event) => {
  const { id, lines } = event.data || {};
  try {
    const engine = await engineReady;
    const results = [];
    for (const line of lines || []) {
      results.push(engine.send(line));
    }
    self.postMessage({ id, ok: true, results });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
