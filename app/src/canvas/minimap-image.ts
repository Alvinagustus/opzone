import { MAP_DARK_FILTER } from '../constants';

function loadImageElement(url: string, crossOrigin: 'anonymous' | null): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin !== null) {
      image.crossOrigin = crossOrigin;
    }
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Image failed to load: ${url}`));
    image.src = url;
  });
}

function supportsCanvasFilter(): boolean {
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) {
    return false;
  }
  probe.filter = 'blur(1px)';
  return probe.filter !== 'none';
}

/**
 * Load a minimap image and pre-tint it for the dark tactical surface. The tint is
 * applied once into an offscreen canvas so per-frame drawing stays cheap.
 * Returns null when the image cannot be loaded at all.
 */
export async function loadMinimapImage(url: string): Promise<CanvasImageSource | null> {
  let image: HTMLImageElement;
  try {
    image = await loadImageElement(url, 'anonymous');
  } catch {
    try {
      image = await loadImageElement(url, null);
    } catch {
      return null;
    }
  }
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (width <= 0 || height <= 0) {
    return null;
  }
  if (!supportsCanvasFilter()) {
    return image;
  }
  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const context = offscreen.getContext('2d');
  if (!context) {
    return image;
  }
  try {
    context.filter = MAP_DARK_FILTER;
    context.drawImage(image, 0, 0, width, height);
    context.filter = 'none';
    context.globalCompositeOperation = 'source-atop';
    context.fillStyle = 'rgba(13, 32, 54, 0.7)';
    context.fillRect(0, 0, width, height);

    // Trace the floor outline once, behind the calibrated image.
    context.globalCompositeOperation = 'destination-over';
    context.globalAlpha = 0.38;
    context.filter = 'brightness(0) invert(1)';
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      context.drawImage(image, dx, dy, width, height);
    }
  } catch {
    return image;
  }
  return offscreen;
}
