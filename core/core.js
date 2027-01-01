import createModule from "./core-wasm.mjs";

let modulePromise = null;

function loadModule() {
  if (!modulePromise) {
    modulePromise = createModule();
  }
  return modulePromise;
}

/**
 * Tạo một thực thể lõi Kỳ Đài chạy trên WASM.
 * @param {() => number} [clockFn] Đồng hồ giả (ms) dùng trong test movetime.
 * @returns {Promise<{ send(line: string): string[] }>}
 */
export async function createEngine(clockFn) {
  const mod = await loadModule();
  const clock = typeof clockFn === "function" ? clockFn : null;
  const native = new mod.WasmEngine(clock);
  return {
    send(line) {
      if (typeof line !== "string") {
        return ["error BAD_COMMAND"];
      }
      try {
        return native.send(line);
      } catch {
        return ["error BAD_COMMAND"];
      }
    },
  };
}
