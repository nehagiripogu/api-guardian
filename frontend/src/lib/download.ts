/** Saves text or binary content as a file through a temporary object URL. */
export function saveFile(content: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** A string that is safe to use as part of a file name. */
export const safeFileName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_');
