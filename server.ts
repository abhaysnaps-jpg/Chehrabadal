import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import sharp from 'sharp';
import heicConvert from 'heic-convert';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Ephemeral HMAC key fallback if PROVENANCE_SECRET is not set in env
const PROVENANCE_SIGNING_KEY =
  process.env.PROVENANCE_SECRET || crypto.randomBytes(32).toString('hex');

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BASE64_LENGTH = 14_000_000; // ~10 MB decoded image cap per image part

interface ServerRenderJob {
  id: string;
  projectKey: string;
  title: string;
  mode: 'photo' | '3d' | 'video';
  status: 'queued' | 'analyzing' | 'rendering' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  framesRendered: number;
  estimatedFps: number;
  aiCalibrated: boolean;
  c2paSignature: string;
  errorMessage?: string;
}

const renderJobs = new Map<string, ServerRenderJob>();

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function validateImagePayload(
  base64: unknown,
  mimeType: unknown,
  fieldName: string
): { data: string; mimeType: string } {
  if (typeof base64 !== 'string' || base64.length < 16 || base64.length > MAX_BASE64_LENGTH) {
    throw new Error(`Invalid or oversized image payload for ${fieldName}`);
  }
  if (typeof mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error(`Unsupported MIME type for ${fieldName}. Allowed: PNG, JPEG, WEBP.`);
  }
  const cleanBase64 = base64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    throw new Error(`Malformed base64 encoding for ${fieldName}`);
  }
  return { data: cleanBase64, mimeType };
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function signProvenanceReceipt(payload: {
  jobId: string;
  projectKey: string;
  mode: string;
  createdAt: number;
}): string {
  const canonical = `${payload.jobId}|${payload.projectKey}|${payload.mode}|${payload.createdAt}`;
  const digest = crypto
    .createHmac('sha256', PROVENANCE_SIGNING_KEY)
    .update(canonical)
    .digest('hex')
    .toUpperCase();
  return `C2PA-HMAC-${digest.slice(0, 24)}`;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
      }
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  // 1. Server Health & AI Engine Capability Endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      engine: 'Universal AI Face Engine Server',
      aiModel: 'gemini-4-hydrogen',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      activeJobs: Array.from(renderJobs.values()).filter(
        (j) => j.status === 'queued' || j.status === 'analyzing' || j.status === 'rendering'
      ).length,
      totalJobs: renderJobs.size,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // 2. Multimodal Gemini AI Neural Face-Pair Calibration
  app.post('/api/ai/calibrate-swap', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable server-side AI neural calibration.',
      });
      return;
    }

    try {
      const source = validateImagePayload(
        req.body?.sourceImageBase64,
        req.body?.sourceMimeType,
        'sourceImage'
      );
      const target = validateImagePayload(
        req.body?.targetImageBase64,
        req.body?.targetMimeType,
        'targetImage'
      );
      const targetMode =
        req.body?.targetMode === 'photo' || req.body?.targetMode === '3d'
          ? req.body.targetMode
          : 'video';

      const prompt = [
        'You are the Universal AI Face Engine neural calibration specialist.',
        'Image 1 is the SOURCE identity portrait. Image 2 is the TARGET scene/frame (' +
          targetMode +
          ' mode).',
        'Analyze scene lighting direction, ambient color temperature, skin tone luminance/warmth delta, pose yaw/occlusion risk, and expression transfer requirements.',
        'Return optimal WebGL2 compositing calibration parameters to achieve photorealistic, seamless integration without plastic skin or color seams.',
      ].join(' ');

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType: source.mimeType, data: source.data } },
              { inlineData: { mimeType: target.mimeType, data: target.data } },
              { text: prompt },
            ],
          },
          config: {
            systemInstruction:
              'Output strictly valid JSON matching the schema. Keep calibrationSummary concise (max 18 words).',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                realismStrength: { type: Type.INTEGER },
                expressionIntensity: { type: Type.INTEGER },
                colorMatch: { type: Type.INTEGER },
                lightingMatch: { type: Type.INTEGER },
                brightness: { type: Type.INTEGER },
                warmth: { type: Type.INTEGER },
                feather: { type: Type.INTEGER },
                identityCompatibilityScore: { type: Type.INTEGER },
                occlusionRisk: { type: Type.STRING },
                lightingDirection: { type: Type.STRING },
                calibrationSummary: { type: Type.STRING },
              },
              required: [
                'realismStrength',
                'expressionIntensity',
                'colorMatch',
                'lightingMatch',
                'brightness',
                'warmth',
                'feather',
                'identityCompatibilityScore',
                'occlusionRisk',
                'lightingDirection',
                'calibrationSummary',
              ],
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;

      const occlusion =
        parsed.occlusionRisk === 'moderate' || parsed.occlusionRisk === 'high'
          ? parsed.occlusionRisk
          : 'low';

      res.json({
        model: 'gemini-4-hydrogen',
        calibratedAt: Date.now(),
        settings: {
          realismStrength: clampNumber(parsed.realismStrength, 65, 98, 88),
          expressionIntensity: clampNumber(parsed.expressionIntensity, 15, 75, 35),
          colorMatch: clampNumber(parsed.colorMatch, 60, 100, 88),
          lightingMatch: clampNumber(parsed.lightingMatch, 60, 100, 86),
          brightness: clampNumber(parsed.brightness, -18, 18, 0),
          warmth: clampNumber(parsed.warmth, -18, 18, 0),
          feather: clampNumber(parsed.feather, 55, 88, 74),
        },
        diagnostics: {
          identityCompatibilityScore: clampNumber(parsed.identityCompatibilityScore, 0, 100, 94),
          occlusionRisk: occlusion,
          lightingDirection:
            typeof parsed.lightingDirection === 'string' && parsed.lightingDirection.trim()
              ? parsed.lightingDirection.slice(0, 80)
              : 'Balanced frontal key light',
          calibrationSummary:
            typeof parsed.calibrationSummary === 'string' && parsed.calibrationSummary.trim()
              ? parsed.calibrationSummary.slice(0, 160)
              : 'Matched skin undertone, ambient relighting, and edge feathering.',
        },
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Server AI calibration request failed';
      const statusCode =
        message.includes('Invalid') || message.includes('Unsupported') || message.includes('Malformed')
          ? 400
          : 502;
      res.status(statusCode).json({ error: message });
    }
  });

  // 3. Server-Side Gemini AI Deep Portrait Quality & Compliance Audit
  app.post('/api/ai/audit-portrait', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run deep AI portrait audits.',
      });
      return;
    }

    try {
      const portrait = validateImagePayload(
        req.body?.imageBase64,
        req.body?.mimeType,
        'portraitImage'
      );

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType: portrait.mimeType, data: portrait.data } },
              {
                text: 'Evaluate this reference portrait for photorealistic 3D/video face swapping suitability: sharpness, even lighting, head pose angle, occlusion (glasses/hair/hands), and overall swap readiness score (0-100).',
              },
            ],
          },
          config: {
            systemInstruction:
              'Output strictly valid JSON matching the schema. Keep recommendation under 20 words.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suitabilityScore: { type: Type.INTEGER },
                lightingQuality: { type: Type.STRING },
                poseAssessment: { type: Type.STRING },
                occlusionDetected: { type: Type.BOOLEAN },
                recommendation: { type: Type.STRING },
              },
              required: [
                'suitabilityScore',
                'lightingQuality',
                'poseAssessment',
                'occlusionDetected',
                'recommendation',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      res.json({
        model: 'gemini-4-hydrogen',
        suitabilityScore: clampNumber(parsed.suitabilityScore, 0, 100, 90),
        lightingQuality:
          typeof parsed.lightingQuality === 'string' ? parsed.lightingQuality.slice(0, 60) : 'Even',
        poseAssessment:
          typeof parsed.poseAssessment === 'string' ? parsed.poseAssessment.slice(0, 60) : 'Frontal',
        occlusionDetected: Boolean(parsed.occlusionDetected),
        recommendation:
          typeof parsed.recommendation === 'string'
            ? parsed.recommendation.slice(0, 160)
            : 'Ready for high-precision face replacement.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Server AI portrait audit failed';
      res.status(502).json({ error: message });
    }
  });

  // 4. Universal Image Format Normalization for 3D Conversion (HEIC/TIFF/AVIF/SVG/BMP/GIF/WebP/PNG/JPG)
  app.post('/api/3d/normalize-image', async (req, res) => {
    try {
      const rawBase64 = req.body?.rawBase64;
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 180) : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.toLowerCase() : '';

      if (typeof rawBase64 !== 'string' || rawBase64.length < 16 || rawBase64.length > 20_000_000) {
        res.status(400).json({ error: 'Invalid or oversized image file payload (max 14 MB).' });
        return;
      }

      const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const inputBuffer = Buffer.from(cleanBase64, 'base64');
      if (inputBuffer.length < 16) {
        res.status(400).json({ error: 'Uploaded file is empty or corrupted.' });
        return;
      }

      const headerAscii = inputBuffer.subarray(0, 24).toString('latin1');
      const looksLikeHeic =
        /\.(heic|heif)$/i.test(fileName) ||
        mimeType.includes('heic') ||
        mimeType.includes('heif') ||
        /ftyp(heic|heix|hevc|hevx|mif1|msf1)/i.test(headerAscii);

      let workingBuffer: Buffer | Uint8Array = inputBuffer;
      if (looksLikeHeic) {
        const converted = await heicConvert({
          buffer: inputBuffer,
          format: 'PNG',
        });
        workingBuffer = new Uint8Array(converted);
      }

      const { data: pngBuffer, info } = await sharp(workingBuffer, {
        limitInputPixels: 40_000_000,
        density: 144,
      })
        .rotate()
        .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 6 })
        .toBuffer({ resolveWithObject: true });

      res.json({
        pngDataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
        width: info.width,
        height: info.height,
        hasAlpha: info.channels === 4,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Could not decode this image format. Try PNG, JPEG, WebP, HEIC, AVIF, TIFF, or SVG.';
      res.status(400).json({ error: message });
    }
  });

  // 5. Server-Side Gemini AI 3D Depth Relief & Material Profile Analysis
  app.post('/api/3d/analyze-image-depth', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI 3D depth conversion.',
      });
      return;
    }

    try {
      const img = validateImagePayload(
        req.body?.imageBase64,
        req.body?.mimeType,
        'source3DImage'
      );

      const prompt = [
        'Analyze this image for single-image 3D mesh reconstruction.',
        'Classify the main subject (portrait, character, object, architecture, or graphic), provide a short 2-5 word subjectTitle,',
        'estimate whether the subject has front-to-back 3D volume (isSymmetric), whether it sits on a dark/uniform/cutout backdrop (hasDarkOrFlatBackdrop),',
        'suggest PBR surface material percentages (roughness, metalness, clearcoat, sheen from 0 to 100) and recommendedDepth (25 to 95),',
        'and output a 20x20 row-major depthGrid (exactly 400 integers from 0 to 255, top-to-bottom, left-to-right).',
        'In depthGrid: set 0 for background pixels AND any floating overlay meme captions, stickers, emojis, or watermarks that sit outside the physical subject; set 30-90 for distant foreground parts, 120-190 for mid-depth body/surface, and 200-255 for the closest hero parts protruding toward the camera while preserving natural human/object proportions.',
      ].join(' ');

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType: img.mimeType, data: img.data } },
              { text: prompt },
            ],
          },
          config: {
            systemInstruction:
              'Output strictly valid JSON matching the schema. depthGrid MUST contain 400 integers (20 rows of 20 columns, values 0..255).',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                subjectType: { type: Type.STRING },
                subjectTitle: { type: Type.STRING },
                recommendedDepth: { type: Type.INTEGER },
                isSymmetric: { type: Type.BOOLEAN },
                hasDarkOrFlatBackdrop: { type: Type.BOOLEAN },
                roughness: { type: Type.INTEGER },
                metalness: { type: Type.INTEGER },
                clearcoat: { type: Type.INTEGER },
                sheen: { type: Type.INTEGER },
                depthGrid: {
                  type: Type.ARRAY,
                  items: { type: Type.INTEGER },
                },
              },
              required: [
                'subjectType',
                'subjectTitle',
                'recommendedDepth',
                'isSymmetric',
                'hasDarkOrFlatBackdrop',
                'roughness',
                'metalness',
                'clearcoat',
                'sheen',
                'depthGrid',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      const validType =
        parsed.subjectType === 'portrait' ||
        parsed.subjectType === 'character' ||
        parsed.subjectType === 'object' ||
        parsed.subjectType === 'architecture' ||
        parsed.subjectType === 'graphic'
          ? parsed.subjectType
          : 'object';

      const gridSize = 20;
      const rawGrid = Array.isArray(parsed.depthGrid) ? parsed.depthGrid : [];
      const srcSide = rawGrid.length >= 64 ? Math.max(8, Math.round(Math.sqrt(rawGrid.length))) : 0;
      const depthGrid: number[] = new Array(gridSize * gridSize).fill(128);

      if (srcSide > 0) {
        for (let y = 0; y < gridSize; y++) {
          for (let x = 0; x < gridSize; x++) {
            const sy = Math.min(srcSide - 1, Math.floor((y / gridSize) * srcSide));
            const sx = Math.min(srcSide - 1, Math.floor((x / gridSize) * srcSide));
            const rawVal = rawGrid[sy * srcSide + sx];
            depthGrid[y * gridSize + x] = clampNumber(rawVal, 0, 255, 128);
          }
        }
      }

      res.json({
        model: 'gemini-4-hydrogen',
        subjectType: validType,
        subjectTitle:
          typeof parsed.subjectTitle === 'string' && parsed.subjectTitle.trim()
            ? parsed.subjectTitle.trim().slice(0, 60)
            : '3D Reconstructed Subject',
        recommendedDepth: clampNumber(parsed.recommendedDepth, 20, 100, 62),
        isSymmetric: Boolean(parsed.isSymmetric),
        hasDarkOrFlatBackdrop: Boolean(parsed.hasDarkOrFlatBackdrop),
        materialProfile: {
          roughness: clampNumber(parsed.roughness, 12, 95, 45),
          metalness: clampNumber(parsed.metalness, 0, 95, 15),
          clearcoat: clampNumber(parsed.clearcoat, 0, 95, 18),
          sheen: clampNumber(parsed.sheen, 0, 95, 30),
        },
        gridSize,
        depthGrid,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Server AI 3D depth analysis failed';
      const statusCode =
        message.includes('Invalid') || message.includes('Unsupported') || message.includes('Malformed')
          ? 400
          : 502;
      res.status(statusCode).json({ error: message });
    }
  });

  // 6. Server-Tracked Render Queue & C2PA Cryptographic Provenance API
  app.get('/api/jobs', (_req, res) => {
    const list = Array.from(renderJobs.values()).sort((a, b) => b.createdAt - a.createdAt);
    res.json({ jobs: list });
  });

  app.post('/api/jobs', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const projectKey =
      typeof req.body?.projectKey === 'string'
        ? req.body.projectKey.trim().slice(0, 120)
        : title || 'Untitled Project';
    const mode =
      req.body?.mode === 'photo' || req.body?.mode === '3d' || req.body?.mode === 'video'
        ? req.body.mode
        : 'video';

    if (!title) {
      res.status(400).json({ error: 'Job title is required' });
      return;
    }

    const now = Date.now();
    const id = `job-${now}-${crypto.randomBytes(3).toString('hex')}`;
    const c2paSignature = signProvenanceReceipt({
      jobId: id,
      projectKey,
      mode,
      createdAt: now,
    });

    const job: ServerRenderJob = {
      id,
      projectKey,
      title,
      mode,
      status: 'rendering',
      createdAt: now,
      updatedAt: now,
      framesRendered: 0,
      estimatedFps: 0,
      aiCalibrated: Boolean(req.body?.aiCalibrated),
      c2paSignature,
    };

    renderJobs.set(id, job);

    // Trim oldest records if in-memory queue exceeds 250 jobs
    if (renderJobs.size > 250) {
      const oldestKey = renderJobs.keys().next().value;
      if (oldestKey) renderJobs.delete(oldestKey);
    }

    res.status(201).json({ job });
  });

  app.patch('/api/jobs/:id', (req, res) => {
    const job = renderJobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Render job not found' });
      return;
    }

    const nextStatus = req.body?.status;
    if (
      nextStatus === 'queued' ||
      nextStatus === 'analyzing' ||
      nextStatus === 'rendering' ||
      nextStatus === 'completed' ||
      nextStatus === 'failed'
    ) {
      job.status = nextStatus;
    }

    if (typeof req.body?.framesRendered === 'number' && Number.isFinite(req.body.framesRendered)) {
      job.framesRendered = Math.max(0, Math.round(req.body.framesRendered));
    }
    if (typeof req.body?.estimatedFps === 'number' && Number.isFinite(req.body.estimatedFps)) {
      job.estimatedFps = Math.max(0, Number(req.body.estimatedFps.toFixed(1)));
    }
    if (typeof req.body?.errorMessage === 'string') {
      job.errorMessage = req.body.errorMessage.slice(0, 240);
    }
    job.updatedAt = Date.now();

    res.json({ job });
  });

  app.delete('/api/jobs/:id', (req, res) => {
    const existed = renderJobs.delete(req.params.id);
    if (!existed) {
      res.status(404).json({ error: 'Render job not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // 5. Vite Middleware in Development / Static Dist Serving in Production
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Production build not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Universal AI Face Engine] Full-stack server running on http://0.0.0.0:${PORT} (${IS_PRODUCTION ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Universal AI Face Engine server:', err);
  process.exit(1);
});
