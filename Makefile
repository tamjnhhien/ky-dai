# CI chỉ gọi bốn lệnh này. Bên trong dùng ngôn ngữ gì là tùy trang.
.PHONY: setup check build clean wasm bench

EMXX ?= em++
WASM_OUT := dist/core-wasm.mjs
CORE_JS := dist/core.js

setup:   ## cài thư viện
	npm ci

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
	mkdir -p build
	g++ -std=c++20 -O3 core/bench.cpp core/engine.cpp -o build/bench
	./build/bench

check: wasm  ## lint và test
	node --test "core/**/*.test.mjs"

build: clean wasm  ## xuất trang tĩnh vào dist/
	mkdir -p dist
	cp web/index.html web/styles.css dist/
	cp web/src/worker.js dist/worker.js
	./node_modules/.bin/esbuild web/src/main.js --bundle --format=esm --minify --outfile=dist/app.js

clean:
	rm -rf dist build
