import type { StrategyItem } from './types';

const FONT_SANS = '"Space Grotesk Variable", system-ui, sans-serif';
const FONT_MONO = '"JetBrains Mono", Consolas, monospace';

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: number,
  color: string,
): void {
  const angle = Math.atan2(by - ay, bx - ax);
  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.56);
  ctx.lineTo(-size, size * 0.56);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawFreehand(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: Extract<StrategyItem, { kind: 'draw' }>,
  selected: boolean,
): void {
  if (item.points.length < 2) {
    return;
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (selected) {
    ctx.beginPath();
    ctx.moveTo(item.points[0].u * width, item.points[0].v * height);
    for (let i = 1; i < item.points.length; i++) {
      ctx.lineTo(item.points[i].u * width, item.points[i].v * height);
    }
    ctx.strokeStyle = 'rgba(0, 174, 239, 0.55)';
    ctx.lineWidth = item.weight + 6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(item.points[0].u * width, item.points[0].v * height);
  for (let i = 1; i < item.points.length; i++) {
    ctx.lineTo(item.points[i].u * width, item.points[i].v * height);
  }
  ctx.strokeStyle = item.color;
  ctx.lineWidth = item.weight;
  ctx.setLineDash(item.dashed ? [item.weight * 2.5, item.weight * 1.8] : []);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: Extract<StrategyItem, { kind: 'arrow' }>,
  selected: boolean,
): void {
  const ax = item.from.u * width;
  const ay = item.from.v * height;
  const bx = item.to.u * width;
  const by = item.to.v * height;
  if (Math.hypot(bx - ax, by - ay) < 4) {
    return;
  }
  ctx.save();
  ctx.lineCap = 'round';
  if (selected) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = 'rgba(0, 174, 239, 0.55)';
    ctx.lineWidth = item.weight + 6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.strokeStyle = item.color;
  ctx.lineWidth = item.weight;
  ctx.setLineDash(item.dashed ? [item.weight * 2.5, item.weight * 1.8] : []);
  ctx.stroke();
  ctx.setLineDash([]);
  drawArrowHead(ctx, ax, ay, bx, by, 8 + item.weight * 1.6, item.color);
  ctx.restore();
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: Extract<StrategyItem, { kind: 'note' }>,
  selected: boolean,
): void {
  const x = item.pos.u * width;
  const y = item.pos.v * height;
  ctx.save();
  ctx.font = `600 12px ${FONT_SANS}`;
  const metrics = ctx.measureText(item.text);
  const padX = 8;
  const boxW = metrics.width + padX * 2;
  const boxH = 22;
  ctx.fillStyle = 'rgba(10, 16, 23, 0.88)';
  ctx.strokeStyle = selected ? '#00aeef' : item.color;
  ctx.lineWidth = selected ? 2.2 : 1.4;
  ctx.beginPath();
  ctx.roundRect(x - boxW / 2, y - boxH / 2, boxW, boxH, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = item.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(item.text, x, y + 0.5);
  ctx.restore();
}

function drawAgent(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: Extract<StrategyItem, { kind: 'agent' }>,
  selected: boolean,
): void {
  const x = item.pos.u * width;
  const y = item.pos.v * height;
  const radius = 14;
  const accent = item.team === 'ally' ? '#38bdf8' : '#f43f5e';
  const fill = item.team === 'ally' ? '#0c2740' : '#3a1019';
  ctx.save();
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, radius + 4, 0, Math.PI * 2);
    ctx.strokeStyle = '#00aeef';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = accent;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(item.role.slice(0, 3).toUpperCase(), x, y + 0.5);
  ctx.restore();
}

function drawSpike(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  item: Extract<StrategyItem, { kind: 'spike' }>,
  selected: boolean,
): void {
  const x = item.pos.u * width;
  const y = item.pos.v * height;
  const r = 12;
  ctx.save();
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = '#00aeef';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = '#f59e0b';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0a1017';
  ctx.stroke();
  ctx.fillStyle = '#0a1017';
  ctx.font = `800 11px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('S', x, y + 0.5);
  ctx.restore();
}

export function drawStrategyLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  items: readonly StrategyItem[],
  selectedId: number | null,
  draftItem: StrategyItem | null = null,
): void {
  for (const item of items) {
    const selected = item.id === selectedId;
    switch (item.kind) {
      case 'draw':
        drawFreehand(ctx, width, height, item, selected);
        break;
      case 'arrow':
        drawArrow(ctx, width, height, item, selected);
        break;
      case 'note':
        drawNote(ctx, width, height, item, selected);
        break;
      case 'agent':
        drawAgent(ctx, width, height, item, selected);
        break;
      case 'spike':
        drawSpike(ctx, width, height, item, selected);
        break;
    }
  }
  if (draftItem) {
    ctx.save();
    ctx.globalAlpha = 0.82;
    drawStrategyLayer(ctx, width, height, [draftItem], null, null);
    ctx.restore();
  }
}