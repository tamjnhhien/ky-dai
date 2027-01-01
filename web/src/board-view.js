import { Application, Container, Graphics, Text } from "pixi.js";

const VIRTUAL_SIZE = 600;
const CELL = 200;
const PIECE_SCALE = 0.86;

const COLOR_DARK = 0x2a1a10;
const COLOR_RED = 0x9c2f1b;
const COLOR_ACCENT = 0x7a2e1d;
const COLOR_CREAM = 0xf4e3c1;
const COLOR_FACE = 0xf0d5a4;
const COLOR_RIM_DARK = 0x5b3318;
const COLOR_RIM_MID = 0xa9713c;
const COLOR_BEVEL = 0xfff6e0;

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

// Vẽ vòng nét đứt đều bằng các cung tròn để đĩa đi thử sắc nét trên mọi màn hình HiDPI.
function drawDashedCircle(g, cx, cy, r, dashCount, color, width) {
  const step = (Math.PI * 2) / dashCount;
  const arcLen = step * 0.58;
  for (let i = 0; i < dashCount; i++) {
    const a0 = i * step;
    const a1 = a0 + arcLen;
    g.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
    g.arc(cx, cy, r, a0, a1);
  }
  g.stroke({ width, color, cap: "butt" });
}

export class BoardView {
  constructor(hostEl) {
    this.hostEl = hostEl;
    this.app = null;
    this.root = null;
    this.gridLayer = null;
    this.hoverLayer = null;
    this.piecesLayer = null;
    this.ghostLayer = null;
    this.resizeObserver = null;

    this.state = {
      cells: Array(10).fill(""),
      winLine: [],
      ghosts: {},
      hoverSquare: 0,
    };
    this.dropAnim = null;
    this.pieceNodes = new Map();
    this.ghostTexts = [];
  }

  async init() {
    const rect = this.hostEl.getBoundingClientRect();
    const size = Math.max(240, Math.round(rect.width || 480));

    this.app = new Application();
    await this.app.init({
      width: size,
      height: size,
      antialias: true,
      backgroundAlpha: 0,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: "webgl",
    });

    const canvas = this.app.canvas;
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "board-canvas";
    this.hostEl.prepend(canvas);

    this.root = new Container();
    this.gridLayer = new Graphics();
    this.hoverLayer = new Graphics();
    this.piecesLayer = new Container();
    this.ghostLayer = new Container();

    this.root.addChild(
      this.gridLayer,
      this.hoverLayer,
      this.piecesLayer,
      this.ghostLayer,
    );
    this.app.stage.addChild(this.root);

    this.drawGrid();
    this.syncSize();

    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    this.resizeObserver.observe(this.hostEl);

    this.app.ticker.add((ticker) => this.onTick(ticker.deltaMS));
  }

  syncSize() {
    if (!this.app || !this.root) return;
    const rect = this.hostEl.getBoundingClientRect();
    const size = Math.max(200, Math.round(rect.width || 480));
    this.app.renderer.resize(size, size);
    const scale = size / VIRTUAL_SIZE;
    this.root.scale.set(scale);
  }

  drawGrid() {
    const g = this.gridLayer;
    g.clear();

    // Đường sáng hắt mép rãnh khắc gỗ
    g.moveTo(202, 12).lineTo(202, 588);
    g.moveTo(402, 12).lineTo(402, 588);
    g.moveTo(12, 202).lineTo(588, 202);
    g.moveTo(12, 402).lineTo(588, 402);
    g.stroke({ width: 9, color: COLOR_CREAM, alpha: 0.55, cap: "round" });

    // Đường rãnh chính khắc sâu trên mặt gỗ
    g.moveTo(200, 10).lineTo(200, 586);
    g.moveTo(400, 10).lineTo(400, 586);
    g.moveTo(10, 200).lineTo(586, 200);
    g.moveTo(10, 400).lineTo(586, 400);
    g.stroke({ width: 8, color: COLOR_DARK, cap: "round" });
  }

  createPieceContainer(side, isWinning) {
    const wrapper = new Container();
    const shadow = new Graphics();
    shadow.ellipse(6, 18, 93, 88).fill({ color: COLOR_DARK, alpha: 0.42 });

    const disc = new Graphics();
    const color = side === "X" ? COLOR_RED : COLOR_DARK;
    const ringWidth = isWinning ? 11 : 4;

    // Thân đĩa gỗ hai lớp tạo độ dày quân cờ tướng
    disc.circle(0, 6, 92).fill({ color: COLOR_RIM_DARK });
    disc.circle(0, -2, 92).fill({ color: COLOR_RIM_MID });
    disc.circle(0, -3, 86).fill({ color: COLOR_FACE });

    // Vân gỗ mảnh chạy ngang mặt quân
    disc.moveTo(-72, -26).bezierCurveTo(-30, -38, 30, -34, 74, -20);
    disc.moveTo(-82, 4).bezierCurveTo(-34, -8, 38, -4, 83, 10);
    disc.moveTo(-68, 40).bezierCurveTo(-20, 28, 28, 30, 70, 42);
    disc.stroke({ width: 3, color: COLOR_RIM_MID, alpha: 0.34, cap: "round" });

    // Vòng chỉ khắc quanh mặt quân (đậm hơn khi nằm trên hàng thắng)
    disc.circle(0, -3, 70).stroke({ width: ringWidth, color });

    // Chữ khắc X hoặc O kèm viền sáng nổi
    if (side === "X") {
      disc.moveTo(-26.5, -28.5).lineTo(29.5, 27.5);
      disc.moveTo(29.5, -28.5).lineTo(-26.5, 27.5);
      disc.stroke({ width: 17, color: COLOR_BEVEL, cap: "round" });

      disc.moveTo(-28, -31).lineTo(28, 25);
      disc.moveTo(28, -31).lineTo(-28, 25);
      disc.stroke({ width: 16, color, cap: "round" });
    } else {
      disc.circle(1.5, -0.5, 36).stroke({ width: 17, color: COLOR_BEVEL });
      disc.circle(0, -3, 36).stroke({ width: 16, color });
    }

    wrapper.addChild(shadow, disc);
    wrapper._shadow = shadow;
    wrapper._disc = disc;
    return wrapper;
  }

