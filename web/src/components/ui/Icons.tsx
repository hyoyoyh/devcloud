import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  width: 14,
  height: 14,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'square',
  strokeLinejoin: 'miter',
};

export const IconCamera = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="1.5" y="4" width="9.5" height="8" />
    <polygon points="11,6.5 14.5,4.5 14.5,11.5 11,9.5" />
  </svg>
);

export const IconModel = (p: IconProps) => (
  <svg {...base} {...p}>
    <polygon points="8,1.5 14,5 8,8.5 2,5" />
    <polyline points="2,8.5 8,12 14,8.5" />
    <polyline points="2,11.5 8,15 14,11.5" />
  </svg>
);

export const IconFolder = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M1.5 3.5H6L7.5 5H14.5V13H1.5V3.5Z" />
  </svg>
);

export const IconUndo = (p: IconProps) => (
  <svg {...base} {...p}>
    <polyline points="5.5,3 2,6.5 5.5,10" />
    <path d="M2.5 6.5H10.5C12.5 6.5 14 8 14 10C14 12 12.5 13 10.5 13H7" />
  </svg>
);

export const IconRedo = (p: IconProps) => (
  <svg {...base} {...p}>
    <polyline points="10.5,3 14,6.5 10.5,10" />
    <path d="M13.5 6.5H5.5C3.5 6.5 2 8 2 10C2 12 3.5 13 5.5 13H9" />
  </svg>
);

export const IconHistory = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="2" y="2" width="12" height="12" />
    <polyline points="8,4.5 8,8.5 11,10" />
  </svg>
);

export const IconSave = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M2 2H11.5L14 4.5V14H2V2Z" />
    <rect x="5" y="2" width="5" height="4" />
    <rect x="4.5" y="9" width="7" height="5" />
  </svg>
);

export const IconForm = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="2" y="2" width="5" height="5" />
    <rect x="9" y="2" width="5" height="5" />
    <rect x="2" y="9" width="5" height="5" />
    <rect x="9" y="9" width="5" height="5" />
  </svg>
);

export const IconProjects = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="2" y="2" width="12" height="3.5" />
    <rect x="2" y="7" width="12" height="7" />
  </svg>
);

export const IconTextures = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="2" y="2" width="12" height="12" />
    <rect x="2" y="2" width="4" height="4" fill="currentColor" stroke="none" />
    <rect x="10" y="2" width="4" height="4" fill="currentColor" stroke="none" />
    <rect x="6" y="6" width="4" height="4" fill="currentColor" stroke="none" />
    <rect x="2" y="10" width="4" height="4" fill="currentColor" stroke="none" />
    <rect x="10" y="10" width="4" height="4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconSettings = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="5.5" y="5.5" width="5" height="5" />
    <line x1="8" y1="1.5" x2="8" y2="4" />
    <line x1="8" y1="12" x2="8" y2="14.5" />
    <line x1="1.5" y1="8" x2="4" y2="8" />
    <line x1="12" y1="8" x2="14.5" y2="8" />
    <line x1="3.5" y1="3.5" x2="5" y2="5" />
    <line x1="11" y1="11" x2="12.5" y2="12.5" />
    <line x1="12.5" y1="3.5" x2="11" y2="5" />
    <line x1="5" y1="11" x2="3.5" y2="12.5" />
  </svg>
);

export const IconDopeSheet = (p: IconProps) => (
  <svg {...base} {...p}>
    <line x1="2" y1="4" x2="14" y2="4" />
    <line x1="2" y1="8" x2="14" y2="8" />
    <line x1="2" y1="12" x2="14" y2="12" />
    <rect x="5" y="2.5" width="3" height="3" fill="currentColor" stroke="none" />
    <rect x="9.5" y="6.5" width="3" height="3" fill="currentColor" stroke="none" />
    <rect x="4" y="10.5" width="3" height="3" fill="currentColor" stroke="none" />
  </svg>
);

export const IconClips = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="1.5" y="2.5" width="7" height="4" />
    <rect x="6" y="8.5" width="8.5" height="4.5" />
  </svg>
);

export const IconGraph = (p: IconProps) => (
  <svg {...base} {...p}>
    <polyline points="2,13 5,13 10,3 14,3" />
    <rect x="4" y="12" width="2" height="2" fill="currentColor" stroke="none" />
    <rect x="9" y="2" width="2" height="2" fill="currentColor" stroke="none" />
  </svg>
);

export const IconAutoKey = (p: IconProps) => (
  <svg {...base} {...p}>
    <polygon points="8,2 14,8 8,14 2,8" />
    <rect x="6.5" y="6.5" width="3" height="3" fill="currentColor" stroke="none" />
  </svg>
);

export const IconPlay = (p: IconProps) => (
  <svg {...base} {...p}>
    <polygon points="4,2.5 13.5,8 4,13.5" fill="currentColor" />
  </svg>
);

export const IconPause = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="3.5" y="2.5" width="3" height="11" fill="currentColor" />
    <rect x="9.5" y="2.5" width="3" height="11" fill="currentColor" />
  </svg>
);

export const IconCameraControl = (p: IconProps) => (
  <svg {...base} {...p}>
    <line x1="8" y1="1.5" x2="8" y2="14.5" />
    <line x1="1.5" y1="8" x2="14.5" y2="8" />
    <rect x="5.5" y="5.5" width="5" height="5" />
  </svg>
);

export const IconCameraMode = (p: IconProps) => (
  <svg {...base} {...p}>
    <polyline points="2,6 14,6 11,3" />
    <polyline points="14,10 2,10 5,13" />
  </svg>
);

export const IconRecord = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="2" y="2" width="12" height="12" />
    <rect x="5" y="5" width="6" height="6" fill="currentColor" stroke="none" />
  </svg>
);

export const IconShader = (p: IconProps) => (
  <svg {...base} {...p}>
    <polygon points="8,1.5 14,8 8,14.5 2,8" />
    <line x1="8" y1="1.5" x2="8" y2="14.5" />
  </svg>
);

export const IconAspect = (p: IconProps) => (
  <svg {...base} {...p}>
    <rect x="1.5" y="3.5" width="13" height="9" />
    <polyline points="4,6 4,5 5,5" />
    <polyline points="12,10 12,11 11,11" />
  </svg>
);

export const IconPlus = (p: IconProps) => (
  <svg {...base} {...p}>
    <line x1="8" y1="2.5" x2="8" y2="13.5" />
    <line x1="2.5" y1="8" x2="13.5" y2="8" />
  </svg>
);

export const IconTrash = (p: IconProps) => (
  <svg {...base} {...p}>
    <line x1="2.5" y1="4" x2="13.5" y2="4" />
    <rect x="4" y="4" width="8" height="10" />
    <line x1="6" y1="2" x2="10" y2="2" />
  </svg>
);

export const IconAudio = (p: IconProps) => (
  <svg {...base} {...p}>
    <line x1="2" y1="6" x2="2" y2="10" />
    <line x1="5" y1="3" x2="5" y2="13" />
    <line x1="8" y1="5" x2="8" y2="11" />
    <line x1="11" y1="2" x2="11" y2="14" />
    <line x1="14" y1="6" x2="14" y2="10" />
  </svg>
);
