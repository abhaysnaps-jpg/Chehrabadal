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

  public async ensureInitialized(useModelCache = true): Promise<void> {
    if (this.imageLandmarker && this.videoLandmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const [vision, modelBuffer] = await Promise.all([
        FilesetResolver.forVisionTasks('/mediapipe/wasm'),
        modelCache.getFaceLandmarkerModelBuffer(useModelCache),
      ]);

      const createLandmarker = async (
        runningMode: 'IMAGE' | 'VIDEO',
        numFaces: number,
        delegate: 'GPU' | 'CPU'
      ) => {
        return FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            // Pass a fresh copy of the cached model buffer so zero extra network fetches occur
            modelAssetBuffer: new Uint8Array(modelBuffer),
            delegate,
          },
          runningMode,
          numFaces,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        });
      };

      try {
        const [imgLm, vidLm] = await Promise.all([
          createLandmarker('IMAGE', 4, 'GPU'),
          createLandmarker('VIDEO', 4, 'GPU'),
        ]);
        this.imageLandmarker = imgLm;
        this.videoLandmarker = vidLm;
      } catch {
        const [imgLm, vidLm] = await Promise.all([
          createLandmarker('IMAGE', 4, 'CPU'),
          createLandmarker('VIDEO', 4, 'CPU'),
        ]);
        this.imageLandmarker = imgLm;
        this.videoLandmarker = vidLm;
      }

      if (this.imageLandmarker) {
        this.workerPool = [this.imageLandmarker];
      }
    })();

    return this.initPromise;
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
          const instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetBuffer: new Uint8Array(modelBuffer),
              delegate: 'GPU',
            },
            runningMode: 'IMAGE',
            numFaces: 4,
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
          });
          this.workerPool.push(instance);
        } catch {
          const instance = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetBuffer: new Uint8Array(modelBuffer),
              delegate: 'CPU',
            },
            runningMode: 'IMAGE',
            numFaces: 4,
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
          });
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
    await this.ensureInitialized();
    if (!this.imageLandmarker) return null;

    const result = this.imageLandmarker.detect(image);
    if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
      return null;
    }
    return result.faceLandmarks[0].map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }));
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

    try {
      let faces: NormalizedLandmark[][];
      if (preferImageMode || timestampMs <= this.lastVideoTimestampMs) {
        const result = this.imageLandmarker.detect(video);
        faces = (result.faceLandmarks || []).map((face) =>
          face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
        );
      } else {
        this.lastVideoTimestampMs = timestampMs;
        const result = this.videoLandmarker.detectForVideo(video, timestampMs);
        faces = (result.faceLandmarks || []).map((face) =>
          face.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
        );
      }

      if (videoCacheKey && faces.length > 0) {
        modelCache.setCachedFrameLandmarks(videoCacheKey, video.currentTime, faces);
      }
      return faces;
    } catch {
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
      return [];
    }
  }

  public resetVideoTimestamp(): void {
    this.lastVideoTimestampMs = -1;
  }
}

export const faceLandmarkerService = new FaceLandmarkerService();
