/**
 * Typed DOM lookup. Throws a descriptive error instead of returning a cast
 * `null` when the element is missing.
 */
export function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`OpZone: required element #${id} is missing from index.html.`);
  }
  return element as T;
}

/** Typed lookup for radio inputs in a named group. */
export function radioGroup(name: string): HTMLInputElement[] {
  const nodes = document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);
  if (nodes.length === 0) {
    throw new Error(`OpZone: no input[name="${name}"] elements found in index.html.`);
  }
  return [...nodes];
}
