import { Application, Container, Graphics } from "pixi.js";

const VIEW_W = 480;
const VIEW_H = 640;

const COLOR_DARK = 0x2a1a10;
const COLOR_ACCENT = 0x7a2e1d;
const COLOR_WOOD = 0xc99a62;
const COLOR_CREAM = 0xf4e3c1;
const COLOR_BRANCH = 0x6e4a2c;
const COLOR_CUT_EDGE = 0xb08a5c;
const COLOR_HUMAN_WIN = 0xd8452a;
const COLOR_MINI_BG = 0xfffaf0;

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

// Xếp tọa độ cây từ trái sang phải đúng theo mẫu: lá bị cắt hẹp hơn, cây quá lớn dừng ở tầng còn đọc được.
export function layoutTree(rawNodes) {
  const nodes = rawNodes.map((n) => ({
    ...n,
    children: [...n.children],
    size: 1,
    x: 0,
    y: 0,
    hiddenCount: 0,
  }));

  if (!nodes.length) {
    return { nodes, maxDepth: 0, stepY: 20 };
  }

  let maxDepth = 9;
  while (
    maxDepth > 2 &&
    nodes.filter((n) => n.ply <= maxDepth).length > 230
  ) {
    maxDepth--;
  }

  let deepest = 1;
  for (const n of nodes) {
    if (n.ply > deepest) deepest = n.ply;
  }
  const depthSpan = Math.min(maxDepth, deepest);
  const calcX = (ply) => 16 + Math.pow(ply / depthSpan, 0.9) * 446;

  const computeSize = (n) => {
    let total = 1;
    for (const cid of n.children) {
      total += computeSize(nodes[cid]);
    }
    n.size = total;
    return total;
  };
  computeSize(nodes[0]);

  let cursorY = 0;
  const assignPos = (n) => {
    n.x = calcX(n.ply) - (n.kind === "CUT" ? (446 / depthSpan) * 0.5 : 0);
    if (!n.children.length || n.ply >= maxDepth) {
      const h = n.kind === "CUT" ? 0.7 : 1;
      cursorY += h / 2;
      n.y = cursorY;
      cursorY += h / 2;
      n.hiddenCount = n.children.length ? n.size : 0;
    } else {
      n.children.forEach((cid, idx) => {
        if (n.ply === 0 && idx > 0) cursorY += 0.9;
        assignPos(nodes[cid]);
      });
      const nonCutYs = n.children
        .filter((cid) => nodes[cid].kind !== "CUT")
        .map((cid) => nodes[cid].y);
      const ys = nonCutYs.length
        ? nonCutYs
        : n.children.map((cid) => nodes[cid].y);
      n.y = (ys[0] + ys[ys.length - 1]) / 2;
    }
  };
  assignPos(nodes[0]);

  const stepY = cursorY > 0 ? 612 / cursorY : 20;
  for (const n of nodes) {
    if (n.ply <= maxDepth) {
      n.y = 14 + n.y * stepY;
    }
  }

  return { nodes, maxDepth, stepY };
}

export class TreeView {
  constructor(hostEl) {
    this.hostEl = hostEl;
    this.app = null;
    this.root = null;
    this.baseEdges = null;
    this.activeEdges = null;
    this.stubsLayer = null;
    this.leavesLayer = null;
    this.miniBoardsLayer = null;
    this.cursorLayer = null;
    this.resizeObserver = null;

    this.layout = { nodes: [], maxDepth: 0, stepY: 20 };
    this.selectedId = null;
    this.activeLineIds = new Set();

    // Trạng thái cây mọc dần đúng thứ tự id máy duyệt
    this.revealCount = 0;
    this.growElapsed = 0;
    this.growDuration = 900;
    this.growing = false;
    this.lastCutFlashId = -1;

    this.fit = { scale: 1, ox: 0, oy: 0 };
  }

