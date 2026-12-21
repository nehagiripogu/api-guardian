import { isObject } from '../util';

/** Resolves a local JSON pointer (`#/components/schemas/User`). Returns undefined if it doesn't exist. */
export function resolvePointer(doc: unknown, ref: string): unknown {
  if (ref === '#' || ref === '#/') return doc;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = doc;
  for (const raw of ref.slice(2).split('/')) {
    const key = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(node)) node = node[Number(key)];
    else if (isObject(node)) node = node[key];
    else return undefined;
    if (node === undefined) return undefined;
  }
  return node;
}

/**
 * Follows a chain of $refs on a non-schema object (parameter, response, request body, header).
 * Gives up on external or cyclic references and returns null.
 */
export function deref(doc: unknown, value: unknown): Record<string, unknown> | null {
  const seen = new Set<string>();
  let node = value;
  while (isObject(node) && typeof node.$ref === 'string') {
    if (!node.$ref.startsWith('#') || seen.has(node.$ref)) return null;
    seen.add(node.$ref);
    node = resolvePointer(doc, node.$ref);
  }
  return isObject(node) ? node : null;
}
