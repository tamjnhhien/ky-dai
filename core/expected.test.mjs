import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createEngine } from "../dist/core.js";

const expected = JSON.parse(
  fs.readFileSync(new URL("../docs/design/expected.json", import.meta.url), "utf8"),
);
const LEVEL_DEPTH = [0, 1, 2, 3, 5, 9];

function parseGoOutput(lines) {
  const tree = [];
  let info = null;
  let bestmove = null;
  for (const line of lines) {
    if (line.startsWith("info node ")) {
      const p = line.split(" ");
      assert.equal(p.length, 9, `Sai số cột info node: ${line}`);
      const kind = p[6];
      const score = kind === "CUT" ? null : Number(p[7]);
      const bound = kind === "CUT" ? null : p[8];
      if (kind === "CUT") {
        assert.equal(p[7], "-", `Nút CUT phải ghi '-' ở cột điểm: ${line}`);
        assert.equal(p[8], "-", `Nút CUT phải ghi '-' ở cột chắc: ${line}`);
      }
      tree.push([
        Number(p[2]),
        Number(p[3]),
        Number(p[4]),
        Number(p[5]),
        kind,
        score,
        bound,
      ]);
    } else if (line.startsWith("info depth ")) {
      const m = line.match(
        /^info depth (\d+) score (-?\d+) nodes (\d+) cut (\d+) time (\d+)$/,
      );
      assert.ok(m, `Sai định dạng info depth: ${line}`);
      info = {
        depth: Number(m[1]),
        score: Number(m[2]),
        nodes: Number(m[3]),
        cut: Number(m[4]),
        time: Number(m[5]),
      };
    } else if (line.startsWith("bestmove ")) {
      bestmove = Number(line.split(" ")[1]);
    } else {
      assert.fail(`Dòng trả về ngoài hợp đồng: ${line}`);
    }
  }
  assert.ok(info, "Thiếu dòng info depth");
  assert.ok(bestmove !== null, "Thiếu dòng bestmove");
  return { tree, info, bestmove };
}

test(`Khớp toàn bộ ${expected.cases.length} ca trong docs/design/expected.json (gồm từng nút cây và perft)`, async () => {
  const e = await createEngine();
  for (let idx = 0; idx < expected.cases.length; idx++) {
    const c = expected.cases[idx];
    const label = `case #${idx} moves=[${c.moves}] level=${c.level}`;
    const posCmd = c.moves.length
      ? `position startpos moves ${c.moves.join(" ")}`
      : "position startpos";
    assert.deepEqual(e.send(posCmd), [], `${label}: position lỗi`);

    const goCmd = c.tree
      ? `go level ${c.level} tree 9`
      : `go level ${c.level}`;
    const out = parseGoOutput(e.send(goCmd));

    assert.equal(out.bestmove, c.bestmove, `${label}: bestmove`);
    assert.equal(out.info.score, c.score, `${label}: score`);
    assert.equal(out.info.nodes, c.nodes, `${label}: nodes`);
    assert.equal(out.info.cut, c.cut, `${label}: cut`);

    if (c.tree) {
      assert.deepEqual(out.tree, c.tree, `${label}: tree từng nút`);
    } else {
      assert.equal(out.tree.length, 0, `${label}: không gọi tree thì không in info node`);
    }

    const perftLines = e.send(`perft ${LEVEL_DEPTH[c.level]}`);
    assert.deepEqual(perftLines, [`perft ${c.full}`], `${label}: perft`);
  }
});

test("Tham số tree <tầng> chỉ in tới tầng yêu cầu nhưng vẫn đếm đủ nodes và cut", async () => {
  const e = await createEngine();
  const refCase = expected.cases.find(
    (c) => c.moves.join(",") === "1,5,2" && c.level === 5,
  );
  assert.ok(refCase);
  assert.deepEqual(e.send("position startpos moves 1 5 2"), []);
  const out = parseGoOutput(e.send("go level 5 tree 2"));

  assert.equal(out.info.nodes, refCase.nodes);
  assert.equal(out.info.cut, refCase.cut);
  assert.equal(out.bestmove, refCase.bestmove);
  assert.ok(out.tree.every((n) => n[3] <= 2), "Chỉ in nút có ply <= 2");
  const expectedFiltered = refCase.tree.filter((n) => n[3] <= 2);
  assert.deepEqual(out.tree, expectedFiltered);
});

test(`Khớp toàn bộ ${expected.budgets.length} ca ngân sách trong docs/design/expected.json`, async () => {
  const e = await createEngine();
  for (let idx = 0; idx < expected.budgets.length; idx++) {
    const b = expected.budgets[idx];
    const label = `budget #${idx} moves=[${b.moves}] level=${b.level} maxNodes=${b.maxNodes}`;
    const posCmd = b.moves.length
      ? `position startpos moves ${b.moves.join(" ")}`
      : "position startpos";
    assert.deepEqual(e.send(posCmd), [], `${label}: position lỗi`);

    const out = parseGoOutput(
      e.send(`go level ${b.level} nodes ${b.maxNodes}`),
    );
    assert.equal(out.info.depth, b.depth, `${label}: depth`);
    assert.equal(out.bestmove, b.bestmove, `${label}: bestmove`);
  }
});

test("Mức 5 không bao giờ thua khi cầm X hay O trước mọi nước đi của người", async () => {
  const e = await createEngine();

  function verifyNeverLoses(moves, botSide) {
    const posCmd = moves.length
      ? `position startpos moves ${moves.join(" ")}`
      : "position startpos";
    assert.deepEqual(e.send(posCmd), []);
    const st = e.send("status")[0];
    if (st === "status DRAW") return;
    if (st.startsWith("status WIN ")) {
      const winner = st.split(" ")[2];
      assert.equal(winner, botSide, `Bot (${botSide}) thua ở chuỗi [${moves}]`);
      return;
    }
    const turn = st.split(" ")[2];
    if (turn === botSide) {
      const out = parseGoOutput(e.send("go level 5"));
      verifyNeverLoses([...moves, out.bestmove], botSide);
    } else {
      const legalLine = e.send("legal")[0];
      const legals = legalLine.split(" ").slice(1).map(Number);
      for (const m of legals) {
        verifyNeverLoses([...moves, m], botSide);
      }
    }
  }

  verifyNeverLoses([], "O");
  verifyNeverLoses([], "X");
});
