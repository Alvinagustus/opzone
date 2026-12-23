import type {
  DeathRecord,
  KillCluster,
  KillRecord,
  MapMeta,
  PlacedUtility,
  Point,
  UtilityHandle,
} from '../types';
import {
  ACTIVE_SIGHTLINE_COLOR,
  BLOCKED_SIGHTLINE_COLOR,
  CLUSTER_BADGE_COLOR,
  OP_ANCHOR_COLOR,
  OP_DEATH_COLOR,
} from '../constants';
import { calloutLabel, clampGamePoint, gameToMinimap, minimapToGame, nearestCallout } from '../geometry';
import { hexToRgba } from '../format';
import { utilityTypeById } from '../data/utilities';

const HANDLE_HIT_PX = 14;
const MARKER_HIT_PX = 10;
const CLUSTER_HIT_PX = 16;
const BADGE_RADIUS_PX = 9.5;
const HANDLE_RADIUS_PX = 5;
const PANEL_BACKGROUND = '#070C12';
const FALLBACK_GRID = 'rgba(148, 163, 184, 0.09)';
const FALLBACK_INK = '#CBD5E1';
const FALLBACK_MUTED = '#8A9BB0';

export interface TacticalMapState {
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
}

export interface PointerInfo {
  u: number;
  v: number;
  gameX: number;
  gameY: number;
  label: string;
  keyboard?: boolean;
}

export interface TacticalMapCallbacks {
  onPlace: (u: number, v: number) => void;
  onSelectUtility: (id: number | null) => void;
  onDrag: (id: number, handle: UtilityHandle, gameX: number, gameY: number) => void;
  onDragEnd: () => void;
  onActivateCluster: (cluster: KillCluster) => void;
  onActivateDeath: (death: DeathRecord) => void;
  onPointerInfo: (info: PointerInfo | null) => void;
}

interface DragState {
  pointerId: number;
  utilityId: number;
  handle: UtilityHandle;
  moved: boolean;
}

export function emptyMapState(): TacticalMapState {
  return {
    mapMeta: null,
    kills: [],
    deaths: [],
    clusters: [],
    utilities: [],
    blocked: [],
  selectedUtilityId: null,
    showCallouts: false,
    image: null,
    imageStatus: 'loading',
  };
}

