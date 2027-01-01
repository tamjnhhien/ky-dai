import { CoreClient } from "./core-client.js";
import { WoodAudio } from "./audio.js";
import { BoardView } from "./board-view.js";
import { TreeView, layoutTree } from "./tree-view.js";

const SQUARE_NAMES = [
  "",
  "góc trên trái",
  "giữa trên",
  "góc trên phải",
  "giữa trái",
  "chính giữa",
  "giữa phải",
  "góc dưới trái",
  "giữa dưới",
  "góc dưới phải",
];

const LEVEL_LABELS = [
  "",
  "1 nước",
  "2 nước",
  "3 nước",
  "5 nước",
  "tới hết ván",
];

const INITIAL_MOVES = [1, 5, 2, 3];
const INITIAL_TREE_MOVES = [1, 5, 2];

function formatNum(n) {
  return Number(n).toLocaleString("vi-VN");
}

function describeScore(score) {
  if (score > 50) return "máy thắng";
  if (score < -50) return "bạn thắng";
  if (score === 0) return "hòa";
  return score > 0 ? "máy có lợi hơn" : "bạn có lợi hơn";
}

function cellsFromMoves(moves) {
  const cells = Array(10).fill("");
  moves.forEach((sq, idx) => {
    cells[sq] = idx % 2 === 0 ? "X" : "O";
  });
  return cells;
}

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

class KyDaiApp {
  constructor() {
    this.client = new CoreClient();
    this.audio = new WoodAudio();

    this.els = {
      status: document.getElementById("status-text"),
      boardHost: document.getElementById("board-host"),
      squareButtons: Array.from(document.querySelectorAll("[data-square]")),
      levelButtons: Array.from(document.querySelectorAll("[data-level]")),
      levelCaption: document.getElementById("level-caption"),
      soundBtn: document.getElementById("btn-sound"),
      undoBtn: document.getElementById("btn-undo"),
      newBtn: document.getElementById("btn-new"),
      treeHeading: document.getElementById("tree-heading"),
      treeCounts: document.getElementById("tree-counts"),
      treeHost: document.getElementById("tree-host"),
      treeExplain: document.getElementById("tree-explain"),
      mobilePreview: document.getElementById("mobile-preview"),
      mobilePreviewSvg: document.getElementById("mobile-preview-svg"),
      mobileCloseBtn: document.getElementById("btn-close-preview"),
    };

    this.boardView = new BoardView(this.els.boardHost);
    this.treeView = new TreeView(this.els.treeHost);

    this.state = {
      moves: [...INITIAL_MOVES],
      level: 5,
      status: { kind: "PLAYING", turn: "X" },
      legal: [4, 6, 7, 8, 9],
      thinking: false,
      search: null,
      layout: { nodes: [], maxDepth: 0, stepY: 20 },
      pinnedNodeId: null,
      hoverNodeId: null,
    };

    this.reqToken = 0;
    this.replyTimer = null;
  }

  async start() {
    this.bindEvents();
    this.syncSoundButton();

    await Promise.all([
      this.boardView.init(),
      this.treeView.init(),
      this.client.init(),
    ]);

    const [posInfo, searchRes] = await Promise.all([
      this.client.inspectPosition(INITIAL_MOVES),
      this.client.searchPosition(INITIAL_TREE_MOVES, this.state.level),
    ]);

    if (posInfo.ok) {
      this.state.status = posInfo.status;
      this.state.legal = posInfo.legal;
    }
    if (searchRes.ok) {
      this.applySearchResult(searchRes, { animate: false });
    }
    this.renderAll();
  }