  setHover(square) {
    if (this.state.hoverSquare === square) return;
    this.state.hoverSquare = square;
    this.redrawHover();
  }

  redrawHover() {
    if (!this.hoverLayer) return;
    const g = this.hoverLayer;
    g.clear();
    const sq = this.state.hoverSquare;
    if (sq >= 1 && sq <= 9 && !this.state.cells[sq]) {
      const col = (sq - 1) % 3;
      const row = Math.floor((sq - 1) / 3);
      g.circle(col * CELL + 100, row * CELL + 100, 88).fill({
        color: COLOR_DARK,
        alpha: 0.12,
      });
    }
  }

  render({ cells, winLine = [], ghosts = {}, animateSquare = 0, onImpact = null }) {
    this.state.cells = cells;
    this.state.winLine = winLine;
    this.state.ghosts = ghosts;

    if (!this.app) return;

    this.redrawHover();

    // Dựng lại lớp quân cờ
    for (const child of this.piecesLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    this.pieceNodes.clear();

    const winSet = new Set(winLine);
    for (let sq = 1; sq <= 9; sq++) {
      const side = cells[sq];
      if (!side) continue;
      const col = (sq - 1) % 3;
      const row = Math.floor((sq - 1) / 3);
      const node = this.createPieceContainer(side, winSet.has(sq));
      node.position.set(col * CELL + 100, row * CELL + 100);
      node.scale.set(PIECE_SCALE);
      this.piecesLayer.addChild(node);
      this.pieceNodes.set(sq, node);
    }

    // Dựng lại lớp đĩa đi thử có số
    for (const child of this.ghostLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    this.ghostTexts = [];

    for (let sq = 1; sq <= 9; sq++) {
      const ghost = ghosts[sq];
      if (!ghost || cells[sq]) continue;
      const col = (sq - 1) % 3;
      const row = Math.floor((sq - 1) / 3);
      const cx = col * CELL + 100;
      const cy = row * CELL + 100;

      const box = new Container();
      box.position.set(cx, cy);
      box.scale.set(PIECE_SCALE);

      const color = ghost.isMachine ? COLOR_DARK : COLOR_ACCENT;
      const g = new Graphics();
      g.circle(0, 0, 74).fill({ color: COLOR_CREAM, alpha: 0.84 });
      drawDashedCircle(g, 0, 0, 74, 18, color, 6);

      const label = new Text({
        text: String(ghost.step),
        style: {
          fontFamily: "Podkova, Georgia, serif",
          fontWeight: "700",
          fontSize: 84,
          fill: color,
        },
      });
      label.anchor.set(0.5, 0.5);
      label.position.set(0, 2);

      box.addChild(g, label);
      this.ghostLayer.addChild(box);
      this.ghostTexts.push(label);
    }

    if (animateSquare && this.pieceNodes.has(animateSquare)) {
      if (reducedMotion()) {
        this.dropAnim = null;
        if (onImpact) onImpact();
      } else {
        this.dropAnim = {
          square: animateSquare,
          elapsed: 0,
          duration: 260,
          impacted: false,
          onImpact,
        };
        this.applyDropPose(this.pieceNodes.get(animateSquare), 0);
      }
    } else {
      this.dropAnim = null;
    }
  }

  applyDropPose(node, progress) {
    if (!node) return;
    if (progress >= 1) {
      node._disc.position.set(0, 0);
      node._disc.scale.set(1);
      node._disc.alpha = 1;
      node._shadow.position.set(0, 0);
      node._shadow.scale.set(1);
      node._shadow.alpha = 1;
      return;
    }

    // Pha 1 (0 -> 0.62): quân rơi có gia tốc trọng lực xuống bàn; pha 2 (0.62 -> 1): nảy nén nhẹ.
    if (progress <= 0.62) {
      const u = progress / 0.62;
      const easeIn = u * u * (2.2 - 1.2 * u);
      const lift = (1 - easeIn) * -46;
      const sc = 1.28 + (0.965 - 1.28) * easeIn;
      node._disc.position.set(0, lift);
      node._disc.scale.set(sc);
      node._disc.alpha = Math.min(1, u * 1.9);

      node._shadow.position.set((1 - easeIn) * 14, (1 - easeIn) * 20);
      node._shadow.scale.set(1 + (1 - easeIn) * 0.16);
      node._shadow.alpha = 0.25 + 0.75 * easeIn;
    } else {
      const u = (progress - 0.62) / 0.38;
      const sc = 0.965 + (1 - 0.965) * u;
      node._disc.position.set(0, 0);
      node._disc.scale.set(sc);
      node._disc.alpha = 1;

      node._shadow.position.set(0, 0);
      node._shadow.scale.set(1);
      node._shadow.alpha = 1;
    }
  }

  onTick(deltaMS) {
    if (!this.dropAnim) return;
    const anim = this.dropAnim;
    anim.elapsed += deltaMS;
    const p = Math.min(1, anim.elapsed / anim.duration);
    const node = this.pieceNodes.get(anim.square);
    this.applyDropPose(node, p);

    if (!anim.impacted && p >= 0.58) {
      anim.impacted = true;
      anim.onImpact?.();
    }
    if (p >= 1) {
      this.dropAnim = null;
    }
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.app?.destroy(true, { children: true });
  }
}