export class TacticalMap {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly callbacks: TacticalMapCallbacks;
  private state: TacticalMapState = emptyMapState();
  private frameHandle = 0;
  private drag: DragState | null = null;
  private keyboardCursor: { u: number; v: number } | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: TacticalMapCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D context is not available in this browser.');
    }
    this.context = context;
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('pointercancel', this.handlePointerUp);
    canvas.addEventListener('pointerleave', this.handlePointerLeave);
    canvas.addEventListener('keydown', this.handleKeyDown);
    canvas.addEventListener('focus', this.handleFocus);
    canvas.addEventListener('blur', this.handleBlur);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => this.requestRender());
      observer.observe(canvas);
    }
  }

  update(state: TacticalMapState): void {
    this.state = state;
    this.requestRender();
  }

  requestRender(): void {
    if (this.frameHandle !== 0) {
      return;
    }
    this.frameHandle = requestAnimationFrame(() => {
      this.frameHandle = 0;
      this.draw();
    });
  }

  private eventToUv(event: PointerEvent | MouseEvent): { u: number; v: number } {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;
    const u = Math.min(1, Math.max(0, (event.clientX - rect.left) / width));
    const v = Math.min(1, Math.max(0, (event.clientY - rect.top) / height));
    return { u, v };
  }

  private gameToScreen(point: Point, map: MapMeta, width: number, height: number): Point {
    const { u, v } = gameToMinimap(point.x, point.y, map);
    return { x: u * width, y: v * height };
  }

  private nearestDeath(uv: { u: number; v: number }, width: number, height: number): { death: DeathRecord; distance: number } | null {
    const map = this.state.mapMeta;
    if (!map) {
      return null;
    }
    let best: { death: DeathRecord; distance: number } | null = null;
    for (const death of this.state.deaths) {
      const { u, v } = gameToMinimap(death.x, death.y, map);
      const distance = Math.hypot(u * width - uv.u * width, v * height - uv.v * height);
      if (distance <= MARKER_HIT_PX && (best === null || distance < best.distance)) {
        best = { death, distance };
      }
    }
    return best;
  }

  private nearestCluster(uv: { u: number; v: number }, width: number, height: number): { cluster: KillCluster; distance: number } | null {
    const map = this.state.mapMeta;
    if (!map) {
      return null;
    }
    let best: { cluster: KillCluster; distance: number } | null = null;
    for (const cluster of this.state.clusters) {
      if (cluster.count < 2) {
        continue;
      }
      const { u, v } = gameToMinimap(cluster.x, cluster.y, map);
      const distance = Math.hypot(u * width - uv.u * width, v * height - uv.v * height);
      if (distance <= CLUSTER_HIT_PX && (best === null || distance < best.distance)) {
        best = { cluster, distance };
      }
    }
    return best;
  }

  private markerAt(uv: { u: number; v: number }, width: number, height: number): 'death' | 'cluster' | null {
    const deathHit = this.nearestDeath(uv, width, height);
    const clusterHit = this.nearestCluster(uv, width, height);
    if (clusterHit && (!deathHit || clusterHit.distance <= deathHit.distance)) {
      return 'cluster';
    }
    if (deathHit) {
      return 'death';
    }
    return null;
  }

  private hitUtilityHandle(uv: { u: number; v: number }, width: number, height: number): { id: number; handle: UtilityHandle } | null {
    const map = this.state.mapMeta;
    if (!map) {
      return null;
    }
    const px = uv.u * width;
    const py = uv.v * height;
    for (let i = this.state.utilities.length - 1; i >= 0; i--) {
      const utility = this.state.utilities[i];
      if (utility.kind === 'circle') {
        const screen = this.gameToScreen({ x: utility.x, y: utility.y }, map, width, height);
        if (Math.hypot(screen.x - px, screen.y - py) <= HANDLE_HIT_PX) {
          return { id: utility.id, handle: 'center' };
        }
      } else {
        const handles: [UtilityHandle, Point][] = [
          ['a', { x: utility.ax, y: utility.ay }],
          ['b', { x: utility.bx, y: utility.by }],
        ];
        for (const [handle, point] of handles) {
          const screen = this.gameToScreen(point, map, width, height);
          if (Math.hypot(screen.x - px, screen.y - py) <= HANDLE_HIT_PX) {
            return { id: utility.id, handle };
          }
        }
      }
    }
    return null;
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const map = this.state.mapMeta;
    if (!map) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;
    const uv = this.eventToUv(event);
    const game = minimapToGame(uv.u, uv.v, map);

    const handleHit = this.hitUtilityHandle(uv, width, height);
    if (handleHit) {
      this.beginDrag(event, handleHit.id, handleHit.handle);
      return;
    }

    if (!event.shiftKey) {
      const markerHit = this.markerAt(uv, width, height);
      if (markerHit === 'death') {
        const hit = this.nearestDeath(uv, width, height);
        if (hit) {
          this.callbacks.onActivateDeath(hit.death);
          return;
        }
      }
      if (markerHit === 'cluster') {
        const hit = this.nearestCluster(uv, width, height);
        if (hit) {
          this.callbacks.onActivateCluster(hit.cluster);
          return;
        }
      }

      for (let i = this.state.utilities.length - 1; i >= 0; i--) {
        const utility = this.state.utilities[i];
        if (utility.kind === 'circle') {
          const dx = game.x - utility.x;
          const dy = game.y - utility.y;
          if (dx * dx + dy * dy <= utility.radius * utility.radius) {
            this.callbacks.onSelectUtility(utility.id);
            return;
          }
        }
      }
    }

    this.callbacks.onPlace(uv.u, uv.v);
  };

  private beginDrag(event: PointerEvent, utilityId: number, handle: UtilityHandle): void {
    this.drag = { pointerId: event.pointerId, utilityId, handle, moved: false };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort; window-level listeners still work.
    }
    this.callbacks.onSelectUtility(utilityId);
    this.canvas.style.cursor = 'grabbing';
    event.preventDefault();
  }

  private handlePointerMove = (event: PointerEvent): void => {
    const map = this.state.mapMeta;
    if (!map) {
      return;
    }
    const uv = this.eventToUv(event);
    const game = minimapToGame(uv.u, uv.v, map);
    if (this.drag && this.drag.pointerId === event.pointerId) {
      this.drag.moved = true;
      const clamped = clampGamePoint(game, map);
      this.callbacks.onDrag(this.drag.utilityId, this.drag.handle, clamped.x, clamped.y);
      event.preventDefault();
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;
    if (event.pointerType === 'mouse') {
      this.canvas.style.cursor = this.cursorFor(uv, width, height, map);
    }
    const nearest = nearestCallout(map, uv.u, uv.v);
    this.callbacks.onPointerInfo({
      u: uv.u,
      v: uv.v,
      gameX: game.x,
      gameY: game.y,
      label: nearest ? calloutLabel(nearest.callout) : '',
    });
  };

  private cursorFor(uv: { u: number; v: number }, width: number, height: number, map: MapMeta): string {
    if (this.hitUtilityHandle(uv, width, height)) {
      return 'grab';
    }
    const game = minimapToGame(uv.u, uv.v, map);
    for (const utility of this.state.utilities) {
      if (utility.kind === 'circle') {
        const dx = game.x - utility.x;
        const dy = game.y - utility.y;
        if (dx * dx + dy * dy <= utility.radius * utility.radius) {
          return 'pointer';
        }
      }
    }
    if (this.markerAt(uv, width, height) !== null) {
      return 'pointer';
    }
    return 'crosshair';
  }

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.drag || this.drag.pointerId !== event.pointerId) {
      return;
    }
    try {
      this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release errors when capture was never granted.
    }
    this.drag = null;
    this.canvas.style.cursor = 'crosshair';
    this.callbacks.onDragEnd();
  };

  private handlePointerLeave = (): void => {
    if (!this.drag) {
      this.callbacks.onPointerInfo(null);
    }
  };

  private handleFocus = (): void => {
    if (!this.keyboardCursor) {
      this.keyboardCursor = { u: 0.5, v: 0.5 };
      this.emitKeyboardCursor();
    }
    this.requestRender();
  };

  private handleBlur = (): void => {
    this.keyboardCursor = null;
    this.requestRender();
  };

  private emitKeyboardCursor(): void {
    const map = this.state.mapMeta;
    const cursor = this.keyboardCursor;
    if (!map || !cursor) {
      return;
    }
    const game = minimapToGame(cursor.u, cursor.v, map);
    const nearest = nearestCallout(map, cursor.u, cursor.v);
    this.callbacks.onPointerInfo({
      u: cursor.u,
      v: cursor.v,
      gameX: game.x,
      gameY: game.y,
      label: nearest ? calloutLabel(nearest.callout) : '',
      keyboard: true,
    });
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    const map = this.state.mapMeta;
    if (!map) {
      return;
    }
    let du = 0;
    let dv = 0;
    const step = event.shiftKey ? 0.05 : 0.015;
    if (event.key === 'ArrowLeft') {
      du = -step;
    } else if (event.key === 'ArrowRight') {
      du = step;
    } else if (event.key === 'ArrowUp') {
      dv = -step;
    } else if (event.key === 'ArrowDown') {
      dv = step;
    }
    if (du !== 0 || dv !== 0) {
      if (this.state.selectedUtilityId === null) {
        const current = this.keyboardCursor ?? { u: 0.5, v: 0.5 };
        this.keyboardCursor = {
          u: Math.min(0.99, Math.max(0.01, current.u + du)),
          v: Math.min(0.99, Math.max(0.01, current.v + dv)),
        };
        event.preventDefault();
        this.emitKeyboardCursor();
        this.requestRender();
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (this.state.selectedUtilityId === null && this.keyboardCursor) {
        event.preventDefault();
        this.callbacks.onPlace(this.keyboardCursor.u, this.keyboardCursor.v);
      }
    }
  };

  private draw(): void {
    const canvas = this.canvas;
    const context = this.context;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = rect.width;
    const cssHeight = rect.height;
    if (cssWidth <= 0 || cssHeight <= 0) {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);
    context.fillStyle = PANEL_BACKGROUND;
    context.fillRect(0, 0, cssWidth, cssHeight);

    const map = this.state.mapMeta;
    if (!map) {
      context.fillStyle = FALLBACK_MUTED;
      context.font = '600 14px system-ui, -apple-system, "Segoe UI", sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('Loading OpZone data...', cssWidth / 2, cssHeight / 2);
      return;
    }

    if (this.state.image && this.state.imageStatus === 'loaded') {
      context.drawImage(this.state.image, 0, 0, cssWidth, cssHeight);
    } else {
      this.drawFallbackGrid(context, cssWidth, cssHeight);
    }

    this.drawSightlines(context, cssWidth, cssHeight, map);
    this.drawAnchorDots(context, cssWidth, cssHeight, map);
    this.drawDeaths(context, cssWidth, cssHeight, map);
    this.drawClusters(context, cssWidth, cssHeight, map);
    if (this.state.showCallouts) {
      this.drawCallouts(context, cssWidth, cssHeight, map);
    }
    this.drawUtilities(context, cssWidth, cssHeight, map);
    this.drawKeyboardCursor(context, cssWidth, cssHeight);
    if (!(this.state.image && this.state.imageStatus === 'loaded')) {
      this.drawFallbackMessage(context, cssWidth, cssHeight, map);
    }

    context.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    context.lineWidth = 1;
    context.strokeRect(0.5, 0.5, cssWidth - 1, cssHeight - 1);
  }

  private drawFallbackGrid(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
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

  private drawFallbackMessage(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const cx = width / 2;
    const cy = height / 2;
    const message =
      this.state.imageStatus === 'loading' ? 'Loading minimap image...' : 'Minimap image unavailable';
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
    context.font = '700 20px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.fillText(map.name, cx, cy - 20);
    context.fillStyle = this.state.imageStatus === 'loading' ? FALLBACK_MUTED : '#F5A65B';
    context.font = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.fillText(message, cx, cy + 6);
    context.fillStyle = FALLBACK_MUTED;
    context.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.fillText('Grid: u and v run 0 to 1 across this square', cx, cy + 26);

    context.textAlign = 'left';
    context.fillStyle = FALLBACK_MUTED;
    context.fillText('0', 6, height - 8);
    context.textAlign = 'right';
    context.fillText('1', width - 6, height - 8);
  }

  private drawCallouts(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    context.font = '500 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    for (const callout of map.callouts) {
      const x = callout.u * width;
      const y = callout.v * height;
      context.beginPath();
      context.arc(x, y, 2, 0, Math.PI * 2);
      context.fillStyle = '#93A7BC';
      context.fill();
      const label = calloutLabel(callout);
      const tx = Math.min(width - 6, x + 6);
      const ty = Math.max(8, Math.min(height - 8, y - 5));
      context.lineWidth = 3;
      context.strokeStyle = 'rgba(4, 9, 15, 0.85)';
      context.strokeText(label, tx, ty);
      context.fillStyle = '#CBD5E1';
      context.fillText(label, tx, ty);
    }
  }

  private drawSightlines(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    const kills = this.state.kills;
    if (kills.length === 0) {
      return;
    }
    const paths: [boolean, Path2D][] = [
      [false, new Path2D()],
      [true, new Path2D()],
    ];
    for (let i = 0; i < kills.length; i++) {
      const kill = kills[i];
      const p1 = gameToMinimap(kill.op_x, kill.op_y, map);
      const p2 = gameToMinimap(kill.vic_x, kill.vic_y, map);
      const isBlocked = this.state.blocked[i] === true;
      const path = isBlocked ? paths[1][1] : paths[0][1];
      path.moveTo(p1.u * width, p1.v * height);
      path.lineTo(p2.u * width, p2.v * height);
    }
    context.lineCap = 'round';
    context.lineWidth = 1.25;
    context.strokeStyle = hexToRgba(ACTIVE_SIGHTLINE_COLOR, 0.82);
    context.stroke(paths[0][1]);
    context.strokeStyle = hexToRgba(BLOCKED_SIGHTLINE_COLOR, 0.85);
    context.stroke(paths[1][1]);
  }

  private drawAnchorDots(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    const kills = this.state.kills;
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
    context.fillStyle = OP_ANCHOR_COLOR;
    context.fill(path);
  }

  private drawDeaths(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    const deaths = this.state.deaths;
    if (deaths.length === 0) {
      return;
    }
    const size = 4.4;
    const outline = new Path2D();
    const inner = new Path2D();
    for (const death of deaths) {
      const { u, v } = gameToMinimap(death.x, death.y, map);
      const x = u * width;
      const y = v * height;
      outline.moveTo(x - size, y - size);
      outline.lineTo(x + size, y + size);
      outline.moveTo(x + size, y - size);
      outline.lineTo(x - size, y + size);
      inner.moveTo(x - size, y - size);
      inner.lineTo(x + size, y + size);
      inner.moveTo(x + size, y - size);
      inner.lineTo(x - size, y + size);
    }
    context.lineCap = 'round';
    context.lineWidth = 4.2;
    context.strokeStyle = 'rgba(4, 9, 15, 0.85)';
    context.stroke(outline);
    context.lineWidth = 2.1;
    context.strokeStyle = OP_DEATH_COLOR;
    context.stroke(inner);
  }

  private drawClusters(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    const clusters = this.state.clusters;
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
    context.fillStyle = CLUSTER_BADGE_COLOR;
    context.fill(circlePath);
    context.lineWidth = 2;
    context.strokeStyle = '#0A1017';
    context.stroke(circlePath);
    context.fillStyle = '#111820';
    context.font = '700 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const label of labels) {
      context.fillText(label.text, label.x, label.y + 0.5);
    }
  }
  private drawUtilities(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    map: MapMeta,
  ): void {
    const utilities = this.state.utilities;
    for (let index = 0; index < utilities.length; index++) {
      const utility = utilities[index];
      const type = utilityTypeById(utility.typeId);
      const selected = utility.id === this.state.selectedUtilityId;
      const color = type.color;
      if (utility.kind === 'circle') {
        const { u, v } = gameToMinimap(utility.x, utility.y, map);
        const cx = u * width;
        const cy = v * height;
        const rx = Math.abs(utility.radius * map.x_multiplier) * width;
        const ry = Math.abs(utility.radius * map.y_multiplier) * height;
        context.beginPath();
        context.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        context.fillStyle = hexToRgba(color, selected ? 0.24 : 0.16);
        context.fill();
        context.lineWidth = selected ? 2.5 : 1.6;
        context.strokeStyle = color;
        context.stroke();
        if (selected) {
          context.beginPath();
          context.ellipse(cx, cy, Math.max(1, rx) + 3, Math.max(1, ry) + 3, 0, 0, Math.PI * 2);
          context.lineWidth = 1;
          context.strokeStyle = hexToRgba('#FFFFFF', 0.7);
          context.stroke();
        }
        if (selected) {
          this.drawHandle(context, cx, cy, color, true, String(index + 1));
        } else {
          context.beginPath();
          context.arc(cx, cy, 4.5, 0, Math.PI * 2);
          context.fillStyle = color;
          context.fill();
          context.lineWidth = 1.5;
          context.strokeStyle = '#0A1017';
          context.stroke();
        }
      } else {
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
        context.font = '700 11px system-ui, -apple-system, "Segoe UI", sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(String(index + 1), mx, my + 0.5);
        this.drawHandle(context, ax, ay, color, selected, 'A');
        this.drawHandle(context, bx, by, color, selected, 'B');
      }
    }
  }

  private drawKeyboardCursor(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    const cursor = this.keyboardCursor;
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

  private drawHandle(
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
    context.font = `700 ${selected ? 10 : 9}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, x, y + 0.5);
  }
}
