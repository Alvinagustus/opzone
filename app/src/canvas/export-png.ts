import { formatPercent } from '../data/stats';

export interface ExportMapMeta {
  mapName: string;
  mapKey: string;
  side: string;
  subheading: string;
  deniedPercent: number;
  blockedKills: number;
  activeKills: number;
}

export interface ExportPngResult {
  ok: boolean;
  filename: string;
  reason?: string;
}

/**
 * Render an annotated PNG snapshot combining a dark tactical header/footer
 * with the live tactical map canvas, then trigger a browser download.
 */
export function exportAnnotatedMapPng(
  canvas: HTMLCanvasElement,
  meta: ExportMapMeta,
): ExportPngResult {
  const filename = `opzone-${meta.mapKey}-${meta.side}.png`;
  const width = canvas.width || 760;
  const height = canvas.height || 760;
  const headerHeight = 68;
  const footerHeight = 32;

  const out = document.createElement('canvas');
  out.width = width;
  out.height = headerHeight + height + footerHeight;
  const ctx = out.getContext('2d');
  if (!ctx) {
    return { ok: false, filename, reason: 'Canvas 2D context unavailable.' };
  }

  // Background frame
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, out.width, out.height);

  // Header bar
  ctx.fillStyle = '#141e28';
  ctx.fillRect(0, 0, width, headerHeight);
  ctx.strokeStyle = '#344554';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerHeight - 0.5);
  ctx.lineTo(width, headerHeight - 0.5);
  ctx.stroke();

  ctx.fillStyle = '#edf4fa';
  ctx.font = '600 20px "Space Grotesk Variable", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(`OpZone — ${meta.mapName}`, 18, 13);

  ctx.fillStyle = '#b0c1d1';
  ctx.font = '450 13px "Space Grotesk Variable", system-ui, sans-serif';
  ctx.fillText(meta.subheading, 18, 41);

  // Right-aligned coverage stat
  const deniedText = `${formatPercent(meta.deniedPercent)} denied`;
  const countText = `${meta.blockedKills} / ${meta.activeKills} sightlines`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#00aeef';
  ctx.font = '600 18px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(deniedText, width - 18, 14);
  ctx.fillStyle = '#b0c1d1';
  ctx.font = '450 12px "Space Grotesk Variable", system-ui, sans-serif';
  ctx.fillText(countText, width - 18, 41);
  ctx.textAlign = 'left';

  // Tactical map canvas
  try {
    ctx.drawImage(canvas, 0, headerHeight, width, height);
  } catch {
    return {
      ok: false,
      filename,
      reason: 'Could not read map canvas for export.',
    };
  }

  // Footer bar
  const footerY = headerHeight + height;
  ctx.fillStyle = '#141e28';
  ctx.fillRect(0, footerY, width, footerHeight);
  ctx.strokeStyle = '#344554';
  ctx.beginPath();
  ctx.moveTo(0, footerY + 0.5);
  ctx.lineTo(width, footerY + 0.5);
  ctx.stroke();
  ctx.fillStyle = '#b0c1d1';
  ctx.font = '450 11px "Space Grotesk Variable", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    'OpZone · 2D horizontal sightline projection · VALORANT is a trademark of Riot Games, Inc.',
    18,
    footerY + footerHeight / 2,
  );

  let dataUrl: string;
  try {
    dataUrl = out.toDataURL('image/png');
  } catch {
    return {
      ok: false,
      filename,
      reason: 'Map image origin blocked PNG export. Retry map or export Markdown brief instead.',
    };
  }

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return { ok: true, filename };
}
