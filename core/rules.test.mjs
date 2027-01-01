import test from "node:test";
import assert from "node:assert/strict";
import { createEngine } from "../dist/core.js";

function parseInfoDepth(lines) {
  const line = lines.find((l) => l.startsWith("info depth "));
  assert.ok(line, `Thiếu dòng info depth trong: ${JSON.stringify(lines)}`);
  const m = line.match(
    /^info depth (\d+) score (-?\d+) nodes (\d+) cut (\d+) time (\d+)$/,
  );
  assert.ok(m, `Sai định dạng info depth: ${line}`);
  return {
    depth: Number(m[1]),
    score: Number(m[2]),
    nodes: Number(m[3]),
    cut: Number(m[4]),
    time: Number(m[5]),
  };
}

function parseBestMove(lines) {
  const line = lines.find((l) => l.startsWith("bestmove "));
  assert.ok(line, `Thiếu dòng bestmove trong: ${JSON.stringify(lines)}`);
  const m = line.match(/^bestmove ([1-9])$/);
  assert.ok(m, `Sai định dạng bestmove: ${line}`);
  return Number(m[1]);
}

// ============================================================================
// Luật nghiệp vụ 1: Chỉ sinh nước đi hợp lệ, hết nước là xử thua hoặc hòa
// ============================================================================
test("Chỉ sinh nước đi hợp lệ, hết nước là xử thua hoặc hòa (ca đúng)", async () => {
  const e = await createEngine();
  assert.deepEqual(e.send("uci"), ["id name KyDai", "uciok"]);

  // Bàn trống: mọi ô 1..9 đều hợp lệ, lượt X
  assert.deepEqual(e.send("position startpos"), []);
  assert.deepEqual(e.send("status"), ["status PLAYING X"]);
  assert.deepEqual(e.send("legal"), ["legal 1 2 3 4 5 6 7 8 9"]);

  // Giữa ván: chỉ còn các ô trống
  assert.deepEqual(e.send("position startpos moves 1 5 2 3"), []);
  assert.deepEqual(e.send("status"), ["status PLAYING X"]);
  assert.deepEqual(e.send("legal"), ["legal 4 6 7 8 9"]);

  // Ván thắng (X thắng hàng 1-2-3): status WIN và không còn nước hợp lệ
  assert.deepEqual(e.send("position startpos moves 1 4 2 5 3"), []);
  assert.deepEqual(e.send("status"), ["status WIN X 1 2 3"]);
  assert.deepEqual(e.send("legal"), ["legal"]);

  // Ván thắng cho O (đường chéo 3-5-7)
  assert.deepEqual(e.send("position startpos moves 1 5 2 3 4 7"), []);
  assert.deepEqual(e.send("status"), ["status WIN O 3 5 7"]);
  assert.deepEqual(e.send("legal"), ["legal"]);

  // Ván hòa đủ 9 nước
  assert.deepEqual(e.send("position startpos moves 1 5 2 3 7 4 6 8 9"), []);
  assert.deepEqual(e.send("status"), ["status DRAW"]);
  assert.deepEqual(e.send("legal"), ["legal"]);
});

