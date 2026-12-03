/**
 * Workspace icons: the rules the upload form, the server and the
 * workspace-icons bucket (20261204100000_workspace_icons.sql) all share.
 */

export const WORKSPACE_ICON_BUCKET = "workspace-icons";
/** Mirrors the bucket's own limits, so the form can say what to fix. */
export const MAX_ICON_BYTES = 2 * 1024 * 1024;
const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
export const ICON_TYPES = Object.keys(EXT_BY_TYPE);

/** What's wrong with this file as an icon, or null when it's fine. */
export function iconProblem(file: { type: string; size: number }): string | null {
  if (!EXT_BY_TYPE[file.type]) return "Use a PNG, JPG or WebP image.";
  if (file.size > MAX_ICON_BYTES) return "That image is over 2 MB. Use a smaller one.";
  return null;
}

/** Where a new icon for this workspace is stored. */
export function iconPathFor(orgId: string, type: string, now = Date.now()): string {
  return `${orgId.toLowerCase()}/icon-${now}.${EXT_BY_TYPE[type] ?? "png"}`;
}

/** True only for an icon path inside this workspace's own folder. */
export function isIconPathFor(orgId: string, path: string): boolean {
  const m = /^([0-9a-f-]{36})\/icon-\d{1,16}\.(png|jpg|webp)$/.exec(path);
  return !!m && m[1] === orgId.toLowerCase();
}
