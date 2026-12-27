import type {
  DeathRecord,
  KillCluster,
  KillRecord,
  MapMeta,
  PlacedUtility,
  UvPoint,
  UtilityHandle,
} from '../types';
import { calloutLabel, minimapToGame, nearestCallout } from '../geometry';
import {
  eventToUv,
  hitCircleBody,
  hitMarker,
  hitUtilityHandle,
  resolveMapHit,
} from './hit-test';
import { drawFrame, type MapRenderState } from './draw';
import type { StrategyItem, StrategyTool } from '../strategy/types';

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
  strategyItems?: readonly StrategyItem[];
  strategyDraft?: StrategyItem | null;
  selectedStrategyId?: number | null;
  strategyTool?: StrategyTool;
  showSightlines?: boolean;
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
  onStrategyPointerDown?: (uv: UvPoint, width: number, height: number) => boolean;
  onStrategyPointerMove?: (uv: UvPoint) => boolean;
  onStrategyPointerUp?: () => boolean;
}

interface DragState {
  pointerId: number;
  utilityId: number;
  handle: UtilityHandle;
}

export class TacticalMap {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly callbacks: TacticalMapCallbacks;
  private state: TacticalMapState = {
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
  private frameHandle = 0;
  private drag: DragState | null = null;
  private keyboardCursor: UvPoint | null = null;
  private pointerFocus = false;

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

  private canvasSize(): { width: number; height: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { width: rect.width || 1, height: rect.height || 1 };
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerFocus = true;
    if (this.keyboardCursor !== null) {
      this.keyboardCursor = null;
      this.requestRender();
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const map = this.state.mapMeta;
    if (!map) {
      return;
    }
    const { width, height } = this.canvasSize();
    const rect = this.canvas.getBoundingClientRect();
    const uv = eventToUv(event.clientX, event.clientY, rect);
    if (this.callbacks.onStrategyPointerDown?.(uv, width, height)) {
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Best effort capture while drawing.
      }
      event.preventDefault();
      return;
    }
    const hit = resolveMapHit({
      uv,
      map,
      width,
      height,
      utilities: this.state.utilities,
      deaths: this.state.deaths,
      clusters: this.state.clusters,
      allowMarkers: !event.shiftKey,
    });
    if (hit) {
      switch (hit.kind) {
        case 'handle':
          this.beginDrag(event, hit.utilityId, hit.handle);
          break;
        case 'death':
          this.callbacks.onActivateDeath(hit.death);
          break;
        case 'cluster':
          this.callbacks.onActivateCluster(hit.cluster);
          break;
        case 'circle':
          this.callbacks.onSelectUtility(hit.utilityId);
          break;
      }
      return;
    }
    this.callbacks.onPlace(uv.u, uv.v);
  };

  private beginDrag(event: PointerEvent, utilityId: number, handle: UtilityHandle): void {
    this.drag = { pointerId: event.pointerId, utilityId, handle };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort; pointermove still fires over the canvas.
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
    const rect = this.canvas.getBoundingClientRect();
    const uv = eventToUv(event.clientX, event.clientY, rect);
    const game = minimapToGame(uv.u, uv.v, map);
    if (this.callbacks.onStrategyPointerMove?.(uv)) {
      event.preventDefault();
      return;
    }
    if (this.drag && this.drag.pointerId === event.pointerId) {
      // Raw game coordinates: the controller clamps the dragged utility.
      this.callbacks.onDrag(this.drag.utilityId, this.drag.handle, game.x, game.y);
      event.preventDefault();
      return;
    }
    if (event.pointerType === 'mouse') {
      const width = rect.width || 1;
      const height = rect.height || 1;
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

  private cursorFor(uv: UvPoint, width: number, height: number, map: MapMeta): string {
    if (this.state.strategyTool && this.state.strategyTool !== 'utility') {
      if (this.state.strategyTool === 'select') return 'move';
      if (this.state.strategyTool === 'erase') return 'not-allowed';
      return 'crosshair';
    }
    if (hitUtilityHandle(this.state.utilities, uv, map, width, height)) {
      return 'grab';
    }
    if (hitCircleBody(this.state.utilities, uv, map)) {
      return 'pointer';
    }
    const markerHit = hitMarker(
      uv,
      map,
      this.state.deaths,
      this.state.clusters,
      width,
      height,
    );
    return markerHit ? 'pointer' : 'crosshair';
  }

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.callbacks.onStrategyPointerUp?.()) {
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release errors when capture was never granted.
      }
      return;
    }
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
    if (this.pointerFocus) {
      this.pointerFocus = false;
      return;
    }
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
    const renderState: MapRenderState = {
      ...this.state,
      keyboardCursor: this.keyboardCursor,
    };
    drawFrame(context, cssWidth, cssHeight, renderState);
  }
}