test("Chỉ sinh nước đi hợp lệ, hết nước là xử thua hoặc hòa (cố tình vi phạm: trùng ô, sau khi xong, ngoài biên)", async () => {
  const e = await createEngine();
  assert.deepEqual(e.send("position startpos moves 1 5 2 3"), []);

  // Nước trùng ô -> ILLEGAL_MOVE kèm vị trí 1-based, giữ nguyên thế cờ cũ
  assert.deepEqual(e.send("position startpos moves 1 5 1"), [
    "error ILLEGAL_MOVE 3",
  ]);
  assert.deepEqual(e.send("status"), ["status PLAYING X"]);
  assert.deepEqual(e.send("legal"), ["legal 4 6 7 8 9"]);

  // Nước ngoài biên 1..9 -> ILLEGAL_MOVE, giữ nguyên thế cờ cũ
  assert.deepEqual(e.send("position startpos moves 1 0"), [
    "error ILLEGAL_MOVE 2",
  ]);
  assert.deepEqual(e.send("position startpos moves 10"), [
    "error ILLEGAL_MOVE 1",
  ]);
  assert.deepEqual(e.send("legal"), ["legal 4 6 7 8 9"]);

  // Nước sau khi ván đã xong (X đã thắng ở nước 5, nước 6 là bất hợp lệ)
  assert.deepEqual(e.send("position startpos moves 1 4 2 5 3 6"), [
    "error ILLEGAL_MOVE 6",
  ]);
  assert.deepEqual(e.send("legal"), ["legal 4 6 7 8 9"]);

  // Gọi go khi ván đã thắng -> GAME_OVER
  assert.deepEqual(e.send("position startpos moves 1 4 2 5 3"), []);
  assert.deepEqual(e.send("go level 3"), ["error GAME_OVER"]);

  // Gọi go khi ván đã hòa -> GAME_OVER
  assert.deepEqual(e.send("position startpos moves 1 5 2 3 7 4 6 8 9"), []);
  assert.deepEqual(e.send("go level 5"), ["error GAME_OVER"]);
});

// ============================================================================
// Luật nghiệp vụ 2: Máy có ngân sách thời gian cho mỗi nước
// ============================================================================
test("Máy có ngân sách thời gian cho mỗi nước (đồng hồ giả, không chờ thật)", async () => {
  // Đồng hồ giả tăng 1ms mỗi lần lõi đọc -> với movetime 5ms ở thế còn 8 ô trống,
  // lượt 1 luôn xong, các lượt sau phải dừng khi vượt ngân sách thời gian.
  let fakeNow = 0;
  const eFastTimeout = await createEngine(() => {
    fakeNow += 1;
    return fakeNow;
  });

  assert.deepEqual(eFastTimeout.send("position startpos moves 1"), []);
  const resShort = eFastTimeout.send("go level 5 movetime 5");
  const infoShort = parseInfoDepth(resShort);
  const moveShort = parseBestMove(resShort);
  assert.equal(infoShort.depth, 1, "movetime quá ngắn phải dừng ở lượt 1");
  assert.equal(moveShort, 5, "lượt 1 vẫn luôn hoàn thành và trả nước đi hợp lệ");

  // Cùng thế cờ, ngân sách rộng hơn -> đào sâu được sâu hơn
  let slowNow = 0;
  const eGenerous = await createEngine(() => {
    slowNow += 0.01;
    return slowNow;
  });
  assert.deepEqual(eGenerous.send("position startpos moves 1"), []);
  const resLong = eGenerous.send("go level 5 movetime 5000");
  const infoLong = parseInfoDepth(resLong);
  assert.equal(infoLong.depth, 8, "movetime đủ rộng phải đào hết độ sâu 8");
});

test("Máy có ngân sách thời gian cho mỗi nước (cố tình vi phạm: movetime/nodes sai)", async () => {
  const e = await createEngine();
  assert.deepEqual(e.send("position startpos moves 1 5"), []);

  assert.deepEqual(e.send("go level 3 movetime -1"), ["error BAD_COMMAND"]);
  assert.deepEqual(e.send("go level 3 movetime"), ["error BAD_COMMAND"]);
  assert.deepEqual(e.send("go level 3 movetime abc"), ["error BAD_COMMAND"]);
  assert.deepEqual(e.send("go level 3 nodes 0"), ["error BAD_COMMAND"]);
  assert.deepEqual(e.send("go level 3 nodes -5"), ["error BAD_COMMAND"]);
  // Thế cờ cũ không đổi sau lỗi
  assert.deepEqual(e.send("legal"), ["legal 2 3 4 6 7 8 9"]);
});

