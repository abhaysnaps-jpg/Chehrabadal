import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from '../types/studio';
import { modelCache } from './modelCache';

class FaceLandmarkerService {
  private imageLandmarker: FaceLandmarker | null = null;
  private videoLandmarker: FaceLandmarker | null = null;
  private workerPool: FaceLandmarker[] = [];
  private initPromise: Promise<void> | null = null;
  private poolInitPromise: Promise<void> | null = null;
  private lastVideoTimestampMs = -1;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private fallbackInProgress: Promise<void> | null = null;

  // Scratch canvas fallback for devices where direct HTMLVideoElement GPU upload fails
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;

  private async buildLandmarker(
    vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    modelBuffer: Uint8Array,
    runningMode: 'IMAGE' | 'VIDEO',
    delegate: 'GPU' | 'CPU'
  ): Promise<FaceLandmarker> {
    return FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetBuffer: new Uint8Array(modelBuffer).slice(),
        delegate,
      },
      runningMode,
      numFaces: 4,
      minFaceDetectionConfidence: 0.28,
      minFacePresenceConfidence: 0.26,
      minTrackingConfidence: 0.24,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    });
  }

  public async ensureInitialized(useModelCache = true): Promise<void> {
    if (this.imageLandmarker && this.videoLandmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const [vision, modelBuffer] = await Promise.all([
        FilesetResolver.forVisionTasks('/mediapipe/wasm'),
        modelCache.getFaceLandmarkerModelBuffer(useModelCache),
      ]);

      try {
        const [imgLm, vidLm] = await Promise.all([
          this.buildLandmarker(vision, modelBuffer, 'IMAGE', 'GPU'),
          this.buildLandmarker(vision, modelBuffer, 'VIDEO', 'GPU'),
        ]);
        this.imageLandmarker = imgLm;
        this.videoLandmarker = vidLm;
        this.activeDelegate = 'GPU';
      } catch {
        const [imgLm, vidLm] = await Promise.all([
          this.buildLandmarker(vision, modelBuffer, 'IMAGE', 'CPU'),
          this.buildLandmarker(vision, modelBuffer, 'VIDEO', 'CPU'),
        ]);
        this.imageLandmarker = imgLm;
        this.videoLandmarker = vidLm;
        this.activeDelegate = 'CPU';
      }

      if (this.imageLandmarker) {
        this.workerPool = [this.imageLandmarker];
      }
    })();

    return this.initPromise;
  }

  private async switchToCpuFallback(): Promise<void> {
    if (this.activeDelegate === 'CPU') return;
    if (this.fallbackInProgress) return this.fallbackInProgress;

    this.fallbackInProgress = (async () => {
      try {
        const [vision, modelBuffer] = await Promise.all([
          FilesetResolver.forVisionTasks('/mediapipe/wasm'),
          modelCache.getFaceLandmarkerModelBuffer(true),
        ]);
        const [imgLm, vidLm] = await Promise.all([
          this.buildLandmarker(vision, modelBuffer, 'IMAGE', 'CPU'),
          this.buildLandmarker(vision, modelBuffer, 'VIDEO', 'CPU'),
        ]);
        this.imageLandmarker?.close();
        this.videoLandmarker?.close();
        this.imageLandmarker = imgLm;
        this.videoLandmarker = vidLm;
        this.activeDelegate = 'CPU';
        this.lastVideoTimestampMs = -1;
        this.workerPool = [imgLm];
      } finally {
        this.fallbackInProgress = null;
      }
    })();

    return this.fallbackInProgress;
  }

  private lastMediaTimeSec = -1;

  private drawVideoToScratch(video: HTMLVideoElement, enhanceContrast = false): HTMLCanvasElement | null {
    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
      this.scratchCtx = this.scratchCanvas.getContext('2d');
    }
    if (!this.scratchCanvas || !this.scratchCtx) return null;

    // Cap detection scratch resolution at 640px wide for fast, reliable inference
    const scale = Math.min(1, 640 / Math.max(1, video.videoWidth));
    const w = Math.max(2, Math.round(video.videoWidth * scale));
    const h = Math.max(2, Math.round(video.videoHeight * scale));
    if (this.scratchCanvas.width !== w || this.scratchCanvas.height !== h) {
      this.scratchCanvas.width = w;
      this.scratchCanvas.height = h;
    }
    this.scratchCtx.save();
    this.scratchCtx.filter = enhanceContrast ? 'contrast(1.16) brightness(1.04)' : 'none';
    this.scratchCtx.drawImage(video, 0, 0, w, h);
    this.scratchCtx.restore();
    return this.scratchCanvas;
  }

  /**
   * Ensures `poolSize` cached FaceLandmarker instances are ready for parallel frame batch processing.
   */
  public async ensureParallelPool(poolSize: number, useModelCache = true): Promise<FaceLandmarker[]> {
    await this.ensureInitialized(useModelCache);
    const desired = Math.max(1, Math.min(4, poolSize));

    if (this.workerPool.length >= desired) {
      return this.workerPool.slice(0, desired);
    }

    if (this.poolInitPromise) {
      await this.poolInitPromise;
      if (this.workerPool.length >= desired) {
        return this.workerPool.slice(0, desired);
      }
    }

    this.poolInitPromise = (async () => {
      const [vision, modelBuffer] = await Promise.all([
        FilesetResolver.forVisionTasks('/mediapipe/wasm'),
        modelCache.getFaceLandmarkerModelBuffer(useModelCache),
      ]);

      while (this.workerPool.length < desired) {
        try {
          const instance = await this.buildLandmarker(
            vision,
            modelBuffer,
            'IMAGE',
            this.activeDelegate
          );
          this.workerPool.push(instance);
        } catch {
          const instance = await this.buildLandmarker(vision, modelBuffer, 'IMAGE', 'CPU');
          this.workerPool.push(instance);
        }
      }
    })();

    await this.poolInitPromise;
    return this.workerPool.slice(0, desired);
  }

  public async detectSourceFace(
    image: HTMLImageElement | HTMLCanvasElement
  ): Promise<NormalizedLandmark[] | null> {
    const faces = await this.detectAllFacesInImage(image);
    return faces.length > 0 ? faces[0] : null;
  }

  public async detectAllFacesInImage(
    image: HTMLImageElement | HTMLCanvasElement
  ): Promise<NormalizedLandmark[][]> {
    await this.ensureInitialized();
    if (!this.imageLandmarker) return [];

    try {
      const result = this.imageLandmarker.detect(image);
      return (result.faceLandmarks || []).map((face) =>
        face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
      );
    } catch {
      await this.switchToCpuFallback();
      if (!this.imageLandmarker) return [];
      const result = this.imageLandmarker.detect(image);
      return (result.faceLandmarks || []).map((face) =>
        face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
      );
    }
  }

  public detectTargetFaces(
    video: HTMLVideoElement,
    timestampMs: number,
    preferImageMode = false,
    videoCacheKey?: string
  ): NormalizedLandmark[][] {
    if (!this.imageLandmarker || !this.videoLandmarker) return [];
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return [];
    }

    if (videoCacheKey) {
      const cached = modelCache.getCachedFrameLandmarks(videoCacheKey, video.currentTime);
      if (cached) return cached;
    }

    const intTs = Math.floor(timestampMs);
    const currMediaSec = video.currentTime;
    const isMediaJump =
      this.lastMediaTimeSec >= 0 &&
      (currMediaSec < this.lastMediaTimeSec - 0.05 ||
        currMediaSec - this.lastMediaTimeSec > 0.35);
    this.lastMediaTimeSec = currMediaSec;

    try {
      let faces: NormalizedLandmark[][];
      if (preferImageMode || isMediaJump || intTs <= this.lastVideoTimestampMs) {
        const result = this.imageLandmarker.detect(video);
        faces = (result.faceLandmarks || []).map((face) =>
          face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
        );
        if (faces.length === 0) {
          const scratch = this.drawVideoToScratch(video, true);
          if (scratch) {
            const recovered = this.imageLandmarker.detect(scratch);
            faces = (recovered.faceLandmarks || []).map((face) =>
              face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
            );
          }
        }
      } else {
        this.lastVideoTimestampMs = intTs;
        const result = this.videoLandmarker.detectForVideo(video, intTs);
        faces = (result.faceLandmarks || []).map((face) =>
          face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
        );

        // Motion-blur / extreme expression recovery: immediately re-acquire via contrast-assisted image mode
        if (faces.length === 0) {
          const scratch = this.drawVideoToScratch(video, true);
          if (scratch) {
            const recovered = this.imageLandmarker.detect(scratch);
            faces = (recovered.faceLandmarks || []).map((face) =>
              face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
            );
          }
        }
      }

      if (videoCacheKey && faces.length > 0) {
        modelCache.setCachedFrameLandmarks(videoCacheKey, video.currentTime, faces);
      }
      return faces;
    } catch {
      // Fallback via 2D scratch canvas and switch to CPU delegate if GPU video import fails
      try {
        const scratch = this.drawVideoToScratch(video);
        if (scratch && this.imageLandmarker) {
          const result = this.imageLandmarker.detect(scratch);
          const faces = (result.faceLandmarks || []).map((face) =>
            face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
          );
          if (videoCacheKey && faces.length > 0) {
            modelCache.setCachedFrameLandmarks(videoCacheKey, video.currentTime, faces);
          }
          return faces;
        }
      } catch {
        void this.switchToCpuFallback();
      }
      return [];
    }
  }

  public detectWithInstance(
    instance: FaceLandmarker,
    source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap
  ): NormalizedLandmark[][] {
    try {
      const result = instance.detect(source);
      return (result.faceLandmarks || []).map((face) =>
        face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
      );
    } catch {
      if (source instanceof HTMLVideoElement) {
        const scratch = this.drawVideoToScratch(source);
        if (scratch) {
          try {
            const result = instance.detect(scratch);
            return (result.faceLandmarks || []).map((face) =>
              face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
            );
          } catch {
            return [];
          }
        }
      }
      return [];
    }
  }

  public resetVideoTimestamp(): void {
    this.lastVideoTimestampMs = -1;
    this.lastMediaTimeSec = -1;
  }
}

export const faceLandmarkerService = new FaceLandmarkerService();
