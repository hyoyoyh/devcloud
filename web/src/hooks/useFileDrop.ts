import { useCallback, useState, type DragEvent } from 'react';

/** Drag-and-drop of a single file onto an element; `dragging` is true while a file hovers over it. */
export function useFileDrop(onFile: (file: File) => void) {
  const [dragging, setDragging] = useState(false);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return {
    dragging,
    handlers: {
      onDragOver: useCallback((e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); // required to allow a drop
        e.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }, []),
      onDragLeave: useCallback((e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }, []),
      onDrop: useCallback(
        (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files[0];
          if (file) onFile(file);
        },
        [onFile],
      ),
    },
  };
}
