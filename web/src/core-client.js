// Cổng duy nhất giữa giao diện và lõi C++20 trong Web Worker.
// Chỉ gửi và phân tích dòng lệnh UCI, không tự tính luật cờ hay điểm số.

const LEVEL_DEPTH = [0, 1, 2, 3, 5, 9];

function positionCmd(moves) {
  return moves.length
    ? `position startpos moves ${moves.join(" ")}`
    : "position startpos";
}

function parseStatusLine(line) {
  if (!line) return { kind: "PLAYING", turn: "X" };
  const parts = line.split(" ");
  if (parts[1] === "WIN") {
    return {
      kind: "WIN",
      winner: parts[2],
      winLine: [Number(parts[3]), Number(parts[4]), Number(parts[5])],
    };
  }
  if (parts[1] === "DRAW") {
    return { kind: "DRAW" };
  }
  return { kind: "PLAYING", turn: parts[2] || "X" };
}

function parseLegalLine(line) {
  if (!line) return [];
  const parts = line.trim().split(/\s+/);
  return parts.slice(1).map(Number).filter((n) => n >= 1 && n <= 9);
}

function parseGoLines(lines) {
  const nodes = [];
  let depthInfo = null;
  let bestmove = null;
  let error = null;

  for (const line of lines) {
    if (line.startsWith("error ")) {
      error = line.slice(6);
      continue;
    }
    if (line.startsWith("info node ")) {
      const p = line.split(" ");
      const kind = p[6];
      const isCut = kind === "CUT";
      nodes.push({
        id: Number(p[2]),
        parent: Number(p[3]),
        move: Number(p[4]),
        ply: Number(p[5]),
        kind,
        score: isCut ? null : Number(p[7]),
        bound: isCut ? null : p[8],
        children: [],
      });
      continue;
    }
    if (line.startsWith("info depth ")) {
      const m = line.match(
        /^info depth (\d+) score (-?\d+) nodes (\d+) cut (\d+) time (\d+)$/,
      );
      if (m) {
        depthInfo = {
          depth: Number(m[1]),
          score: Number(m[2]),
          nodesCount: Number(m[3]),
          cutCount: Number(m[4]),
          timeMs: Number(m[5]),
        };
      }
      continue;
    }
    if (line.startsWith("bestmove ")) {
      bestmove = Number(line.split(" ")[1]);
    }
  }

  for (const n of nodes) {
    if (n.parent >= 0 && nodes[n.parent]) {
      nodes[n.parent].children.push(n.id);
    }
  }

  return { error, nodes, depthInfo, bestmove };
}

export class CoreClient {
  constructor() {
    this.worker = new Worker(new URL("./worker.js", import.meta.url), {
      type: "module",
    });
    this.nextId = 1;
    this.pending = new Map();

    this.worker.addEventListener("message", (event) => {
      const { id, ok, results, error } = event.data || {};
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) entry.resolve(results);
      else entry.reject(new Error(error || "Lỗi Web Worker"));
    });

    this.worker.addEventListener("error", (event) => {
      const err = new Error(event.message || "Web Worker gặp sự cố");
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
    });
  }

  sendBatch(lines) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, lines });
    });
  }

  async init() {
    const [uciRes] = await this.sendBatch(["uci"]);
    return uciRes;
  }

  async inspectPosition(moves) {
    const [posRes, statusRes, legalRes] = await this.sendBatch([
      positionCmd(moves),
      "status",
      "legal",
    ]);
    if (posRes.length && posRes[0].startsWith("error ")) {
      return {
        ok: false,
        error: posRes[0].slice(6),
        status: parseStatusLine(statusRes[0]),
        legal: parseLegalLine(legalRes[0]),
      };
    }
    return {
      ok: true,
      error: null,
      status: parseStatusLine(statusRes[0]),
      legal: parseLegalLine(legalRes[0]),
    };
  }

  async searchPosition(moves, level, { movetime = 2000, treeDepth = 9 } = {}) {
    const perftDepth = LEVEL_DEPTH[level] ?? 9;
    const [posRes, goRes, perftRes] = await this.sendBatch([
      positionCmd(moves),
      `go level ${level} movetime ${movetime} tree ${treeDepth}`,
      `perft ${perftDepth}`,
    ]);
    if (posRes.length && posRes[0].startsWith("error ")) {
      return { ok: false, error: posRes[0].slice(6) };
    }
    const parsed = parseGoLines(goRes);
    if (parsed.error) {
      return { ok: false, error: parsed.error };
    }
    const fullMatch = (perftRes[0] || "").match(/^perft (\d+)$/);
    const fullCount = fullMatch ? Number(fullMatch[1]) : 0;

    return {
      ok: true,
      error: null,
      moves: [...moves],
      level,
      bestmove: parsed.bestmove,
      depth: parsed.depthInfo?.depth ?? 0,
      score: parsed.depthInfo?.score ?? 0,
      nodesCount: parsed.depthInfo?.nodesCount ?? 0,
      cutCount: parsed.depthInfo?.cutCount ?? 0,
      timeMs: parsed.depthInfo?.timeMs ?? 0,
      fullCount,
      nodes: parsed.nodes,
    };
  }

  destroy() {
    this.worker.terminate();
    this.pending.clear();
  }
}
