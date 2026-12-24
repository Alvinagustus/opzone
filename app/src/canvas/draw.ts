import type {
  DeathRecord,
  KillCluster,
  KillRecord,
  MapMeta,
  PlacedUtility,
  UvPoint,
} from '../types';
import { THEME_COLORS } from '../theme';
import { gameToMinimap } from '../geometry';
import { hexToRgba } from '../format';
import { utilityTypeById } from '../data/utilities';
import { layoutCallouts } from './callout-layout';

const BADGE_RADIUS_PX = 9.5;
const HANDLE_RADIUS_PX = 5;
const PANEL_BACKGROUND = THEME_COLORS.background;
const FALLBACK_GRID = 'rgba(148, 163, 184, 0.09)';
const FALLBACK_INK = '#CBD5E1';
const FALLBACK_MUTED = '#8A9BB0';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export interface MapRenderState {
  mapMeta: MapMeta | null;
  kills: readonly KillRecord[];
  deaths: readonly DeathRecord[];
  clusters: readonly KillCluster[];
  utilities: readonly PlacedUtility[];
  blocked: readonly boolean[];
  selectedUtilityId: number | null;
  showCallouts: boolean;
  image: CanvasImageSource | null;
  imageStatus: 'loading' | 'loaded' | 'error';
  keyboardCursor: UvPoint | null;
}

function drawFallbackGrid(context: CanvasRenderingContext2D, width: number, height: number): void {
  context.fillStyle = '#0B121B';
  context.fillRect(0, 0, width, height);
  const steps = 10;
  context.strokeStyle = FALLBACK_GRID;
  context.lineWidth = 1;
  for (let i = 1; i < steps; i++) {
    const x = Math.round((width * i) / steps) + 0.5;
    const y = Math.round((height * i) / steps) + 0.5;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }
}

function drawFallbackMessage(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  status: MapRenderState['imageStatus'],
): void {
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const cx = width / 2;
  const cy = height / 2;
  const message = status === 'loading' ? 'Loading minimap image...' : 'Minimap image unavailable';
  const bandWidth = Math.min(width - 24, 340);
  const bandHeight = 84;
  context.fillStyle = 'rgba(7, 12, 18, 0.92)';
  context.fillRect(cx - bandWidth / 2, cy - bandHeight / 2, bandWidth, bandHeight);
  context.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  context.lineWidth = 1;
  context.strokeRect(
    cx - bandWidth / 2 + 0.5,
    cy - bandHeight / 2 + 0.5,
    bandWidth - 1,
    bandHeight - 1,
  );
  context.fillStyle = FALLBACK_INK;
  context.font = `700 20px ${FONT_SANS}`;
  context.fillText(map.name, cx, cy - 20);
  context.fillStyle = status === 'loading' ? FALLBACK_MUTED : '#F5A65B';
  context.font = `600 13px ${FONT_SANS}`;
  context.fillText(message, cx, cy + 6);
  context.fillStyle = FALLBACK_MUTED;
  context.font = `12px ${FONT_SANS}`;
  context.fillText('Grid: u and v run 0 to 1 across this square', cx, cy + 26);

  context.textAlign = 'left';
  context.fillStyle = FALLBACK_MUTED;
  context.fillText('0', 6, height - 8);
  context.textAlign = 'right';
  context.fillText('1', width - 6, height - 8);
}

function drawCallouts(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
): void {
  context.font = `500 11px ${FONT_SANS}`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const layout = layoutCallouts({
    callouts: map.callouts,
    width,
    height,
    measureText: (text) => context.measureText(text).width,
  });
  context.fillStyle = '#93A7BC';
  for (const dot of layout.dots) {
    context.beginPath();
    context.arc(dot.x, dot.y, 2, 0, Math.PI * 2);
    context.fill();
  }
  context.lineWidth = 3;
  context.strokeStyle = 'rgba(4, 9, 15, 0.85)';
  context.fillStyle = '#CBD5E1';
  for (const label of layout.labels) {
    context.strokeText(label.label, label.textX, label.textY);
    context.fillText(label.label, label.textX, label.textY);
  }
}

