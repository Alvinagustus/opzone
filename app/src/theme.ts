/**
 * Theme colors shared by the canvas renderer, the legend swatches and the
 * inline SVG favicon. The CSS custom properties are applied at boot so the
 * stylesheet never hard-codes a second copy of these values.
 */
export const THEME_COLORS = {
  background: '#070c12',
  activeSightline: '#FF4655',
  blockedSightline: '#64748B',
  opAnchor: '#FF8A94',
  opDeath: '#FF1744',
  clusterBadge: '#FFD166',
  clusterInk: '#111820',
} as const;

/** Write the canvas palette onto :root as CSS custom properties. */
export function applyThemeColors(root: HTMLElement): void {
  root.style.setProperty('--color-active-sightline', THEME_COLORS.activeSightline);
  root.style.setProperty('--color-blocked-sightline', THEME_COLORS.blockedSightline);
  root.style.setProperty('--color-op-anchor', THEME_COLORS.opAnchor);
  root.style.setProperty('--color-op-death', THEME_COLORS.opDeath);
  root.style.setProperty('--color-cluster-badge', THEME_COLORS.clusterBadge);
  root.style.setProperty('--color-cluster-ink', THEME_COLORS.clusterInk);
}

/** Fill the legend's active sightline hex label from the shared palette. */
export function applyLegendLabels(documentRoot: Document): void {
  const label = documentRoot.getElementById('legend-active-hex');
  if (label) {
    label.textContent = THEME_COLORS.activeSightline;
  }
}
