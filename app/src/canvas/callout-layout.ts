import type { Callout } from '../types';
import { calloutLabel } from '../geometry';

export const CALLOUT_MARGIN_PX = 8;
export const CALLOUT_COLLISION_PADDING_PX = 4;
const CALLOUT_LINE_HEIGHT_PX = 12;
const CALLOUT_LABEL_GAP_PX = 6;
const ELLIPSIS = '...';

export interface CalloutBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface CalloutLabelPlacement {
  label: string;
  dotX: number;
  dotY: number;
  textX: number;
  textY: number;
  box: CalloutBox;
}

export interface CalloutLayoutResult {
  labels: CalloutLabelPlacement[];
  dots: { x: number; y: number }[];
}

export interface CalloutLayoutInput {
  callouts: readonly Callout[];
  width: number;
  height: number;
  measureText: (text: string) => number;
  lineHeight?: number;
  margin?: number;
  collisionPadding?: number;
}

interface PlacementContext {
  width: number;
  height: number;
  margin: number;
  lineHeight: number;
  collisionPadding: number;
  measureText: (text: string) => number;
  maxTextWidth: number;
  accepted: CalloutLabelPlacement[];
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

/** True when two boxes come within `padding` px of each other. */
export function boxesOverlap(a: CalloutBox, b: CalloutBox, padding: number): boolean {
  return (
    a.left < b.right + padding &&
    a.right + padding > b.left &&
    a.top < b.bottom + padding &&
    a.bottom + padding > b.top
  );
}

/**
 * Short display name for a crowded label: drops a trailing parenthetical
 * suffix such as " (Attacker Side)" or " (Mid)". Returns null when the label
 * has no distinct short form.
 */
export function conciseLabel(label: string): string | null {
  const match = /^(.*?)\s+\([^()]+\)\s*$/.exec(label);
  if (!match) {
    return null;
  }
  const base = match[1].trim();
  if (base.length === 0 || base === label) {
    return null;
  }
  return base;
}

/** Shorten a label to the longest form that measures inside maxWidth, or null. */
function fitLabel(
  text: string,
  maxWidth: number,
  measureText: (text: string) => number,
): string | null {
  if (maxWidth <= 0) {
    return null;
  }
  if (measureText(text) <= maxWidth) {
    return text;
  }
  const available = maxWidth - measureText(ELLIPSIS);
  if (available <= 0) {
    return null;
  }
  let best = '';
  for (let end = 1; end <= text.length; end++) {
    const candidate = text.slice(0, end).trimEnd();
    if (measureText(candidate) > available) {
      break;
    }
    best = candidate;
  }
  if (best.length === 0) {
    return null;
  }
  const shortened = `${best}${ELLIPSIS}`;
  return measureText(shortened) <= maxWidth ? shortened : null;
}

/**
 * Preferred offset first (right of the dot, text centered slightly above it),
 * then above, below, left and a second row below.
 */
function candidatePositions(
  dotX: number,
  dotY: number,
  textWidth: number,
  lineHeight: number,
  collisionPadding: number,
): { textX: number; textY: number }[] {
  const gap = CALLOUT_LABEL_GAP_PX;
  const step = lineHeight + Math.max(2, collisionPadding) + 2;
  return [
    { textX: dotX + gap, textY: dotY - 5 },
    { textX: dotX + gap, textY: dotY - step - 5 },
    { textX: dotX + gap, textY: dotY + step - 5 },
    { textX: dotX - gap - textWidth, textY: dotY - 5 },
    { textX: dotX + gap, textY: dotY + 2 * step - 5 },
  ];
}

/**
 * Place one label inside the canvas margins without colliding with an
 * accepted box. When `preferredOnly` is true only the default offset is
 * tried; otherwise only the alternate offsets are tried. Returns null when
 * the text cannot fit or every allowed position is blocked.
 */
function placeLabel(
  text: string | null,
  dotX: number,
  dotY: number,
  context: PlacementContext,
  preferredOnly: boolean,
): CalloutLabelPlacement | null {
  if (text === null) {
    return null;
  }
  const fitted = fitLabel(text, context.maxTextWidth, context.measureText);
  if (fitted === null) {
    return null;
  }
  const textWidth = context.measureText(fitted);
  if (textWidth <= 0) {
    return null;
  }
  const { width, height, margin, lineHeight, collisionPadding } = context;
  const minX = margin;
  const maxX = width - margin - textWidth;
  const minY = margin + lineHeight / 2;
  const maxY = height - margin - lineHeight / 2;
  const positions = candidatePositions(dotX, dotY, textWidth, lineHeight, collisionPadding);
  const start = preferredOnly ? 0 : 1;
  const end = preferredOnly ? 1 : positions.length;
  for (let index = start; index < end; index++) {
    const textX = clamp(positions[index].textX, minX, maxX);
    const textY = clamp(positions[index].textY, minY, maxY);
    const box: CalloutBox = {
      left: textX,
      top: textY - lineHeight / 2,
      right: textX + textWidth,
      bottom: textY + lineHeight / 2,
    };
    if (
      box.left < margin ||
      box.top < margin ||
      box.right > width - margin ||
      box.bottom > height - margin
    ) {
      continue;
    }
    if (context.accepted.some((item) => boxesOverlap(item.box, box, collisionPadding))) {
      continue;
    }
    return { label: fitted, dotX, dotY, textX, textY, box };
  }
  return null;
}

/**
 * Lay out callout labels for the canvas. Every accepted label box stays inside
 * the canvas with at least `margin` px on all four sides, is measured with
 * measureText, and does not overlap an earlier accepted box within
 * `collisionPadding` px. When the full label cannot be placed at its preferred
 * offset the concise name is tried next, then alternate offsets around the
 * dot, and the label is skipped when nothing fits. Labels wider than the
 * available width are shortened with an ellipsis or skipped. Primary dots are
 * emitted for every callout.
 */
export function layoutCallouts(input: CalloutLayoutInput): CalloutLayoutResult {
  const margin = input.margin ?? CALLOUT_MARGIN_PX;
  const context: PlacementContext = {
    width: input.width,
    height: input.height,
    margin,
    lineHeight: input.lineHeight ?? CALLOUT_LINE_HEIGHT_PX,
    collisionPadding: input.collisionPadding ?? CALLOUT_COLLISION_PADDING_PX,
    measureText: input.measureText,
    maxTextWidth: input.width - 2 * margin - CALLOUT_LABEL_GAP_PX,
    accepted: [],
  };
  const dots: { x: number; y: number }[] = [];

  for (const callout of input.callouts) {
    const dotX = callout.u * input.width;
    const dotY = callout.v * input.height;
    dots.push({ x: dotX, y: dotY });

    const fullLabel = calloutLabel(callout);
    const shortLabel = conciseLabel(fullLabel);
    const fullIsWide = context.measureText(fullLabel) > context.maxTextWidth;
    const preferredOrder: (string | null)[] =
      fullIsWide && shortLabel !== null ? [shortLabel, fullLabel] : [fullLabel, shortLabel];
    const alternateOrder: (string | null)[] =
      shortLabel !== null ? [shortLabel, fullLabel] : [fullLabel];
    let placement: CalloutLabelPlacement | null = null;
    for (const text of preferredOrder) {
      placement = placeLabel(text, dotX, dotY, context, true);
      if (placement) {
        break;
      }
    }
    if (!placement) {
      for (const text of alternateOrder) {
        placement = placeLabel(text, dotX, dotY, context, false);
        if (placement) {
          break;
        }
      }
    }
    if (placement) {
      context.accepted.push(placement);
    }
  }
  return { labels: context.accepted, dots };
}