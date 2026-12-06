import { SAMPLE_TARGET_STILL_URL } from './faceConstants';

/**
 * Generates an instant 10-second smooth studio motion sample video (.webm Blob URL)
 * from our photorealistic generated studio presenter still so users can try face swapping
 * immediately with zero external dependencies.
 */
export async function generateSampleStudioVideo(): Promise<{
  url: string;
  width: number;
  height: number;
  duration: number;
}> {
  const img = new Image();
  img.crossOrigin = 'anonymous';

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load sample studio presenter image'));
    img.src = SAMPLE_TARGET_STILL_URL;
  });

  const width = 1280;
  const height = 720;
  const fps = 30;
  const durationSec = 8;
  const totalFrames = fps * durationSec;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const stream = canvas.captureStream(fps);
  const mimeCandidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopPromise = new Promise<string>((resolve) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      resolve(URL.createObjectURL(blob));
    };
  });

  recorder.start(200);

  // Render smooth sinusoidal studio camera motion & gentle rotation over 8 seconds
  for (let frame = 0; frame < totalFrames; frame++) {
    const t = frame / fps;
    const progress = (t / durationSec) * Math.PI * 2;

    const zoom = 1.05 + Math.sin(progress) * 0.03;
    const panX = Math.sin(progress) * 18;
    const panY = Math.cos(progress * 2) * 6;
    const tiltRad = Math.sin(progress) * 0.022;

    ctx.save();
    ctx.fillStyle = '#0b0d11';
    ctx.fillRect(0, 0, width, height);
    ctx.translate(width / 2 + panX, height / 2 + panY);
    ctx.rotate(tiltRad);
    ctx.scale(zoom, zoom);
    ctx.drawImage(img, -width / 2, -height / 2, width, height);
    ctx.restore();

    await new Promise((r) => setTimeout(r, 1000 / fps));
  }

  recorder.stop();
  const url = await stopPromise;
  stream.getTracks().forEach((track) => track.stop());

  return {
    url,
    width,
    height,
    duration: durationSec,
  };
}