function drawSightlines(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  kills: readonly KillRecord[],
  blocked: readonly boolean[],
): void {
  if (kills.length === 0) {
    return;
  }
  const activePath = new Path2D();
  const blockedPath = new Path2D();
  for (let i = 0; i < kills.length; i++) {
    const kill = kills[i];
    const p1 = gameToMinimap(kill.op_x, kill.op_y, map);
    const p2 = gameToMinimap(kill.vic_x, kill.vic_y, map);
    const path = blocked[i] === true ? blockedPath : activePath;
    path.moveTo(p1.u * width, p1.v * height);
    path.lineTo(p2.u * width, p2.v * height);
  }
  context.lineCap = 'round';
  context.lineWidth = 1.25;
  context.strokeStyle = hexToRgba(THEME_COLORS.activeSightline, 0.82);
  context.stroke(activePath);
  context.strokeStyle = hexToRgba(THEME_COLORS.blockedSightline, 0.85);
  context.stroke(blockedPath);
}

function drawAnchorDots(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  kills: readonly KillRecord[],
): void {
  if (kills.length === 0) {
    return;
  }
  const path = new Path2D();
  for (const kill of kills) {
    const { u, v } = gameToMinimap(kill.op_x, kill.op_y, map);
    const x = u * width;
    const y = v * height;
    path.moveTo(x + 2.4, y);
    path.arc(x, y, 2.4, 0, Math.PI * 2);
  }
  context.fillStyle = THEME_COLORS.opAnchor;
  context.fill(path);
}

function drawDeaths(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  deaths: readonly DeathRecord[],
): void {
  if (deaths.length === 0) {
    return;
  }
  const size = 4.4;
  const path = new Path2D();
  for (const death of deaths) {
    const { u, v } = gameToMinimap(death.x, death.y, map);
    const x = u * width;
    const y = v * height;
    path.moveTo(x - size, y - size);
    path.lineTo(x + size, y + size);
    path.moveTo(x + size, y - size);
    path.lineTo(x - size, y + size);
  }
  context.lineCap = 'round';
  context.lineWidth = 4.2;
  context.strokeStyle = 'rgba(4, 9, 15, 0.85)';
  context.stroke(path);
  context.lineWidth = 2.1;
  context.strokeStyle = THEME_COLORS.opDeath;
  context.stroke(path);
}

function drawClusters(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  clusters: readonly KillCluster[],
): void {
  if (clusters.length === 0) {
    return;
  }
  const circlePath = new Path2D();
  const labels: { x: number; y: number; text: string }[] = [];
  for (const cluster of clusters) {
    if (cluster.count < 2) {
      continue;
    }
    const { u, v } = gameToMinimap(cluster.x, cluster.y, map);
    const x = u * width;
    const y = v * height;
    circlePath.moveTo(x + BADGE_RADIUS_PX, y);
    circlePath.arc(x, y, BADGE_RADIUS_PX, 0, Math.PI * 2);
    labels.push({ x, y, text: String(cluster.count) });
  }
  if (labels.length === 0) {
    return;
  }
  context.fillStyle = THEME_COLORS.clusterBadge;
  context.fill(circlePath);
  context.lineWidth = 2;
  context.strokeStyle = '#0A1017';
  context.stroke(circlePath);
  context.fillStyle = THEME_COLORS.clusterInk;
  context.font = `700 11px ${FONT_SANS}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const label of labels) {
    context.fillText(label.text, label.x, label.y + 0.5);
  }
}

function drawHandle(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  selected: boolean,
  label: string,
): void {
  const radius = selected ? HANDLE_RADIUS_PX + 2 : HANDLE_RADIUS_PX;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = selected ? '#FFFFFF' : '#DDE6F0';
  context.stroke();
  context.fillStyle = '#0A1017';
  context.font = `700 ${selected ? 10 : 9}px ${FONT_SANS}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, x, y + 0.5);
}