  bindEvents() {
    // 9 nút HTML trong suốt chồng lên bàn cờ Pixi để bàn phím và máy đọc màn hình dùng trọn vẹn.
    this.els.squareButtons.forEach((btn) => {
      const sq = Number(btn.dataset.square);
      btn.addEventListener("click", () => {
        this.audio.unlock();
        if (this.state.pinnedNodeId !== null || this.state.hoverNodeId !== null) {
          this.state.pinnedNodeId = null;
          this.state.hoverNodeId = null;
          this.renderAll();
          return;
        }
        this.handleHumanMove(sq);
      });
      btn.addEventListener("pointerenter", () => {
        if (this.canPlaySquare(sq)) this.boardView.setHover(sq);
      });
      btn.addEventListener("pointerleave", () => {
        this.boardView.setHover(0);
      });
      btn.addEventListener("focus", () => {
        if (this.canPlaySquare(sq)) this.boardView.setHover(sq);
      });
      btn.addEventListener("blur", () => {
        this.boardView.setHover(0);
      });
    });

    this.els.levelButtons.forEach((btn) => {
      const lvl = Number(btn.dataset.level);
      btn.addEventListener("click", () => {
        this.audio.unlock();
        this.handleLevelChange(lvl);
      });
    });

    this.els.soundBtn.addEventListener("click", () => {
      this.audio.toggleMuted();
      this.syncSoundButton();
      if (!this.audio.muted) {
        this.audio.playPieceDrop("X");
      }
    });

    this.els.undoBtn.addEventListener("click", () => {
      this.audio.unlock();
      this.handleUndo();
    });

    this.els.newBtn.addEventListener("click", () => {
      this.audio.unlock();
      this.handleNewGame();
    });

    this.els.mobileCloseBtn?.addEventListener("click", () => {
      this.state.pinnedNodeId = null;
      this.state.hoverNodeId = null;
      this.renderAll();
    });

    // Tương tác cây suy nghĩ: bấm để bỏ qua cây đang mọc hoặc chọn nhánh, rê chuột xem trước, phím mũi tên đi nhánh.
    this.els.treeHost.addEventListener("click", (event) => {
      this.audio.unlock();
      if (this.treeView.skipGrowth()) {
        return;
      }
      const node = this.treeView.findNearestNode(event.clientX, event.clientY);
      if (!node) return;
      this.state.pinnedNodeId = node.id;
      this.state.hoverNodeId = null;
      this.renderAll();
    });

    this.els.treeHost.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      if (this.treeView.isGrowing() || this.state.pinnedNodeId !== null || this.state.thinking) {
        return;
      }
      const node = this.treeView.findNearestNode(event.clientX, event.clientY);
      const nextId = node ? node.id : null;
      if (nextId !== this.state.hoverNodeId) {
        this.state.hoverNodeId = nextId;
        this.renderAll();
      }
    });

    this.els.treeHost.addEventListener("pointerleave", () => {
      if (this.state.hoverNodeId !== null) {
        this.state.hoverNodeId = null;
        this.renderAll();
      }
    });

    this.els.treeHost.addEventListener("keydown", (event) => {
      if (this.treeView.isGrowing()) {
        if (
          ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Enter", " "].includes(
            event.key,
          )
        ) {
          event.preventDefault();
          this.treeView.skipGrowth();
        }
        return;
      }
      if (event.key === "Escape") {
        if (this.state.pinnedNodeId !== null || this.state.hoverNodeId !== null) {
          event.preventDefault();
          this.state.pinnedNodeId = null;
          this.state.hoverNodeId = null;
          this.renderAll();
        }
        return;
      }
      this.handleTreeKey(event);
    });
  }

  syncSoundButton() {
    const muted = this.audio.muted;
    this.els.soundBtn.setAttribute("aria-pressed", String(!muted));
    this.els.soundBtn.setAttribute(
      "aria-label",
      muted ? "Bật tiếng gỗ" : "Tắt tiếng gỗ",
    );
    this.els.soundBtn.title = muted ? "Tiếng gỗ đang tắt" : "Tiếng gỗ đang bật";
    this.els.soundBtn.classList.toggle("muted", muted);
  }

  canPlaySquare(sq) {
    return (
      !this.state.thinking &&
      this.state.status.kind === "PLAYING" &&
      this.state.legal.includes(sq)
    );
  }

  bestRootChild() {
    const { nodes } = this.state.layout;
    if (!nodes.length) return null;
    let best = null;
    for (const cid of nodes[0].children) {
      const child = nodes[cid];
      if (!child || child.kind === "CUT") continue;
      if (!best || child.score > best.score) best = child;
    }
    return best;
  }

  applySearchResult(searchRes, { animate }) {
    this.state.search = searchRes;
    this.state.layout = layoutTree(searchRes.nodes);
    this.state.pinnedNodeId = null;
    this.state.hoverNodeId = null;

    const best = this.bestRootChild();
    const { activeLineIds } = this.computePath(best ? best.id : null);
    this.treeView.setTree(this.state.layout, {
      selectedId: null,
      activeLineIds,
      animate,
    });
  }

  computePath(nodeId) {
    const { nodes } = this.state.layout;
    const line = [];
    if (nodeId !== null && nodes[nodeId]) {
      for (let cur = nodes[nodeId]; cur && cur.parent >= 0; cur = nodes[cur.parent]) {
        line.unshift(cur);
      }
    }
    return {
      line,
      activeLineIds: new Set(line.map((n) => n.id)),
    };
  }

  async handleHumanMove(sq) {
    if (!this.canPlaySquare(sq)) return;

    const token = ++this.reqToken;
    clearTimeout(this.replyTimer);

    const nextMoves = [...this.state.moves, sq];
    const inspected = await this.client.inspectPosition(nextMoves);
    if (token !== this.reqToken || !inspected.ok) return;

    this.state.moves = nextMoves;
    this.state.status = inspected.status;
    this.state.legal = inspected.legal;
    this.state.pinnedNodeId = null;
    this.state.hoverNodeId = null;
    this.boardView.setHover(0);

    this.renderAll({
      animateSquare: sq,
      onImpact: () => this.audio.playPieceDrop("X"),
    });

    if (inspected.status.kind !== "PLAYING") return;

    // Gọi lõi C++ trong Web Worker nghĩ nước đáp trả và vẽ cây mọc dần theo thứ tự duyệt.
    this.state.thinking = true;
    this.renderTextAndControls();

    const searchRes = await this.client.searchPosition(
      nextMoves,
      this.state.level,
    );
    if (token !== this.reqToken || !searchRes.ok) return;

    this.applySearchResult(searchRes, { animate: true });
    this.renderAll();

    const delay = reducedMotion() ? 0 : 620;
    this.replyTimer = setTimeout(async () => {
      if (token !== this.reqToken) return;
      const afterBotMoves = [...nextMoves, searchRes.bestmove];
      const botPos = await this.client.inspectPosition(afterBotMoves);
      if (token !== this.reqToken || !botPos.ok) return;

      this.state.moves = afterBotMoves;
      this.state.status = botPos.status;
      this.state.legal = botPos.legal;
      this.state.thinking = false;

      this.renderAll({
        animateSquare: searchRes.bestmove,
        onImpact: () => this.audio.playPieceDrop("O"),
      });
    }, delay);
  }

  async handleLevelChange(level) {
    if (this.state.thinking || level === this.state.level) return;
    const token = ++this.reqToken;
    this.state.level = level;
    this.state.pinnedNodeId = null;
    this.state.hoverNodeId = null;

    const rootMoves = this.state.search?.moves ?? INITIAL_TREE_MOVES;
    const searchRes = await this.client.searchPosition(rootMoves, level);
    if (token !== this.reqToken || !searchRes.ok) return;

    this.applySearchResult(searchRes, { animate: true });
    this.renderAll();
  }

  async handleUndo() {
    const token = ++this.reqToken;
    clearTimeout(this.replyTimer);

    const stepBack =
      this.state.thinking || this.state.moves.length % 2 === 1 ? 1 : 2;
    const nextMoves = this.state.moves.slice(
      0,
      Math.max(0, this.state.moves.length - stepBack),
    );

    const inspected = await this.client.inspectPosition(nextMoves);
    if (token !== this.reqToken || !inspected.ok) return;

    this.state.moves = nextMoves;
    this.state.status = inspected.status;
    this.state.legal = inspected.legal;
    this.state.thinking = false;
    this.state.pinnedNodeId = null;
    this.state.hoverNodeId = null;

    if (nextMoves.length >= 2) {
      const searchRes = await this.client.searchPosition(
        nextMoves.slice(0, -1),
        this.state.level,
      );
      if (token !== this.reqToken) return;
      if (searchRes.ok) {
        this.applySearchResult(searchRes, { animate: false });
      }
    }
    this.renderAll();
  }

  async handleNewGame() {
    const token = ++this.reqToken;
    clearTimeout(this.replyTimer);

    const inspected = await this.client.inspectPosition([]);
    if (token !== this.reqToken || !inspected.ok) return;

    this.state.moves = [];
    this.state.status = inspected.status;
    this.state.legal = inspected.legal;
    this.state.thinking = false;
    this.state.pinnedNodeId = null;
    this.state.hoverNodeId = null;
    this.renderAll();
  }

  handleTreeKey(event) {
    const { nodes, maxDepth } = this.state.layout;
    if (!nodes.length) return;
    const best = this.bestRootChild();
    const currentId = this.state.pinnedNodeId ?? best?.id;
    if (currentId === undefined || currentId === null) return;

    const current = nodes[currentId];
    const siblings = nodes[current.parent]?.children || [];
    const idx = siblings.indexOf(current.id);
    let nextId;

    if (event.key === "ArrowRight" && current.ply < maxDepth) {
      nextId = current.children[0];
    } else if (event.key === "ArrowLeft" && current.ply > 1) {
      nextId = current.parent;
    } else if (event.key === "ArrowDown") {
      nextId = siblings[idx + 1];
    } else if (event.key === "ArrowUp") {
      nextId = siblings[idx - 1];
    } else {
      return;
    }

    event.preventDefault();
    if (nextId !== undefined) {
      this.state.pinnedNodeId = nextId;
      this.state.hoverNodeId = null;
      this.renderAll();
    }
  }

  buildExplanation(activeNode, line, best, inspecting) {
    if (!activeNode || !line.length || !best) return "";
    const { nodes } = this.state.layout;

    if (!inspecting) {
      const moveName = SQUARE_NAMES[line[0].move];
      const outcome =
        best.score === 0 ? "hai bên đi đúng thì hòa" : describeScore(best.score);
      return `Máy chọn ${moveName}: ${outcome}. Bấm vào một nhánh để đi thử trên bàn.`;
    }

    const parent = nodes[activeNode.parent];
    if (activeNode.kind === "CUT") {
      if (parent && parent.ply % 2 === 1) {
        return `Cắt ở đây. Bạn đã có nước kéo nhánh này xuống: ${describeScore(parent.score)}. Máy cầm chắc một nước khác không kém hơn, nên khỏi xem ${SQUARE_NAMES[activeNode.move]}.`;
      }
      return `Cắt ở đây. Máy đã có nước dẫn tới ${describeScore(parent?.score ?? 0)}, nên bạn sẽ không bao giờ để ván cờ đi vào nhánh này. Khỏi xem ${SQUARE_NAMES[activeNode.move]}.`;
    }

    if (activeNode.kind === "INNER") {
      const hiddenSuffix = activeNode.hiddenCount
        ? ` Còn ${formatNum(activeNode.hiddenCount - 1)} thế cờ phía sau chưa vẽ.`
        : "";
      if (activeNode.bound === "UPPER") {
        return `Máy chưa biết chắc nhánh này, chỉ biết nó không hơn: ${describeScore(activeNode.score)}.${hiddenSuffix}`;
      }
      if (activeNode.bound === "LOWER") {
        return `Máy chưa biết chắc nhánh này, chỉ biết nó không kém: ${describeScore(activeNode.score)}.${hiddenSuffix}`;
      }
      return `Đi theo số trên bàn, rồi cả hai cùng đi đúng: ${describeScore(activeNode.score)}.${hiddenSuffix}`;
    }

    const tail =
      activeNode.kind === "LIMIT"
        ? ". Máy dừng nhìn ở đây và chỉ ước lượng."
        : ` sau ${activeNode.ply} nước.`;
    return `Đi theo số trên bàn: ${describeScore(activeNode.score)}${tail}`;
  }

  renderTextAndControls() {
    const s = this.state;
    const inspecting =
      !s.thinking && (s.pinnedNodeId !== null || s.hoverNodeId !== null);

    let statusText = "Mời bạn đi trước";
    if (s.status.kind === "WIN") {
      statusText =
        s.status.winner === "X" ? "Bạn thắng rồi!" : "Máy thắng ván này.";
    } else if (s.status.kind === "DRAW") {
      statusText = "Hòa.";
    } else if (s.thinking) {
      statusText = "Máy đang nghĩ...";
    } else if (inspecting) {
      statusText = "Đang đi thử trong đầu máy";
    } else if (s.moves.length > 0) {
      statusText = "Tới lượt bạn";
    }

    this.els.status.textContent = statusText;
    this.els.levelCaption.textContent = `Máy nhìn trước ${LEVEL_LABELS[s.level]}`;
    this.els.treeHeading.textContent = s.thinking
      ? "Máy đang nghĩ"
      : s.moves.length === 0
        ? "Ván trước máy nghĩ gì"
        : "Máy đã nghĩ gì";

    this.els.levelButtons.forEach((btn) => {
      const lvl = Number(btn.dataset.level);
      const active = lvl === s.level;
      btn.setAttribute("aria-pressed", String(active));
      btn.classList.toggle("active", active);
    });

    if (s.search) {
      this.els.treeCounts.textContent = `Xét ${formatNum(s.search.nodesCount)} thế cờ và cắt bỏ ${formatNum(s.search.cutCount)} nhánh. Nếu không cắt thì phải xét ${formatNum(s.search.fullCount)}.`;
    }
  }

  renderMobilePreview(cells, ghosts, visible) {
    const box = this.els.mobilePreview;
    const svg = this.els.mobilePreviewSvg;
    if (!box || !svg) return;
    box.hidden = !visible;
    if (!visible) return;

    const parts = [
      `<path d="M40 4V116M80 4V116M4 40H116M4 80H116" stroke="#2a1a10" stroke-width="2.5" stroke-linecap="round"/>`,
    ];
    for (let sq = 1; sq <= 9; sq++) {
      const cx = ((sq - 1) % 3) * 40 + 20;
      const cy = Math.floor((sq - 1) / 3) * 40 + 20;
      const q = cells[sq];
      const g = !q && ghosts[sq];
      if (q === "X") {
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="14" fill="#f0d5a4" stroke="#9c2f1b" stroke-width="2"/>`,
          `<path d="M${cx - 6} ${cy - 6}L${cx + 6} ${cy + 6}M${cx + 6} ${cy - 6}L${cx - 6} ${cy + 6}" stroke="#9c2f1b" stroke-width="3" stroke-linecap="round"/>`,
        );
      } else if (q === "O") {
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="14" fill="#f0d5a4" stroke="#2a1a10" stroke-width="2"/>`,
          `<circle cx="${cx}" cy="${cy}" r="6.5" fill="none" stroke="#2a1a10" stroke-width="3"/>`,
        );
      } else if (g) {
        const col = g.isMachine ? "#2a1a10" : "#7a2e1d";
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="14" fill="#f4e3c1" stroke="${col}" stroke-width="2" stroke-dasharray="4 3"/>`,
          `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-family="'Podkova', serif" font-weight="700" font-size="15" fill="${col}">${g.step}</text>`,
        );
      }
    }
    svg.innerHTML = parts.join("");
  }

  renderAll({ animateSquare = 0, onImpact = null } = {}) {
    this.renderTextAndControls();

    const s = this.state;
    const { nodes } = s.layout;
    const best = this.bestRootChild();
    const inspectId = !s.thinking
      ? (s.pinnedNodeId ?? s.hoverNodeId)
      : null;
    const inspecting = inspectId !== null && Boolean(nodes[inspectId]);
    const activeNode = inspecting ? nodes[inspectId] : best;
    const { line, activeLineIds } = this.computePath(
      activeNode ? activeNode.id : null,
    );

    const ghosts = {};
    if (inspecting) {
      line.forEach((node, idx) => {
        ghosts[node.move] = {
          step: idx + 1,
          isMachine: idx % 2 === 0,
        };
      });
    }

    const displayMoves = inspecting && s.search ? s.search.moves : s.moves;
    const displayCells = cellsFromMoves(displayMoves);
    const winLine =
      !inspecting && s.status.kind === "WIN" ? s.status.winLine : [];

    this.boardView.render({
      cells: displayCells,
      winLine,
      ghosts,
      animateSquare,
      onImpact,
    });

    // Cập nhật 9 nút HTML phủ lên bàn cờ Pixi để hỗ trợ bàn phím và trình đọc màn hình.
    const legalSet = new Set(s.legal);
    this.els.squareButtons.forEach((btn) => {
      const sq = Number(btn.dataset.square);
      const q = displayCells[sq];
      const ghost = !q && ghosts[sq];
      const pieceDesc =
        q === "X"
          ? ", quân của bạn"
          : q === "O"
            ? ", quân của máy"
            : ghost
              ? `, ô đi thử số ${ghost.step}`
              : ", ô trống";
      btn.setAttribute("aria-label", `${SQUARE_NAMES[sq]}${pieceDesc}`);
      btn.classList.toggle(
        "playable",
        !inspecting &&
          !s.thinking &&
          s.status.kind === "PLAYING" &&
          legalSet.has(sq),
      );
    });

    this.treeView.setSelection(inspecting ? activeNode.id : null, activeLineIds);
    this.els.treeExplain.textContent = this.buildExplanation(
      activeNode,
      line,
      best,
      inspecting,
    );
    this.renderMobilePreview(
      displayCells,
      ghosts,
      s.pinnedNodeId !== null && !s.thinking,
    );
  }
}

const app = new KyDaiApp();
app.start().catch((err) => {
  const el = document.getElementById("status-text");
  if (el) el.textContent = `Không khởi động được lõi cờ: ${err.message}`;
});
