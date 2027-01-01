# CI chỉ gọi bốn lệnh này. Bên trong dùng ngôn ngữ gì là tùy trang.
.PHONY: setup check build clean wasm

EMXX ?= em++
WASM_OUT := dist/core-wasm.mjs
CORE_JS := dist/core.js

setup:   ## cài thư viện
	@echo "Không cần cài thêm gói ở bước thử đường ống"

wasm: $(WASM_OUT) $(CORE_JS)

$(WASM_OUT): core/wasm.cpp core/engine.cpp core/engine.hpp
	mkdir -p dist
	$(EMXX) -std=c++20 -O3 -lembind core/wasm.cpp core/engine.cpp -o $(WASM_OUT) \
		-sMODULARIZE -sEXPORT_ES6 -sSINGLE_FILE \
		-sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH

$(CORE_JS): core/core.js
	mkdir -p dist
	cp core/core.js $(CORE_JS)

bench: core/bench.cpp core/engine.cpp core/engine.hpp
	mkdir -p dist
	g++ -std=c++20 -O3 core/bench.cpp core/engine.cpp -o dist/bench
	./dist/bench

check: wasm  ## lint và test
	node --test "core/**/*.test.mjs"

build: clean wasm  ## xuất trang tĩnh vào dist/
	mkdir -p dist && cp -R web/. dist/

clean:
	rm -rf dist
