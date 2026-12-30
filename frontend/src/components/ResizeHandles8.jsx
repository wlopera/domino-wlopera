import React from 'react';

const DIRECCIONES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * 8 tiradores de redimensionamiento (4 bordes + 4 esquinas) para cualquier modal.
 */
const ResizeHandles8 = ({ onStartResize }) => {
  if (typeof onStartResize !== 'function') return null;

  return (
    <>
      {DIRECCIONES.map((dir) => (
        <div
          key={dir}
          className={`wm-resize-handle wm-resize-${dir}`}
          onPointerDown={(e) => onStartResize(dir, e)}
          aria-hidden="true"
          title="Arrastra para redimensionar"
        />
      ))}
    </>
  );
};

export default ResizeHandles8;