function drawUtilities(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  map: MapMeta,
  utilities: readonly PlacedUtility[],
  selectedUtilityId: number | null,
): void {
  for (let index = 0; index < utilities.length; index++) {
    const utility = utilities[index];
    const type = utilityTypeById(utility.typeId);
    const selected = utility.id === selectedUtilityId;
    const color = type.color;
    if (utility.kind === 'circle') {
      const { u, v } = gameToMinimap(utility.x, utility.y, map);
      const cx = u * width;
      const cy = v * height;
      const rx = Math.max(1, Math.abs(utility.radius * map.x_multiplier) * width);
      const ry = Math.max(1, Math.abs(utility.radius * map.y_multiplier) * height);
      context.beginPath();
      context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      context.fillStyle = hexToRgba(color, selected ? 0.24 : 0.16);
      context.fill();
      context.lineWidth = selected ? 2.5 : 1.6;
      context.strokeStyle = color;
      context.stroke();
      if (selected) {
        context.beginPath();
        context.ellipse(cx, cy, rx + 3, ry + 3, 0, 0, Math.PI * 2);
        context.lineWidth = 1;
        context.strokeStyle = hexToRgba('#FFFFFF', 0.7);
        context.stroke();
        drawHandle(context, cx, cy, color, true, String(index + 1));
      } else {
        context.beginPath();
        context.arc(cx, cy, 4.5, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        context.lineWidth = 1.5;
        context.strokeStyle = '#0A1017';
        context.stroke();
      }
      continue;
    }
    const a = gameToMinimap(utility.ax, utility.ay, map);
    const b = gameToMinimap(utility.bx, utility.by, map);
    const ax = a.u * width;
    const ay = a.v * height;
    const bx = b.u * width;
    const by = b.v * height;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(ax, ay);
    context.lineTo(bx, by);
    context.lineWidth = 7;
    context.strokeStyle = hexToRgba(color, selected ? 0.4 : 0.28);
    context.stroke();
    context.beginPath();
    context.moveTo(ax, ay);
    context.lineTo(bx, by);
    context.lineWidth = selected ? 2.6 : 2;
    context.strokeStyle = color;
    context.stroke();
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    context.beginPath();
    context.arc(mx, my, 9, 0, Math.PI * 2);
    context.fillStyle = '#0A1017';
    context.fill();
    context.lineWidth = 1.5;
    context.strokeStyle = color;
    context.stroke();
    context.fillStyle = color;
    context.font = `700 11px ${FONT_SANS}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(index + 1), mx, my + 0.5);
    drawHandle(context, ax, ay, color, selected, 'A');
    drawHandle(context, bx, by, color, selected, 'B');
  }
}

function drawKeyboardCursor(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  cursor: UvPoint | null,
): void {
  if (!cursor) {
    return;
  }
  const x = cursor.u * width;
  const y = cursor.v * height;
  context.save();
  context.strokeStyle = '#7DD3FC';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x - 10, y);
  context.lineTo(x + 10, y);
  context.moveTo(x, y - 10);
  context.lineTo(x, y + 10);
  context.stroke();
  context.beginPath();
  context.arc(x, y, 6, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}

/**
 * Draw one full frame at CSS pixel dimensions. The caller has already set the
 * backing store to cssWidth * dpr and applied the DPR transform, so all
 * coordinates here are CSS pixels.
 */
export function drawFrame(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: MapRenderState,
): void {
  context.clearRect(0, 0, width, height);
  context.fillStyle = PANEL_BACKGROUND;
  context.fillRect(0, 0, width, height);

  const map = state.mapMeta;
  if (!map) {
    context.fillStyle = FALLBACK_MUTED;
    context.font = `600 14px ${FONT_SANS}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('Loading OpZone data...', width / 2, height / 2);
    return;
  }

  const hasImage = state.image !== null && state.imageStatus === 'loaded';
  if (hasImage && state.image) {
    context.drawImage(state.image, 0, 0, width, height);
  } else {
    drawFallbackGrid(context, width, height);
  }

  drawSightlines(context, width, height, map, state.kills, state.blocked);
  drawAnchorDots(context, width, height, map, state.kills);
  drawDeaths(context, width, height, map, state.deaths);
  drawClusters(context, width, height, map, state.clusters);
  if (state.showCallouts) {
    drawCallouts(context, width, height, map);
  }
  drawUtilities(context, width, height, map, state.utilities, state.selectedUtilityId);
  drawKeyboardCursor(context, width, height, state.keyboardCursor);
  if (!hasImage) {
    drawFallbackMessage(context, width, height, map, state.imageStatus);
  }

  context.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  context.lineWidth = 1;
  context.strokeRect(0.5, 0.5, width - 1, height - 1);
}
