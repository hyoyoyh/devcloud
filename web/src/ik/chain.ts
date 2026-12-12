import type { BbGroup } from '../bbmodel/types';

/** Named groups from the model root down to `tip` (inclusive), or null if there is no such bone. */
export function bonePath(root: BbGroup, tip: string): string[] | null {
  const walk = (g: BbGroup, path: string[]): string[] | null => {
    const here = g.name ? [...path, g.name] : path;
    if (g.name === tip) return here;
    for (const c of g.children) {
      const found = walk(c, here);
      if (found) return found;
    }
    return null;
  };
  return tip ? walk(root, []) : null;
}

/**
 * IK chain ending at `tip` (the wrist/ankle: its pivot follows the target) that rotates up to `rotated`
 * bones above it. Returns [root-most rotated bone, …, tip]; shorter when the hierarchy runs out.
 */
export function ikChain(root: BbGroup, tip: string, rotated: number): string[] {
  const path = bonePath(root, tip);
  if (!path) return [];
  return path.slice(Math.max(0, path.length - 1 - Math.max(1, Math.floor(rotated))));
}

/** How many bones above `tip` can be rotated. */
export function maxRotated(root: BbGroup, tip: string): number {
  return Math.max(0, (bonePath(root, tip)?.length ?? 1) - 1);
}
