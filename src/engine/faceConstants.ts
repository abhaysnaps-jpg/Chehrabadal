import type { FacePreset } from '../types/studio';

// Canonical MediaPipe 468 outer face oval perimeter landmarks in clockwise order
export const FACE_OVAL_INDICES: number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

// Inner mouth cavity landmarks for preserving target speaker teeth/mouth interior
export const INNER_MOUTH_INDICES: number[] = [
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415,
  308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
];

// Eye opening contour landmarks for blink/gaze adaptation
export const LEFT_EYE_INDICES: number[] = [
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
];

export const RIGHT_EYE_INDICES: number[] = [
  362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
];

// Upper & lower inner lip center indices to measure mouth openness
export const UPPER_INNER_LIP_IDX = 13;
export const LOWER_INNER_LIP_IDX = 14;
export const FOREHEAD_TOP_IDX = 10;
export const CHIN_BOTTOM_IDX = 152;

// Clean skin sampling points (cheeks, nose bridge, forehead) avoiding eyes, eyebrows, hair, and lips
export const SKIN_SAMPLE_INDICES: number[] = [
  151, 9, 8, 168, 6, 197, 195, 5, 4,
  50, 101, 118, 119, 100, 126, 209,
  280, 330, 347, 348, 329, 355, 429,
  116, 123, 147, 187, 207, 205, 36,
  345, 352, 376, 411, 427, 425, 266,
  107, 66, 105, 63, 336, 296, 334, 293,
];

export const PRESET_FACES: FacePreset[] = [
  {
    id: 'alex',
    name: 'Alex Rivera',
    role: 'Studio Portrait',
    imageUrl: '/src/assets/images/face_preset_alex_1796537525991.jpg',
  },
  {
    id: 'maya',
    name: 'Maya Chen',
    role: 'Studio Portrait',
    imageUrl: '/src/assets/images/face_preset_maya_1796537527428.jpg',
  },
  {
    id: 'marcus',
    name: 'Marcus Vance',
    role: 'Studio Portrait',
    imageUrl: '/src/assets/images/face_preset_marcus_1796537527959.jpg',
  },
  {
    id: 'elena',
    name: 'Elena Lindqvist',
    role: 'Studio Portrait',
    imageUrl: '/src/assets/images/face_preset_elena_1796537527851.jpg',
  },
];

export const SAMPLE_TARGET_STILL_URL = '/src/assets/images/sample_target_actor_1796537528658.jpg';
