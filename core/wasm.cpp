#include <emscripten.h>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <string>
#include <vector>

#include "engine.hpp"

namespace {

class WasmEngine {
 public:
  explicit WasmEngine(emscripten::val clock_fn)
      : engine_(make_clock(std::move(clock_fn))) {}

  emscripten::val send(const std::string& line) {
    emscripten::val out = emscripten::val::array();
    const auto lines = engine_.send(line);
    for (const auto& s : lines) {
      out.call<void>("push", s);
    }
    return out;
  }

 private:
  static kydai::ClockFn make_clock(emscripten::val clock_fn) {
    if (!clock_fn.isNull() && !clock_fn.isUndefined()) {
      return [fn = std::move(clock_fn)]() -> double {
        return fn().as<double>();
      };
    }
    return []() noexcept -> double { return emscripten_get_now(); };
  }

  kydai::Engine engine_;
};

}  // namespace

EMSCRIPTEN_BINDINGS(kydai_core) {
  emscripten::class_<WasmEngine>("WasmEngine")
      .constructor<emscripten::val>()
      .function("send", &WasmEngine::send);
}