// ============================================================================
// Luật nghiệp vụ 3: Độ khó giảm bằng cách cắt độ sâu, không đi bậy
// ============================================================================
test("Độ khó giảm bằng cách cắt độ sâu, không đi bậy (ca đúng)", async () => {
  const e = await createEngine();
  // Thế cờ 1 5 2: O đang bị X dọa thắng ngay ở ô 3!
  // Ở mức 1 (độ sâu 1), máy chỉ nhìn 1 nước nên không thấy đòn thắng ở nước 2 của X,
  // nhưng ở mức 2..5 máy thấy và chặn ô 3. Đồng thời ở mọi mức, độ sâu không vượt giới hạn mức.
  assert.deepEqual(e.send("position startpos moves 1 5 2"), []);
  const expectedDepths = [1, 2, 3, 5, 6]; // còn 6 ô trống nên mức 5 (9) chạm tối đa 6
  for (let level = 1; level <= 5; level++) {
    const out = e.send(`go level ${level}`);
    const info = parseInfoDepth(out);
    assert.equal(info.depth, expectedDepths[level - 1], `level ${level}`);
  }

  // Khi máy có nước thắng ngay trong 1 bước (O có 1, 2; X có 4, 5, 7 -> O đi 3 thắng ngay),
  // ngay cả mức 1 cũng phải đi ô 3 chứ không được cố tình đi bậy!
  assert.deepEqual(e.send("position startpos moves 4 1 5 2 7"), []);
  for (let level = 1; level <= 5; level++) {
    const out = e.send(`go level ${level}`);
    assert.equal(
      parseBestMove(out),
      3,
      `Mức ${level} phải chọn nước thắng ngay ở ô 3`,
    );
  }
});

test("Độ khó giảm bằng cách cắt độ sâu, không đi bậy (cố tình vi phạm: mức ngoài 1..5)", async () => {
  const e = await createEngine();
  assert.deepEqual(e.send("position startpos moves 1 5"), []);

  assert.deepEqual(e.send("go level 0"), ["error BAD_LEVEL"]);
  assert.deepEqual(e.send("go level 6"), ["error BAD_LEVEL"]);
  assert.deepEqual(e.send("go level -2"), ["error BAD_LEVEL"]);
  assert.deepEqual(e.send("go level 99"), ["error BAD_LEVEL"]);
  assert.deepEqual(e.send("legal"), ["legal 2 3 4 6 7 8 9"]);
});

// ============================================================================
// Kiểm lỗi giao thức: lệnh lạ, thiếu tham số, giữ nguyên thế cờ cũ
// ============================================================================
test("Lệnh lạ và thiếu tham số trả BAD_COMMAND và giữ nguyên thế cờ cũ", async () => {
  const e = await createEngine();
  assert.deepEqual(e.send("position startpos moves 5 1 9"), []);
  const beforeStatus = e.send("status");
  const beforeLegal = e.send("legal");

  const badCommands = [
    "",
    "   ",
    "unknown",
    "stop",
    "uci extra",
    "status extra",
    "legal extra",
    "position",
    "position fen 123",
    "position startpos extra",
    "position startpos moves",
    "position startpos moves 1 abc",
    "go",
    "go level",
    "go level abc",
    "go level 3 unknown 5",
    "go level 3 tree",
    "go level 3 tree -1",
    "go nodes 100",
    "perft",
    "perft -1",
    "perft abc",
    "perft 2 extra",
  ];

  for (const cmd of badCommands) {
    assert.deepEqual(
      e.send(cmd),
      ["error BAD_COMMAND"],
      `Lệnh sai "${cmd}" phải trả error BAD_COMMAND`,
    );
    assert.deepEqual(
      e.send("status"),
      beforeStatus,
      `Thế cờ bị đổi sau lệnh "${cmd}"`,
    );
    assert.deepEqual(
      e.send("legal"),
      beforeLegal,
      `Nước hợp lệ bị đổi sau lệnh "${cmd}"`,
    );
  }
});

test("Ngân sách và tầng cây lớn hơn giới hạn int thì coi như không giới hạn", async () => {
  const engine = await createEngine();
  engine.send("position startpos moves 1");
  const full = engine.send("go level 5 tree 9");
  for (const big of ["2147483648", "4294967297", "9000000000000000000"]) {
    const got = engine.send(`go level 5 nodes ${big} tree ${big}`);
    assert.equal(got.length, full.length);
    assert.equal(got.at(-1), full.at(-1));
    assert.match(got.at(-2), /^info depth 8 /);
  }
});