  async init() {
    const rect = this.hostEl.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || VIEW_W));
    const h = Math.max(360, Math.round(rect.height || 520));

    this.app = new Application();
    await this.app.init({
      width: w,
      height: h,
      antialias: true,
      backgroundAlpha: 0,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: "webgl",
    });

    const canvas = this.app.canvas;
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "tree-canvas";
    this.hostEl.appendChild(canvas);

    this.root = new Container();
    this.baseEdges = new Graphics();
    this.activeEdges = new Graphics();
    this.stubsLayer = new Graphics();
    this.leavesLayer = new Graphics();
    this.miniBoardsLayer = new Graphics();
    this.cursorLayer = new Graphics();

    this.root.addChild(
      this.baseEdges,
      this.activeEdges,
      this.stubsLayer,
      this.leavesLayer,
      this.miniBoardsLayer,
      this.cursorLayer,
    );
    this.app.stage.addChild(this.root);

    this.syncSize();
    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    this.resizeObserver.observe(this.hostEl);

    this.app.ticker.add((ticker) => this.onTick(ticker.deltaMS));
  }

  syncSize() {
    if (!this.app || !this.root) return;
    const rect = this.hostEl.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || VIEW_W));
    const h = Math.max(360, Math.round(rect.height || 520));
    this.app.renderer.resize(w, h);

    const scale = Math.min(w / VIEW_W, h / VIEW_H);
    const ox = (w - VIEW_W * scale) / 2;
    const oy = (h - VIEW_H * scale) / 2;
    this.fit = { scale, ox, oy };
    this.root.position.set(ox, oy);
    this.root.scale.set(scale);
  }

  isGrowing() {
    return this.growing;
  }

  skipGrowth() {
    if (!this.growing) return false;
    this.growing = false;
    this.revealCount = this.layout.nodes.length;
    this.lastCutFlashId = -1;
    this.redraw();
    return true;
  }

  setTree(layout, { selectedId, activeLineIds, animate = false }) {
    this.layout = layout;
    this.selectedId = selectedId;
    this.activeLineIds = activeLineIds;

    const total = layout.nodes.length;
    if (animate && total > 1 && !reducedMotion()) {
      this.growing = true;
      this.growElapsed = 0;
      // Thời lượng mọc tỉ lệ êm theo số nút, đủ nhanh để thấy rõ thứ tự duyệt & chỗ cắt
      this.growDuration = Math.min(1300, Math.max(580, total * 12));
      this.revealCount = 1;
      this.lastCutFlashId = -1;
    } else {
      this.growing = false;
      this.revealCount = total;
      this.lastCutFlashId = -1;
    }
    this.redraw();
  }

  setSelection(selectedId, activeLineIds) {
    this.selectedId = selectedId;
    this.activeLineIds = activeLineIds;
    this.redraw();
  }

  onTick(deltaMS) {
    if (!this.growing) return;
    const total = this.layout.nodes.length;
    this.growElapsed += deltaMS;
    const progress = Math.min(1, this.growElapsed / this.growDuration);
    const nextReveal = Math.max(1, Math.floor(progress * total));

    if (nextReveal !== this.revealCount || progress >= 1) {
      // Ghi nhận nút CUT mới nhất vừa xuất hiện để nhấn nhẹ chỗ cắt tỉa
      this.lastCutFlashId = -1;
      for (let i = Math.min(total - 1, nextReveal - 1); i >= this.revealCount; i--) {
        if (this.layout.nodes[i]?.kind === "CUT") {
          this.lastCutFlashId = i;
          break;
        }
      }
      this.revealCount = progress >= 1 ? total : nextReveal;
      if (progress >= 1) {
        this.growing = false;
        this.lastCutFlashId = -1;
      }
      this.redraw();
    }
  }

  branchWidth(n) {
    const { maxDepth, stepY } = this.layout;
    const cap =
      n.ply === 1 ? 9 : n.ply === maxDepth ? stepY * 0.62 : 7;
    return Math.max(1.3, Math.min(cap, Math.sqrt(n.size) * 1.15));
  }

  drawCurve(g, a, b) {
    const m = (b.x - a.x) * 0.55;
    g.moveTo(a.x, a.y).bezierCurveTo(a.x + m, a.y, b.x - m, b.y, b.x, b.y);
  }

  redraw() {
    if (!this.app) return;
    const { nodes, maxDepth, stepY } = this.layout;
    const limit = Math.min(this.revealCount, nodes.length);

    this.baseEdges.clear();
    this.activeEdges.clear();
    this.stubsLayer.clear();
    this.leavesLayer.clear();
    this.miniBoardsLayer.clear();
    this.cursorLayer.clear();

    if (!nodes.length || limit === 0) return;

    // 1. Vẽ toàn bộ nhánh (theo thứ tự id đã lộ)
    for (let i = 1; i < limit; i++) {
      const k = nodes[i];
      if (k.ply > maxDepth) continue;
      const parent = nodes[k.parent];
      if (!parent) continue;

      const isCut = k.kind === "CUT";
      const width = isCut ? Math.min(3.4, stepY * 0.5) : this.branchWidth(k);
      this.drawCurve(this.baseEdges, parent, k);
      this.baseEdges.stroke({
        width,
        color: isCut ? COLOR_CUT_EDGE : COLOR_BRANCH,
        cap: isCut ? "butt" : "round",
      });
    }

    // 2. Đường đang chọn (tô đậm màu đỏ gạch #7a2e1d)
    for (let i = 1; i < limit; i++) {
      const k = nodes[i];
      if (k.ply > maxDepth || !this.activeLineIds.has(k.id)) continue;
      const parent = nodes[k.parent];
      if (!parent) continue;
      this.drawCurve(this.activeEdges, parent, k);
      this.activeEdges.stroke({
        width: Math.max(4, this.branchWidth(k)),
        color: COLOR_ACCENT,
        cap: "round",
      });
    }

    // 3. Mấu cành bị cưa tại các nút CUT
    const rx = Math.min(3.4, stepY * 0.32);
    const ry = Math.min(5.6, stepY * 0.46);
    const stubLine = Math.min(1.5, stepY * 0.2);
    for (let i = 1; i < limit; i++) {
      const k = nodes[i];
      if (k.ply > maxDepth || k.kind !== "CUT") continue;
      this.stubsLayer
        .ellipse(k.x, k.y, rx, ry)
        .fill({ color: COLOR_WOOD })
        .stroke({ width: stubLine, color: COLOR_DARK });

      if (this.growing && k.id === this.lastCutFlashId) {
        this.stubsLayer
          .circle(k.x, k.y, Math.max(8, ry * 1.8))
          .stroke({ width: 2.5, color: COLOR_ACCENT, alpha: 0.7 });
      }
    }

    // 4. Chấm kết quả ở các lá (hoặc rìa tầng cắt bớt)
    const leafR = Math.max(1.8, Math.min(6, stepY * 0.4));
    for (let i = 1; i < limit; i++) {
      const k = nodes[i];
      if (k.ply > maxDepth || k.kind === "CUT") continue;
      if (k.children.length && k.ply < maxDepth) continue;

      const fill = k.hiddenCount
        ? COLOR_WOOD
        : k.score > 0
          ? COLOR_DARK
          : k.score < 0
            ? COLOR_HUMAN_WIN
            : COLOR_CREAM;
      const stroke = k.score < 0 && !k.hiddenCount ? COLOR_HUMAN_WIN : COLOR_DARK;
      this.leavesLayer
        .circle(k.x, k.y, leafR)
        .fill({ color: fill })
        .stroke({ width: 2, color: stroke });
    }

    // 5. Bàn cờ thu nhỏ ở tầng 1 cho từng nước ứng viên của máy
    for (const cid of nodes[0].children) {
      if (cid >= limit) continue;
      const k = nodes[cid];
      const bg = this.activeLineIds.has(k.id) ? COLOR_WOOD : COLOR_MINI_BG;
      const gx = k.x;
      const gy = k.y;

      this.miniBoardsLayer
        .roundRect(gx - 15, gy - 15, 30, 30, 3)
        .fill({ color: bg })
        .stroke({ width: 2, color: COLOR_DARK });

      this.miniBoardsLayer.moveTo(gx - 5, gy - 13).lineTo(gx - 5, gy + 13);
      this.miniBoardsLayer.moveTo(gx + 5, gy - 13).lineTo(gx + 5, gy + 13);
      this.miniBoardsLayer.moveTo(gx - 13, gy - 5).lineTo(gx + 13, gy - 5);
      this.miniBoardsLayer.moveTo(gx - 13, gy + 5).lineTo(gx + 13, gy + 5);
      this.miniBoardsLayer.stroke({ width: 1, color: COLOR_DARK, alpha: 0.38 });

      const dotX = gx + (((k.move - 1) % 3) - 1) * 9.6;
      const dotY = gy + (Math.floor((k.move - 1) / 3) - 1) * 9.6;
      this.miniBoardsLayer.circle(dotX, dotY, 4.6).fill({ color: COLOR_DARK });
    }

    // 6. Vòng con trỏ chọn ở nút đang đi thử (tầng > 1)
    if (
      this.selectedId !== null &&
      this.selectedId < limit &&
      nodes[this.selectedId]
    ) {
      const sel = nodes[this.selectedId];
      if (sel.ply > 1 && sel.ply <= maxDepth) {
        this.cursorLayer
          .circle(sel.x, sel.y, 10)
          .stroke({ width: 3.5, color: COLOR_ACCENT });
      }
    }
  }

  findNearestNode(clientX, clientY) {
    if (!this.app) return null;
    const rect = this.hostEl.getBoundingClientRect();
    const vx = (clientX - rect.left - this.fit.ox) / this.fit.scale;
    const vy = (clientY - rect.top - this.fit.oy) / this.fit.scale;

    let best = null;
    let bestDist = Infinity;
    const { nodes, maxDepth } = this.layout;
    for (const n of nodes) {
      if (n.ply >= 1 && n.ply <= maxDepth) {
        const d = Math.hypot(n.x - vx, (n.y - vy) * 1.6);
        if (d < bestDist) {
          bestDist = d;
          best = n;
        }
      }
    }
    return best;
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.app?.destroy(true, { children: true });
  }
}
