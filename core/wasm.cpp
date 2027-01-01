#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <string>
#include <vector>

namespace {

class WasmEngine {
 public:
  explicit WasmEngine(emscripten::val /*clock_fn*/) {}

  emscripten::val send(const std::string& line) {
    emscripten::val out = emscripten::val::array();
    if (line == "uci") {
      out.call<void>("push", std::string("id name KyDai"));
      out.call<void>("push", std::string("uciok"));
    } else {
      out.call<void>("push", std::string("error BAD_COMMAND"));
    }
    return out;
  }
};

}  // namespace

EMSCRIPTEN_BINDINGS(kydai_core) {
  emscripten::class_<WasmEngine>("WasmEngine")
      .constructor<emscripten::val>()
      .function("send", &WasmEngine::send);
}
