/**
 * Files of a drag-and-drop, folders included (walked recursively through the
 * File System entries API). Falls back to the plain file list.
 */

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  file?: (resolve: (file: File) => void, reject: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (resolve: (entries: Entry[]) => void, reject: (error: unknown) => void) => void;
  };
}

/** True when a drag carries files (not text or a link). */
export function dragHasFiles(dataTransfer: DataTransfer | null | undefined): boolean {
  return Array.from(dataTransfer?.types ?? []).includes('Files');
}

async function walk(entry: Entry, out: File[]): Promise<void> {
  if (entry.isFile && entry.file) {
    out.push(await new Promise<File>((resolve, reject) => entry.file!(resolve, reject)));
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns at most ~100 entries per call: read until empty.
    for (;;) {
      const batch = await new Promise<Entry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject)
      );
      if (!batch.length) {
        return;
      }
      for (const child of batch) {
        await walk(child, out);
      }
    }
  }
}

export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  // Entries must be taken synchronously: the list is emptied after the event.
  const entries = Array.from(dataTransfer.items ?? [])
    .filter(item => item.kind === 'file')
    .map(item => (item as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null);
  const plain = Array.from(dataTransfer.files ?? []);
  if (!entries.length || entries.some(entry => !entry)) {
    return plain;
  }
  const out: File[] = [];
  for (const entry of entries) {
    await walk(entry as Entry, out);
  }
  return out;
}
