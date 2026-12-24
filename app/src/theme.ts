/**
 * Theme colors shared by the canvas renderer and the legend swatches.
 */
export const THEME_COLORS = {
  background: '#101820',
  activeSightline: '#FF4655',
  blockedSightline: '#9AAFC3',
  opAnchor: '#F3F7FA',
  opDeath: '#E2EAF2',
  clusterBadge: '#E2EAF2',
  clusterInk: '#101820',
  selectedUtility: '#00AEEF',
} as const;

/** Write the canvas palette onto :root as CSS custom properties. */
export function applyThemeColors(root: HTMLElement): void {
  root.style.setProperty('--color-active-sightline', THEME_COLORS.activeSightline);
  root.style.setProperty('--color-blocked-sightline', THEME_COLORS.blockedSightline);
  root.style.setProperty('--color-op-anchor', THEME_COLORS.opAnchor);
  root.style.setProperty('--color-op-death', THEME_COLORS.opDeath);
  root.style.setProperty('--color-cluster-badge', THEME_COLORS.clusterBadge);
  root.style.setProperty('--color-cluster-ink', THEME_COLORS.clusterInk);
  root.style.setProperty('--color-selected-utility', THEME_COLORS.selectedUtility);
}
