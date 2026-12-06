import type {
  ExportConfig,
  ExportProgressState,
  ExtractedTargetFace,
  FaceSlotBinding,
  FaceSlotMap,
  LoadedSourceIdentity,
  NormalizedLandmark,
  SwapSettings,
} from '../types/studio';
import { SkinColorSampler, type ColorStats } from './colorMatcher';
import { faceLandmarkerService } from './faceLandmarkerService';
import { modelCache } from './modelCache';
import { MotionExpressionEngine } from './motionExpressionEngine';
import {
  smoothBatchBidirectional,
  TemporalPostProcessor,
} from './temporalPostProcessor';
import { matchFacesToExtractedSlots } from './videoFaceExtractor';
import { WebGLFaceSwapRenderer } from './webglFaceSwapRenderer';

export interface ExportJobController {
  pause: () => void;
  resume: () => void;
  stopAndSave: () => void;
  cancel: () => void;
}

function getBestMimeType(includeAudio: boolean): { mimeType: string; extension: string } {
  const candidates = includeAudio
    ? [
        { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
        { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
        { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', extension: 'mp4' },
        { mimeType: 'video/webm', extension: 'webm' },
      ]
    : [
        { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
        { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
        { mimeType: 'video/mp4', extension: 'mp4' },
        { mimeType: 'video/webm', extension: 'webm' },
      ];

  for (const item of candidates) {
    if (MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  targetRes: ExportConfig['resolution']
): { width: number; height: number } {
  const aspect = srcWidth / Math.max(1, srcHeight);
  let targetHeight = srcHeight;
  if (targetRes === '1080p') targetHeight = Math.min(srcHeight, 1080);
  else if (targetRes === '720p') targetHeight = Math.min(srcHeight, 720);

  const h = Math.max(2, Math.round(targetHeight / 2) * 2);
  const w = Math.max(2, Math.round((h * aspect) / 2) * 2);
  return { width: w, height: h };
}

async function seekVideoTo(video: HTMLVideoElement, time: number): Promise<void> {
  if (Math.abs(video.currentTime - time) < 0.001 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done, { once: true });
    video.currentTime = time;
    setTimeout(done, 450);
  });
}

async function createLoadedDecoderVideo(videoUrl: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.src = videoUrl;
  v.crossOrigin = 'anonymous';
  v.playsInline = true;
  v.muted = true;
  v.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error('Failed to load video decoder stream'));
  });
  return v;
}

interface DecodedBatchFrame {
  time: number;
  bitmap: ImageBitmap;
  faces: NormalizedLandmark[][];
  colorStats: ColorStats[];
  fromCache: boolean;
}

function buildBindingsForFaces(
  faces: NormalizedLandmark[][],
  colorStats: ColorStats[],
  extractedFaces: ExtractedTargetFace[],
  sourceRegistry: Record<string, LoadedSourceIdentity>,
  faceSlotMap: FaceSlotMap,
  fallbackSourceId: string | null
): Array<FaceSlotBinding | null> {
  const matchedSlots = matchFacesToExtractedSlots(faces, colorStats, extractedFaces);
  return faces.map((_, i) => {
    const slotIdx = matchedSlots[i] ?? i;
    const mappedId = slotIdx in faceSlotMap ? faceSlotMap[slotIdx] : fallbackSourceId;
    if (!mappedId) return null;
    const src = sourceRegistry[mappedId];
    if (!src) return null;
    return {
      sourceId: src.id,
      sourceLandmarks: src.landmarks,
      topology: src.topology,
      srcColorStats: src.colorStats,
    };
  });
}

export function startUnlimitedVideoExport(params: {
  videoUrl: string;
  sourceName: string;
  sourceWidth: number;
  sourceHeight: number;
  sourceDuration: number;
  hasAudio: boolean;
  sourceRegistry: Record<string, LoadedSourceIdentity>;
  faceSlotMap: FaceSlotMap;
  fallbackSourceId: string | null;
  extractedFaces?: ExtractedTargetFace[];
  maskCanvas?: HTMLCanvasElement;
  maskVersion?: number;
  settings: SwapSettings;
  config: ExportConfig;
  onProgress: (state: ExportProgressState) => void;
}): ExportJobController {
  const {
    videoUrl,
    sourceName,
    sourceWidth,
    sourceHeight,
    sourceDuration,
    hasAudio,
    sourceRegistry,
    faceSlotMap,
    fallbackSourceId,
    extractedFaces = [],
    maskCanvas,
    maskVersion = 1,
    settings,
    config,
    onProgress,
  } = params;

  const startTime = config.useTrimRange ? Math.max(0, config.inTime) : 0;
  const endTime = config.useTrimRange
    ? Math.min(sourceDuration, Math.max(startTime + 0.1, config.outTime))
    : sourceDuration;

  const { width, height } = computeTargetDimensions(sourceWidth, sourceHeight, config.resolution);
  const useAudio = config.speedMode === 'audio-synced' && config.includeAudio && hasAudio;
  const { mimeType, extension } = getBestMimeType(useAudio);

  let paused = false;
  let stoppedEarly = false;
  let cancelled = false;
  let recorder: MediaRecorder | null = null;
  let exportVideo: HTMLVideoElement | null = null;
  let parallelDecoders: HTMLVideoElement[] = [];
  let audioCtx: AudioContext | null = null;
  let renderer: WebGLFaceSwapRenderer | null = null;
  let stream: MediaStream | null = null;

  const baseName = sourceName.replace(/\.[^/.]+$/, '') || 'kinoswap_render';
  const downloadFilename = `${baseName}_swapped.${extension}`;

  const emitProgress = (partial: Partial<ExportProgressState>) => {
    onProgress({
      status: 'rendering',
      currentTime: startTime,
      startTime,
      endTime,
      framesRendered: 0,
      estimatedFps: config.fps,
      elapsedSeconds: 0,
      etaSeconds: null,
      downloadUrl: null,
      downloadFilename: null,
      mimeType,
      errorMessage: null,
      ...partial,
    });
  };

  (async () => {
    try {
      const { architecture, postProcess } = settings;
      const workerCount =
        config.speedMode === 'frame-accurate'
          ? Math.max(1, Math.min(4, architecture.parallelWorkers))
          : 1;

      await faceLandmarkerService.ensureInitialized(architecture.enableModelCache);
      const landmarkerPool =
        workerCount > 1
          ? await faceLandmarkerService.ensureParallelPool(
              workerCount,
              architecture.enableModelCache
            )
          : [];

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      renderer = new WebGLFaceSwapRenderer(canvas);
      renderer.resize(width, height);

      // Register all source face textures used across multi-face slots
      for (const src of Object.values(sourceRegistry)) {
        renderer.registerSourceImage(src.id, src.image);
      }
      if (maskCanvas) {
        renderer.syncMaskCanvas(maskCanvas, maskVersion);
      }

      const postProcessor = new TemporalPostProcessor();
      const motionEngine = new MotionExpressionEngine();
      const isManualFrameStep = config.speedMode === 'frame-accurate';
      const canvasStream = canvas.captureStream(isManualFrameStep ? 0 : config.fps);
      const videoTrack = canvasStream.getVideoTracks()[0] as MediaStreamTrack & {
        requestFrame?: () => void;
      };

      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

      if (!isManualFrameStep) {
        exportVideo = document.createElement('video');
        exportVideo.src = videoUrl;
        exportVideo.crossOrigin = 'anonymous';
        exportVideo.playsInline = true;
        exportVideo.preload = 'auto';

        await new Promise<void>((resolve, reject) => {
          if (!exportVideo) return reject(new Error('Video element released'));
          exportVideo.onloadeddata = () => resolve();
          exportVideo.onerror = () => reject(new Error('Failed to load video for export'));
        });

        if (useAudio) {
          audioCtx = new AudioContext();
          const mediaSource = audioCtx.createMediaElementSource(exportVideo);
          const audioDest = audioCtx.createMediaStreamDestination();
          mediaSource.connect(audioDest);
          tracks.push(...audioDest.stream.getAudioTracks());
        } else {
          exportVideo.muted = true;
        }
      }

      stream = new MediaStream(tracks);
      const chunks: BlobPart[] = [];
      const bitrate = Math.min(18_000_000, Math.max(3_500_000, width * height * 4));
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: bitrate,
      });

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      const stopPromise = new Promise<void>((resolve) => {
        if (!recorder) return resolve();
        recorder.onstop = () => resolve();
      });

      const wallStart = performance.now();
      let framesRendered = 0;
      let cacheHits = 0;
      let lastRenderedTime = startTime;

      recorder.start(1000);

      if (isManualFrameStep) {
        parallelDecoders = await Promise.all(
          Array.from({ length: workerCount }, () => createLoadedDecoderVideo(videoUrl))
        );
        const workerColorSamplers = Array.from(
          { length: workerCount },
          () => new SkinColorSampler()
        );

        const step = 1 / config.fps;
        const batchSize = Math.max(workerCount, architecture.batchSize);
        let cursorTime = startTime;

        while (cursorTime <= endTime && !stoppedEarly && !cancelled) {
          if (paused) {
            emitProgress({
              status: 'paused',
              currentTime: lastRenderedTime,
              framesRendered,
              activeWorkers: workerCount,
              cacheHits,
              elapsedSeconds: (performance.now() - wallStart) / 1000,
            });
            await new Promise((r) => setTimeout(r, 120));
            continue;
          }

          const batchTimestamps: number[] = [];
          for (let b = 0; b < batchSize && cursorTime <= endTime; b++) {
            batchTimestamps.push(cursorTime);
            cursorTime += step;
          }

          if (batchTimestamps.length === 0) break;

          const results: Array<DecodedBatchFrame | null> = new Array(batchTimestamps.length).fill(null);

          await Promise.all(
            parallelDecoders.map(async (workerVideo, workerIdx) => {
              const landmarker = landmarkerPool[workerIdx];
              const sampler = workerColorSamplers[workerIdx];

              for (let idx = workerIdx; idx < batchTimestamps.length; idx += workerCount) {
                if (cancelled || stoppedEarly) break;
                const t = batchTimestamps[idx];

                await seekVideoTo(workerVideo, t);

                let faces: NormalizedLandmark[][] | null = null;
                let fromCache = false;

                if (architecture.enableFrameCache) {
                  faces = modelCache.getCachedFrameLandmarks(videoUrl, t);
                  if (faces) fromCache = true;
                }

                if (!faces) {
                  faces = landmarker
                    ? faceLandmarkerService.detectWithInstance(landmarker, workerVideo)
                    : faceLandmarkerService.detectTargetFaces(workerVideo, t * 1000, true);

                  if (architecture.enableFrameCache && faces.length > 0) {
                    modelCache.setCachedFrameLandmarks(videoUrl, t, faces);
                  }
                }

                const colorStats = faces.map((face) => sampler.sampleSkinStats(workerVideo, face));
                const bitmap = await createImageBitmap(workerVideo);

                results[idx] = {
                  time: t,
                  bitmap,
                  faces,
                  colorStats,
                  fromCache,
                };
              }
            })
          );

          const orderedFrames = results.filter((r): r is DecodedBatchFrame => r !== null);
          if (orderedFrames.length === 0) continue;

          let batchFaces = orderedFrames.map((f) => f.faces);
          let batchColors = orderedFrames.map((f) => f.colorStats);

          if (postProcess.enabled && postProcess.filterMode === 'bidirectional') {
            const smoothed = smoothBatchBidirectional(batchFaces, batchColors, postProcess);
            batchFaces = smoothed.smoothedBatchFaces;
            batchColors = smoothed.smoothedBatchColors;
          }

          for (let i = 0; i < orderedFrames.length; i++) {
            const frame = orderedFrames[i];
            if (frame.fromCache) cacheHits++;

            if (cancelled || stoppedEarly) {
              frame.bitmap.close();
              continue;
            }

            const stabilized = postProcessor.processFrame({
              detectedFaces: batchFaces[i],
              rawColorStats: batchColors[i],
              timestampSec: frame.time,
              settings:
                postProcess.filterMode === 'bidirectional'
                  ? {
                      ...postProcess,
                      filterMode: 'one-euro',
                      jitterSuppression: Math.min(45, postProcess.jitterSuppression),
                    }
                  : postProcess,
            });

            const bindings = buildBindingsForFaces(
              stabilized.faces,
              stabilized.colorStats,
              extractedFaces,
              sourceRegistry,
              faceSlotMap,
              fallbackSourceId
            );

            const primaryBinding = bindings.find((b): b is FaceSlotBinding => b !== null) ?? null;
            const motionEval = motionEngine.evaluateFrame({
              faces: stabilized.faces,
              srcColorStats: primaryBinding?.srcColorStats ?? null,
              dstColorStats: stabilized.colorStats[0] ?? null,
              baseSettings: settings,
              timestampSec: frame.time,
              isCoasting: stabilized.isCoasting,
              autoCaptureActive: false,
              isPlaybackRunning: true,
            });

            renderer.renderFrame({
              video: frame.bitmap,
              targetFaces: stabilized.faces,
              faceBindings: bindings,
              settings: motionEval.adaptedSettings,
              dstColorStatsList: stabilized.colorStats,
              viewMode: 'swapped',
              splitRatio: -1,
            });

            frame.bitmap.close();

            if (typeof videoTrack.requestFrame === 'function') {
              videoTrack.requestFrame();
              await new Promise((r) => setTimeout(r, Math.max(12, Math.round(1000 / config.fps))));
            }

            framesRendered++;
            lastRenderedTime = frame.time;
          }

          const elapsedSec = (performance.now() - wallStart) / 1000;
          const doneSpan = Math.max(0.001, lastRenderedTime - startTime);
          const rate = doneSpan / Math.max(0.05, elapsedSec);
          const remainingVideo = Math.max(0, endTime - lastRenderedTime);
          const eta = rate > 0 ? remainingVideo / rate : null;

          emitProgress({
            status: 'rendering',
            currentTime: Math.min(endTime, lastRenderedTime),
            framesRendered,
            estimatedFps: framesRendered / Math.max(0.1, elapsedSec),
            elapsedSeconds: elapsedSec,
            etaSeconds: eta,
            activeWorkers: workerCount,
            cacheHits,
          });

          await new Promise((r) => setTimeout(r, 4));
        }
      } else if (exportVideo) {
        const colorSampler = new SkinColorSampler();
        await seekVideoTo(exportVideo, startTime);

        if (audioCtx && audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        await exportVideo.play();

        await new Promise<void>((resolve) => {
          const tick = () => {
            if (!exportVideo || !renderer || cancelled || stoppedEarly) {
              resolve();
              return;
            }

            if (paused) {
              if (!exportVideo.paused) exportVideo.pause();
              emitProgress({
                status: 'paused',
                currentTime: exportVideo.currentTime,
                framesRendered,
                activeWorkers: 1,
                cacheHits,
                elapsedSeconds: (performance.now() - wallStart) / 1000,
              });
              setTimeout(tick, 120);
              return;
            }

            if (exportVideo.paused && !exportVideo.ended) {
              exportVideo.play().catch(() => {});
            }

            const currTime = exportVideo.currentTime;
            if (currTime >= endTime || exportVideo.ended) {
              resolve();
              return;
            }

            const cacheKey = architecture.enableFrameCache ? videoUrl : undefined;
            const cachedHit = cacheKey
              ? modelCache.getCachedFrameLandmarks(cacheKey, currTime)
              : null;
            if (cachedHit) cacheHits++;

            const detected =
              cachedHit ||
              faceLandmarkerService.detectTargetFaces(
                exportVideo,
                currTime * 1000,
                true,
                cacheKey
              );

            const rawColors = detected.map((face) =>
              colorSampler.sampleSkinStats(exportVideo!, face)
            );

            const stabilized = postProcessor.processFrame({
              detectedFaces: detected,
              rawColorStats: rawColors,
              timestampSec: currTime,
              settings: postProcess,
            });

            const bindings = buildBindingsForFaces(
              stabilized.faces,
              stabilized.colorStats,
              extractedFaces,
              sourceRegistry,
              faceSlotMap,
              fallbackSourceId
            );

            const primaryBinding = bindings.find((b): b is FaceSlotBinding => b !== null) ?? null;
            const motionEval = motionEngine.evaluateFrame({
              faces: stabilized.faces,
              srcColorStats: primaryBinding?.srcColorStats ?? null,
              dstColorStats: stabilized.colorStats[0] ?? null,
              baseSettings: settings,
              timestampSec: currTime,
              isCoasting: stabilized.isCoasting,
              autoCaptureActive: false,
              isPlaybackRunning: true,
            });

            renderer.renderFrame({
              video: exportVideo,
              targetFaces: stabilized.faces,
              faceBindings: bindings,
              settings: motionEval.adaptedSettings,
              dstColorStatsList: stabilized.colorStats,
              viewMode: 'swapped',
              splitRatio: -1,
            });

            framesRendered++;
            lastRenderedTime = currTime;

            const elapsedSec = (performance.now() - wallStart) / 1000;
            const remaining = Math.max(0, endTime - currTime);

            if (framesRendered % 6 === 0) {
              emitProgress({
                status: 'rendering',
                currentTime: currTime,
                framesRendered,
                estimatedFps: framesRendered / Math.max(0.1, elapsedSec),
                elapsedSeconds: elapsedSec,
                etaSeconds: remaining,
                activeWorkers: 1,
                cacheHits,
              });
            }

            const rvfc = (
              exportVideo as HTMLVideoElement & {
                requestVideoFrameCallback?: (cb: () => void) => number;
              }
            ).requestVideoFrameCallback;

            if (typeof rvfc === 'function') {
              rvfc.call(exportVideo, tick);
            } else {
              requestAnimationFrame(tick);
            }
          };

          tick();
        });
      }

      if (exportVideo && !exportVideo.paused) {
        exportVideo.pause();
      }

      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
        await stopPromise;
      }

      if (cancelled) {
        emitProgress({ status: 'idle' });
        return;
      }

      const finalBlob = new Blob(chunks, { type: mimeType });
      const downloadUrl = URL.createObjectURL(finalBlob);
      const totalElapsed = (performance.now() - wallStart) / 1000;

      emitProgress({
        status: 'completed',
        currentTime: stoppedEarly ? lastRenderedTime : endTime,
        framesRendered,
        estimatedFps: framesRendered / Math.max(0.1, totalElapsed),
        elapsedSeconds: totalElapsed,
        etaSeconds: 0,
        downloadUrl,
        downloadFilename,
        activeWorkers: workerCount,
        cacheHits,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed unexpectedly';
      emitProgress({
        status: 'error',
        errorMessage: msg,
      });
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      renderer?.dispose();
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
      if (exportVideo) {
        exportVideo.pause();
        exportVideo.removeAttribute('src');
        exportVideo.load();
      }
      for (const dv of parallelDecoders) {
        dv.pause();
        dv.removeAttribute('src');
        dv.load();
      }
    }
  })();

  return {
    pause: () => {
      paused = true;
      if (recorder && recorder.state === 'recording') {
        recorder.pause();
      }
    },
    resume: () => {
      paused = false;
      if (recorder && recorder.state === 'paused') {
        recorder.resume();
      }
    },
    stopAndSave: () => {
      stoppedEarly = true;
      paused = false;
    },
    cancel: () => {
      cancelled = true;
      paused = false;
      try {
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
    },
  };
}
