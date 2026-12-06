import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  AlertTriangle,
  Box,
  Camera,
  Download,
  Eye,
  Grid,
  ImagePlus,
  Layers,
  Move,
  Rotate3d,
  RotateCcw,
  Sparkles,
  Sun,
  Upload,
  User,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AiServerClient,
  type Image3DDepthAnalysisResponse,
} from '../engine/aiServerClient';
import { SkinColorSampler } from '../engine/colorMatcher';
import { FACE_OVAL_INDICES, PRESET_FACES } from '../engine/faceConstants';
import { faceLandmarkerService } from '../engine/faceLandmarkerService';
import { buildFaceMeshTopology } from '../engine/faceMeshTopology';
import {
  buildUniversal3DModelGroup,
  decodeAnyImageFile,
  exportBakedTexturePNG,
  exportGroupToGLB,
  exportGroupToOBJ,
  extractPixelDepthAndMask,
  type ExtractedPixelField,
} from '../engine/imageTo3dReconstructor';
import type { NormalizedLandmark } from '../types/studio';
import type { CustomPortraitEntry } from './LeftSourceSidebar';

interface ThreeDCharacterStudioProps {
  customPortraits: CustomPortraitEntry[];
  onSaveRenderHistory: (title: string, thumbnailUrl: string, outputUrl: string) => void;
}

type CharacterMode = 'ai-depth' | 'bust' | 'glb';
type CameraPreset = 'front' | 'three-quarter' | 'profile' | 'back';

interface CachedPortraitMeshData {
  url: string;
  label: string;
  texture: THREE.Texture;
  image: HTMLImageElement;
  landmarks: NormalizedLandmark[] | null;
  aspect: number;
  skinColorHex: number;
  pixelField: ExtractedPixelField;
  aiDepth: Image3DDepthAnalysisResponse | null;
}

const FEATURED_3D_SAMPLES = [
  {
    id: 'sample-kapti-rooh',
    name: 'Kapti Rooh Character',
    imageUrl: '/assets/aistudio/file_0000000096e0821192073ab7d4086e96_93dbb8eb.png',
  },
];

export const ThreeDCharacterStudio: React.FC<ThreeDCharacterStudioProps> = ({
  customPortraits,
  onSaveRenderHistory,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const glbInputRef = useRef<HTMLInputElement>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const isSoftwareGlRef = useRef<boolean>(false);

  const modelGroupRef = useRef<THREE.Group | null>(null);
  const exportRootRef = useRef<THREE.Object3D | null>(null);
  const activeMaterialsRef = useRef<THREE.MeshPhysicalMaterial[]>([]);
  const allModelMaterialsRef = useRef<THREE.Material[]>([]);
  const cachedDataRef = useRef<CachedPortraitMeshData | null>(null);
  const colorSamplerRef = useRef<SkinColorSampler | null>(null);
  const glbObjectUrlRef = useRef<string | null>(null);
  const depthCacheByUrlRef = useRef<Map<string, Image3DDepthAnalysisResponse>>(new Map());

  const [activeFaceUrl, setActiveFaceUrl] = useState<string>(PRESET_FACES[0].imageUrl);
  const [activeImageLabel, setActiveImageLabel] = useState<string>(PRESET_FACES[0].name);
  const [uploadedCustomImages, setUploadedCustomImages] = useState<
    Array<{ id: string; name: string; url: string }>
  >([]);

  const [characterMode, setCharacterMode] = useState<CharacterMode>('ai-depth');
  const [uploadedModelName, setUploadedModelName] = useState<string | null>(null);
  const [uploadedModelUrl, setUploadedModelUrl] = useState<string | null>(null);
  const [topologyWarning, setTopologyWarning] = useState<string | null>(null);
  const [aiErrorBanner, setAiErrorBanner] = useState<string | null>(null);
  const [allowOfflineHeightmap, setAllowOfflineHeightmap] = useState<boolean>(false);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [navMode, setNavMode] = useState<'orbit' | 'pan'>('orbit');

  // Universal Image-to-3D sculpting parameters
  const [depthExtrusion, setDepthExtrusion] = useState<number>(0.22);
  const [smoothingPasses, setSmoothingPasses] = useState<number>(2);
  const [backShellVolume, setBackShellVolume] = useState<number>(0.72);
  const [cutoutThreshold, setCutoutThreshold] = useState<number>(0.18);
  const [meshDensity, setMeshDensity] = useState<number>(144);
  const [meshStats, setMeshStats] = useState<{ vertices: number; triangles: number } | null>(null);
  const [aiSubjectSummary, setAiSubjectSummary] = useState<string | null>(null);

  // Material & Lighting parameters
  const [roughness, setRoughness] = useState<number>(0.45);
  const [metalness, setMetalness] = useState<number>(0.12);
  const [clearcoat, setClearcoat] = useState<number>(0.16);
  const [subsurfaceSheen, setSubsurfaceSheen] = useState<number>(0.32);
  const [lightAngleDeg, setLightAngleDeg] = useState<number>(34);
  const [lightIntensity, setLightIntensity] = useState<number>(1.85);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);

  const [isReconstructing, setIsReconstructing] = useState<boolean>(false);
  const [isExportingFormat, setIsExportingFormat] = useState<'glb' | 'obj' | 'png' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('Initializing 3D reconstruction studio...');

  // Initialize Three.js WebGL2 / PBR Studio Scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    colorSamplerRef.current = new SkinColorSampler();

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return false;
      }
    })();
    isSoftwareGlRef.current = isSoftwareGl;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090a0d);
    scene.fog = new THREE.FogExp2(0x090a0d, 0.045);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      36,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.05,
      50
    );
    camera.position.set(0.32, 1.15, 1.52);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.95;
    controls.panSpeed = 0.85;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 0.35;
    controls.maxDistance = 6.0;
    controls.target.set(0, 1.02, 0.02);
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    controlsRef.current = controls;

    // 3-point warm/cool studio lighting
    const hemiLight = new THREE.HemisphereLight(0xf3f6ff, 0x161922, 0.58);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1e4, 1.85);
    keyLight.position.set(1.8, 2.2, 2.4);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const fillLight = new THREE.DirectionalLight(0xb9d0ff, 0.58);
    fillLight.position.set(-2.2, 1.4, 1.6);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x9bc4ff, 0.95);
    rimLight.position.set(-1.4, 2.3, -2.0);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // Studio floor disc
    const floorGeo = new THREE.CircleGeometry(4.5, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d12,
      roughness: 0.9,
      metalness: 0.12,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    let frameId = 0;
    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const animate = () => {
      if (!isSoftwareGl) {
        controls.update();
      }
      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(animate);
      } else {
        frameId = requestAnimationFrame(animate);
      }
    };
    animate();

    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (glbObjectUrlRef.current) {
        URL.revokeObjectURL(glbObjectUrlRef.current);
      }
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Switch Orbit vs Pan primary pointer interaction dynamically
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (navMode === 'pan') {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      controls.touches = {
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_ROTATE,
      };
    } else {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
    }
    controls.update();
  }, [navMode]);

  // Update PBR uniforms, wireframe across ALL model materials, and lighting in real time
  useEffect(() => {
    for (const mat of activeMaterialsRef.current) {
      mat.roughness = roughness;
      mat.metalness = characterMode === 'ai-depth' ? metalness : 0.02;
      mat.clearcoat = characterMode === 'ai-depth' ? clearcoat : 0.08;
      mat.sheen = subsurfaceSheen;
      mat.needsUpdate = true;
    }

    for (const mat of allModelMaterialsRef.current) {
      if ('wireframe' in mat) {
        (mat as THREE.MeshStandardMaterial).wireframe = showWireframe;
        mat.needsUpdate = true;
      }
    }

    if (keyLightRef.current) {
      const rad = (lightAngleDeg * Math.PI) / 180;
      const dist = 3.0;
      keyLightRef.current.position.set(Math.sin(rad) * dist, 2.1, Math.cos(rad) * dist);
      keyLightRef.current.intensity = lightIntensity;
    }
    if (rimLightRef.current) {
      rimLightRef.current.intensity = Math.max(0.4, lightIntensity * 0.5);
    }
  }, [roughness, metalness, clearcoat, subsurfaceSheen, lightAngleDeg, lightIntensity, showWireframe, characterMode]);

  const disposeCurrentModel = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene || !modelGroupRef.current) return;
    scene.remove(modelGroupRef.current);
    modelGroupRef.current.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    modelGroupRef.current = null;
    exportRootRef.current = null;
    activeMaterialsRef.current = [];
    allModelMaterialsRef.current = [];
  }, []);

  // Build universal AI Depth 3D solid mesh from ANY image
  const buildAiDepthModel = useCallback(
    (data: CachedPortraitMeshData) => {
      const scene = sceneRef.current;
      if (!scene) return;

      disposeCurrentModel();
      setTopologyWarning(null);

      const built = buildUniversal3DModelGroup({
        texture: data.texture,
        aspect: data.aspect,
        pixelField: data.pixelField,
        aiDepth: data.aiDepth,
        depthExtrusion,
        smoothingPasses,
        backShellVolume,
        cutoutThreshold,
        gridResolution: meshDensity,
        roughness,
        metalness,
        clearcoat,
        sheen: subsurfaceSheen,
        wireframe: showWireframe,
      });

      const studioWrapper = new THREE.Group();
      studioWrapper.add(built.heroGroup);

      // Subtle museum display plinth ring beneath hero mesh (excluded from GLB/OBJ exports)
      const box = new THREE.Box3().setFromObject(built.heroGroup);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x151822,
        roughness: 0.45,
        metalness: 0.55,
      });
      const discGeo = new THREE.CylinderGeometry(0.32, 0.35, 0.04, 40);
      const disc = new THREE.Mesh(discGeo, plinthMat);
      disc.position.set(0, Math.max(0.02, box.min.y - 0.03), 0);
      disc.receiveShadow = true;
      studioWrapper.add(disc);

      const stemGeo = new THREE.CylinderGeometry(0.04, 0.055, Math.max(0.04, box.min.y - 0.03), 24);
      const stem = new THREE.Mesh(stemGeo, plinthMat);
      stem.position.set(0, Math.max(0.02, (box.min.y - 0.03) * 0.5), 0);
      studioWrapper.add(stem);

      scene.add(studioWrapper);
      modelGroupRef.current = studioWrapper;
      exportRootRef.current = built.heroGroup;
      activeMaterialsRef.current = built.materials;
      allModelMaterialsRef.current = [...built.materials];
      setMeshStats({ vertices: built.vertexCount, triangles: built.triangleCount });

      const center = new THREE.Vector3();
      box.getCenter(center);
      if (controlsRef.current && cameraRef.current) {
        controlsRef.current.target.copy(center);
        controlsRef.current.update();
      }

      if (data.aiDepth) {
        setAiSubjectSummary(
          `${data.aiDepth.subjectTitle} (${data.aiDepth.subjectType})`
        );
        setStatusMsg(
          `AI 3D Model Ready · ${built.triangleCount.toLocaleString()} tris`
        );
      } else {
        setAiSubjectSummary(data.label);
        setStatusMsg(
          `Local Heightmap 3D Ready · ${built.triangleCount.toLocaleString()} tris`
        );
      }
    },
    [
      backShellVolume,
      clearcoat,
      cutoutThreshold,
      depthExtrusion,
      disposeCurrentModel,
      meshDensity,
      metalness,
      roughness,
      showWireframe,
      smoothingPasses,
      subsurfaceSheen,
    ]
  );

  // Build sculpted 468-point 3D facial landmark bust
  const buildSculptedFaceBust = useCallback(
    (data: CachedPortraitMeshData) => {
      const scene = sceneRef.current;
      if (!scene) return;

      disposeCurrentModel();
      setTopologyWarning(null);

      const studioWrapper = new THREE.Group();
      const heroGroup = new THREE.Group();
      heroGroup.name = 'FaceBust3DModel';

      const skinToneColor = new THREE.Color(data.skinColorHex);
      const shadedSkinColor = skinToneColor.clone().multiplyScalar(0.84);

      const skinMat = new THREE.MeshPhysicalMaterial({
        map: data.texture,
        roughness,
        metalness: 0.02,
        sheen: subsurfaceSheen,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xff9a82),
        clearcoat: 0.08,
        clearcoatRoughness: 0.55,
        wireframe: showWireframe,
        side: THREE.DoubleSide,
      });

      const craniumMat = new THREE.MeshPhysicalMaterial({
        color: shadedSkinColor,
        roughness: Math.min(0.85, roughness + 0.14),
        metalness: 0.02,
        sheen: subsurfaceSheen * 0.75,
        sheenRoughness: 0.75,
        sheenColor: new THREE.Color(0xff9a82),
      });

      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x161a24,
        roughness: 0.42,
        metalness: 0.55,
      });

      const bustCenterY = 1.38;
      let totalVerts = 0;
      let totalTris = 0;

      if (data.landmarks && data.landmarks.length >= 468) {
        const landmarks = data.landmarks;
        const topology = buildFaceMeshTopology(
          landmarks,
          Math.round(512 * data.aspect),
          512
        );

        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (const idx of FACE_OVAL_INDICES) {
          const lm = landmarks[idx];
          if (lm.x < minX) minX = lm.x;
          if (lm.x > maxX) maxX = lm.x;
          if (lm.y < minY) minY = lm.y;
          if (lm.y > maxY) maxY = lm.y;
        }

        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const faceH = Math.max(0.05, maxY - minY);
        const faceW = Math.max(0.05, (maxX - minX) * data.aspect);
        const scale = 0.44 / faceH;
        const worldFaceW = faceW * scale;

        let ovalZSum = 0;
        for (const idx of FACE_OVAL_INDICES) {
          ovalZSum += landmarks[idx].z;
        }
        const ovalZMean = ovalZSum / FACE_OVAL_INDICES.length;

        const positions = new Float32Array(468 * 3);
        const uvs = new Float32Array(468 * 2);

        for (let i = 0; i < 468; i++) {
          const lm = landmarks[i];
          const vx = (lm.x - cx) * data.aspect * scale;
          const vy = -(lm.y - cy) * scale;
          const relZ = -(lm.z - ovalZMean) * data.aspect * scale * 1.28;
          const vz = 0.088 + relZ;

          positions[i * 3] = vx;
          positions[i * 3 + 1] = bustCenterY + vy;
          positions[i * 3 + 2] = vz;

          uvs[i * 2] = lm.x;
          uvs[i * 2 + 1] = 1.0 - lm.y;
        }

        const tris = topology.triangles;
        const flippedTris = new Uint16Array(tris.length);
        for (let t = 0; t < tris.length; t += 3) {
          flippedTris[t] = tris[t];
          flippedTris[t + 1] = tris[t + 2];
          flippedTris[t + 2] = tris[t + 1];
        }

        const faceGeo = new THREE.BufferGeometry();
        faceGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        faceGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        faceGeo.setIndex(new THREE.BufferAttribute(flippedTris, 1));
        faceGeo.computeVertexNormals();

        const faceMesh = new THREE.Mesh(faceGeo, skinMat);
        faceMesh.name = 'SculptedPortraitFace';
        faceMesh.userData.bakeRole = 'portrait';
        faceMesh.castShadow = true;
        faceMesh.receiveShadow = true;
        heroGroup.add(faceMesh);
        totalVerts += 468;
        totalTris += Math.round(flippedTris.length / 3);

        // Seamless oval-to-cranium collar
        const ovalLen = FACE_OVAL_INDICES.length;
        const collarPos = new Float32Array(ovalLen * 2 * 3);
        const collarUvs = new Float32Array(ovalLen * 2 * 2);
        const collarIdx: number[] = [];

        for (let i = 0; i < ovalLen; i++) {
          const vIdx = FACE_OVAL_INDICES[i];
          const fx = positions[vIdx * 3];
          const fy = positions[vIdx * 3 + 1];
          const fz = positions[vIdx * 3 + 2];

          collarPos[i * 6] = fx;
          collarPos[i * 6 + 1] = fy;
          collarPos[i * 6 + 2] = fz;
          collarUvs[i * 4] = i / ovalLen;
          collarUvs[i * 4 + 1] = 0.92;

          collarPos[i * 6 + 3] = fx * 0.94;
          collarPos[i * 6 + 4] = bustCenterY + (fy - bustCenterY) * 0.98;
          collarPos[i * 6 + 5] = fz - 0.14;
          collarUvs[i * 4 + 2] = i / ovalLen;
          collarUvs[i * 4 + 3] = 0.25;

          const next = (i + 1) % ovalLen;
          const a = i * 2;
          const b = i * 2 + 1;
          const c = next * 2;
          const d = next * 2 + 1;
          collarIdx.push(a, b, c, c, b, d);
        }

        const collarGeo = new THREE.BufferGeometry();
        collarGeo.setAttribute('position', new THREE.BufferAttribute(collarPos, 3));
        collarGeo.setAttribute('uv', new THREE.BufferAttribute(collarUvs, 2));
        collarGeo.setIndex(collarIdx);
        collarGeo.computeVertexNormals();
        const collarMesh = new THREE.Mesh(collarGeo, craniumMat);
        collarMesh.name = 'SculptedFaceCollar';
        collarMesh.userData.bakeRole = 'skin';
        collarMesh.castShadow = true;
        collarMesh.receiveShadow = true;
        heroGroup.add(collarMesh);

        const craniumGeo = new THREE.SphereGeometry(0.18, 40, 32);
        craniumGeo.scale(worldFaceW * 2.85, 1.32, 1.18);
        const craniumMesh = new THREE.Mesh(craniumGeo, craniumMat);
        craniumMesh.name = 'SculptedCranium';
        craniumMesh.userData.bakeRole = 'skin';
        craniumMesh.position.set(0, bustCenterY + 0.025, -0.055);
        craniumMesh.castShadow = true;
        craniumMesh.receiveShadow = true;
        heroGroup.add(craniumMesh);

        setStatusMsg('468-landmark anatomical 3D bust active');
      } else {
        // Warn clearly if no human face landmarks exist in this image
        setTopologyWarning(
          'No human face landmarks detected in this image. Switch to AI Depth 3D Model to convert general objects, posters, or full characters.'
        );
        const fallbackGeo = new THREE.PlaneGeometry(0.36, 0.44, 32, 32);
        const pos = fallbackGeo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const dist = Math.hypot(x * 2.4, y * 2.0);
          pos.setZ(i, Math.max(0, 0.12 * (1 - dist * dist)));
        }
        fallbackGeo.computeVertexNormals();
        const mesh = new THREE.Mesh(fallbackGeo, skinMat);
        mesh.name = 'FallbackReliefFace';
        mesh.userData.bakeRole = 'portrait';
        mesh.position.set(0, bustCenterY, 0.06);
        heroGroup.add(mesh);
        setStatusMsg('No face landmarks found · showing basic relief');
      }

      // Neck & shoulders
      const neckPoints = [
        new THREE.Vector2(0.085, 1.24),
        new THREE.Vector2(0.078, 1.15),
        new THREE.Vector2(0.095, 1.07),
        new THREE.Vector2(0.175, 1.0),
        new THREE.Vector2(0.24, 0.94),
        new THREE.Vector2(0.0, 0.94),
      ];
      const neckGeo = new THREE.LatheGeometry(neckPoints, 40);
      neckGeo.scale(1.0, 1.0, 0.88);
      const neckMesh = new THREE.Mesh(neckGeo, craniumMat);
      neckMesh.name = 'SculptedNeckAndShoulders';
      neckMesh.userData.bakeRole = 'skin';
      neckMesh.position.set(0, 0, -0.03);
      neckMesh.castShadow = true;
      neckMesh.receiveShadow = true;
      heroGroup.add(neckMesh);

      studioWrapper.add(heroGroup);

      // Gallery pedestal (studio-only)
      const columnGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.24, 32);
      const columnMesh = new THREE.Mesh(columnGeo, plinthMat);
      columnMesh.position.set(0, 0.82, -0.03);
      studioWrapper.add(columnMesh);

      const baseGeo = new THREE.CylinderGeometry(0.24, 0.27, 0.06, 40);
      const baseMesh = new THREE.Mesh(baseGeo, plinthMat);
      baseMesh.position.set(0, 0.67, -0.03);
      studioWrapper.add(baseMesh);

      const floorStemGeo = new THREE.CylinderGeometry(0.035, 0.045, 0.64, 24);
      const floorStem = new THREE.Mesh(floorStemGeo, plinthMat);
      floorStem.position.set(0, 0.32, -0.03);
      studioWrapper.add(floorStem);

      scene.add(studioWrapper);
      modelGroupRef.current = studioWrapper;
      exportRootRef.current = heroGroup;
      activeMaterialsRef.current = [skinMat];
      craniumMat.wireframe = showWireframe;
      allModelMaterialsRef.current = [skinMat, craniumMat];
      setMeshStats({ vertices: totalVerts || 1089, triangles: totalTris || 2048 });

      if (controlsRef.current) {
        controlsRef.current.target.set(0, 1.36, 0.02);
        controlsRef.current.update();
      }
    },
    [disposeCurrentModel, roughness, showWireframe, subsurfaceSheen]
  );

  // Load & project onto user-uploaded GLB/GLTF character model
  const loadGlbModel = useCallback(
    async (glbUrl: string, portraitData: CachedPortraitMeshData, forceAllMeshes = false) => {
      const scene = sceneRef.current;
      if (!scene) return;

      setIsReconstructing(true);
      setTopologyWarning(null);
      setStatusMsg('Loading GLB/GLTF character topology...');

      const loader = new GLTFLoader();
      loader.load(
        glbUrl,
        (gltf) => {
          disposeCurrentModel();

          const root = gltf.scene;
          const box = new THREE.Box3().setFromObject(root);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          const targetHeight = 1.65;
          const maxDim = Math.max(0.001, size.y || Math.max(size.x, size.z));
          const scaleFactor = targetHeight / maxDim;

          root.scale.setScalar(scaleFactor);
          root.position.set(
            -center.x * scaleFactor,
            -box.min.y * scaleFactor,
            -center.z * scaleFactor
          );

          const projectedMats: THREE.MeshPhysicalMaterial[] = [];
          const allGlbMats: THREE.Material[] = [];
          let projectedMeshCount = 0;
          let candidateMeshCount = 0;
          let verts = 0;
          let tris = 0;

          root.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            obj.castShadow = true;
            obj.receiveShadow = true;
            verts += obj.geometry?.attributes?.position?.count || 0;
            tris += obj.geometry?.index
              ? Math.round(obj.geometry.index.count / 3)
              : Math.round((obj.geometry?.attributes?.position?.count || 0) / 3);

            const hasUv = Boolean(obj.geometry?.attributes?.uv);
            const matName = Array.isArray(obj.material)
              ? obj.material.map((m) => m.name).join(' ')
              : obj.material?.name || '';
            const idStr = `${obj.name} ${matName}`.toLowerCase();

            const isExcludedFeature = /(hair|cloth|shirt|suit|coat|jacket|pant|shoe|boot|hat|glass|eye|cornea|teeth|lash|brow|weapon|prop|floor)/i.test(
              idStr
            );
            const isLikelyHeadOrFace = /(head|face|skin|portrait|skull|mask|cranium)/i.test(idStr);

            if (hasUv) candidateMeshCount++;

            if (hasUv && (forceAllMeshes || (isLikelyHeadOrFace && !isExcludedFeature))) {
              const projectedMat = new THREE.MeshPhysicalMaterial({
                map: portraitData.texture,
                roughness,
                metalness: 0.02,
                sheen: subsurfaceSheen,
                sheenRoughness: 0.65,
                sheenColor: new THREE.Color(0xff9a82),
                wireframe: showWireframe,
              });
              obj.material = projectedMat;
              obj.userData.bakeRole = 'portrait';
              projectedMats.push(projectedMat);
              allGlbMats.push(projectedMat);
              projectedMeshCount++;
            } else if (obj.material) {
              delete obj.userData.bakeRole;
              const existingMats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of existingMats) {
                if ('wireframe' in m) {
                  (m as THREE.MeshStandardMaterial).wireframe = showWireframe;
                  m.needsUpdate = true;
                }
                allGlbMats.push(m);
              }
            }
          });

          activeMaterialsRef.current = projectedMats;
          allModelMaterialsRef.current = allGlbMats;
          scene.add(root);
          modelGroupRef.current = root;
          exportRootRef.current = root;
          setMeshStats({ vertices: verts, triangles: tris });

          const fittedBox = new THREE.Box3().setFromObject(root);
          const fittedCenter = new THREE.Vector3();
          fittedBox.getCenter(fittedCenter);
          if (controlsRef.current && cameraRef.current) {
            const lookY = fittedBox.min.y + (fittedBox.max.y - fittedBox.min.y) * 0.72;
            controlsRef.current.target.set(fittedCenter.x, lookY, fittedCenter.z);
            cameraRef.current.position.set(0.35, lookY + 0.08, 1.35);
            controlsRef.current.update();
          }

          if (projectedMeshCount === 0) {
            setTopologyWarning(
              candidateMeshCount === 0
                ? 'This GLB model has no UV coordinates for 2D texture projection.'
                : 'No dedicated head or face mesh name was matched in this GLB. Use AI Depth 3D or apply a whole-mesh projection override.'
            );
            setStatusMsg(`Loaded ${uploadedModelName || 'GLB'} (no face mesh matched)`);
          } else {
            setStatusMsg(
              `GLB active · Projected texture onto ${projectedMeshCount} mesh${
                projectedMeshCount > 1 ? 'es' : ''
              }`
            );
          }

          setIsReconstructing(false);
        },
        undefined,
        () => {
          setIsReconstructing(false);
          setTopologyWarning(
            'Could not parse this GLB/GLTF file. Verify it is a valid binary .glb or self-contained .gltf.'
          );
          setStatusMsg('GLB import failed');
        }
      );
    },
    [disposeCurrentModel, roughness, showWireframe, subsurfaceSheen, uploadedModelName]
  );

  // Extract pixels, AI depth, & 468 landmarks whenever the active image changes
  useEffect(() => {
    let cancelled = false;

    const processImage = async () => {
      setIsReconstructing(true);
      setAiErrorBanner(null);
      setTopologyWarning(null);
      setStatusMsg('Decoding image & analyzing 3D geometry...');

      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Image failed to load'));
          img.src = activeFaceUrl;
        });
        if (cancelled) return;

        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        if (rendererRef.current) {
          tex.anisotropy = rendererRef.current.capabilities.getMaxAnisotropy();
        }
        tex.needsUpdate = true;

        const pixelField = extractPixelDepthAndMask(img);

        let landmarks: NormalizedLandmark[] | null = null;
        try {
          await faceLandmarkerService.ensureInitialized(true);
          landmarks = await faceLandmarkerService.detectSourceFace(img);
        } catch {
          landmarks = null;
        }
        if (cancelled) return;

        let skinColorHex = pixelField.dominantColorHex;
        if (landmarks && colorSamplerRef.current) {
          const stats = colorSamplerRef.current.sampleSkinStats(img, landmarks);
          skinColorHex = new THREE.Color(stats.mean[0], stats.mean[1], stats.mean[2]).getHex();
        }

        // Query cached or server-side Gemini 4 Hydrogen AI depth profile
        let aiDepth: Image3DDepthAnalysisResponse | null =
          depthCacheByUrlRef.current.get(activeFaceUrl) || null;

        if (!aiDepth && !allowOfflineHeightmap) {
          setStatusMsg('Generating Gemini AI 3D depth map...');
          try {
            aiDepth = await AiServerClient.analyzeImageDepthFor3D(img);
            if (cancelled) return;
            depthCacheByUrlRef.current.set(activeFaceUrl, aiDepth);

            // Auto-tune material & extrusion defaults from AI assessment
            setDepthExtrusion(Number((0.06 + (aiDepth.recommendedDepth / 100) * 0.3).toFixed(2)));
            setRoughness(Number((aiDepth.materialProfile.roughness / 100).toFixed(2)));
            setMetalness(Number((aiDepth.materialProfile.metalness / 100).toFixed(2)));
            setClearcoat(Number((aiDepth.materialProfile.clearcoat / 100).toFixed(2)));
            setSubsurfaceSheen(Number((aiDepth.materialProfile.sheen / 100).toFixed(2)));
            setCutoutThreshold(aiDepth.hasDarkOrFlatBackdrop ? 0.24 : 0.08);
          } catch (err) {
            if (cancelled) return;
            const msg =
              err instanceof Error ? err.message : 'Server AI 3D depth analysis unavailable';
            setAiErrorBanner(msg);
          }
        }

        const data: CachedPortraitMeshData = {
          url: activeFaceUrl,
          label: activeImageLabel,
          texture: tex,
          image: img,
          landmarks,
          aspect: (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1),
          skinColorHex,
          pixelField,
          aiDepth,
        };
        cachedDataRef.current = data;

        if (characterMode === 'glb' && uploadedModelUrl) {
          await loadGlbModel(uploadedModelUrl, data);
        } else if (characterMode === 'bust') {
          buildSculptedFaceBust(data);
        } else {
          buildAiDepthModel(data);
        }
      } catch (err) {
        if (!cancelled) {
          setStatusMsg(err instanceof Error ? err.message : 'Could not reconstruct 3D model');
        }
      } finally {
        if (!cancelled) {
          setIsReconstructing(false);
        }
      }
    };

    void processImage();

    return () => {
      cancelled = true;
    };
    // Rebuild triggers via separate effect for sliders; here only source URL/mode/offline toggle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFaceUrl, activeImageLabel, characterMode, uploadedModelUrl, allowOfflineHeightmap]);

  // Live geometric rebuild when sculpt sliders change (zero AI re-fetch)
  useEffect(() => {
    const data = cachedDataRef.current;
    if (!data || isReconstructing) return;
    if (characterMode === 'ai-depth') {
      buildAiDepthModel(data);
    } else if (characterMode === 'bust') {
      buildSculptedFaceBust(data);
    }
  }, [
    depthExtrusion,
    smoothingPasses,
    backShellVolume,
    cutoutThreshold,
    meshDensity,
    characterMode,
    isReconstructing,
    buildAiDepthModel,
    buildSculptedFaceBust,
  ]);

  const handleUploadAnyImageFile = async (file: File) => {
    if (/\.(glb|gltf)$/i.test(file.name)) {
      handleGlbFile(file);
      return;
    }

    setIsReconstructing(true);
    setAiErrorBanner(null);
    setTopologyWarning(null);
    setAllowOfflineHeightmap(false);
    setStatusMsg(`Converting ${file.name} into normalized RGBA canvas...`);

    try {
      const decoded = await decodeAnyImageFile(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 26) || 'Uploaded Image';
      const id = `img3d-${Date.now()}`;
      setUploadedCustomImages((prev) => [{ id, name: cleanName, url: decoded.pngDataUrl }, ...prev]);
      setActiveImageLabel(cleanName);
      setCharacterMode('ai-depth');
      setActiveFaceUrl(decoded.pngDataUrl);
    } catch (err) {
      setIsReconstructing(false);
      setAiErrorBanner(
        err instanceof Error
          ? err.message
          : 'Could not decode this image file. Please verify the file is a valid image.'
      );
      setStatusMsg('Image decode failed');
    }
  };

  const handleGlbFile = (file: File) => {
    if (!/\.(glb|gltf)$/i.test(file.name)) {
      setTopologyWarning('Please upload a .glb or .gltf 3D character file.');
      return;
    }
    if (glbObjectUrlRef.current) {
      URL.revokeObjectURL(glbObjectUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    glbObjectUrlRef.current = url;
    setUploadedModelName(file.name);
    setUploadedModelUrl(url);
    setCharacterMode('glb');
  };

  const handleSetCameraPreset = (preset: CameraPreset) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    const ty = ctrl.target.y;
    const tz = ctrl.target.z;
    if (preset === 'front') {
      cam.position.set(0, ty + 0.04, tz + 1.38);
    } else if (preset === 'three-quarter') {
      cam.position.set(0.68, ty + 0.08, tz + 1.24);
    } else if (preset === 'profile') {
      cam.position.set(1.34, ty + 0.04, tz + 0.12);
    } else {
      cam.position.set(0, ty + 0.06, tz - 1.38);
    }
    ctrl.update();
  };

  const handleZoomStep = (direction: 'in' | 'out') => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    const offset = cam.position.clone().sub(ctrl.target);
    const currentDist = offset.length();
    const factor = direction === 'in' ? 0.78 : 1.28;
    const nextDist = Math.max(ctrl.minDistance, Math.min(ctrl.maxDistance, currentDist * factor));
    offset.setLength(nextDist);
    cam.position.copy(ctrl.target).add(offset);
    ctrl.update();
  };

  const handleResetView = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const targetObj = exportRootRef.current || modelGroupRef.current;
    if (!cam || !ctrl) return;

    if (targetObj) {
      const box = new THREE.Box3().setFromObject(targetObj);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      const maxDim = Math.max(0.5, size.x, size.y, size.z);
      ctrl.target.copy(center);
      cam.position.set(center.x + maxDim * 0.45, center.y + maxDim * 0.08, center.z + maxDim * 1.45);
    } else {
      ctrl.target.set(0, 1.02, 0.02);
      cam.position.set(0.32, 1.15, 1.52);
    }
    ctrl.update();
  };

  const handleExportGLB = async () => {
    const target = exportRootRef.current;
    if (!target) return;
    setIsExportingFormat('glb');
    setStatusMsg('Baking portrait texture map into binary .GLB...');
    try {
      const exportBase =
        characterMode === 'glb' && uploadedModelName
          ? `${uploadedModelName.replace(/\.[^/.]+$/, '')}_${activeImageLabel}`
          : activeImageLabel;
      const result = await exportGroupToGLB(target, exportBase, {
        sourceImage: cachedDataRef.current?.image,
        skinColorHex: cachedDataRef.current?.skinColorHex,
      });
      setStatusMsg(
        `Exported ${result.fileName} (${result.embeddedTextureCount} baked texture${
          result.embeddedTextureCount === 1 ? '' : 's'
        } embedded)`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'GLB export failed');
    } finally {
      setIsExportingFormat(null);
    }
  };

  const handleExportOBJ = () => {
    const target = exportRootRef.current;
    if (!target) return;
    setIsExportingFormat('obj');
    setStatusMsg('Baking portrait colors & texture map into .OBJ...');
    try {
      const exportBase =
        characterMode === 'glb' && uploadedModelName
          ? `${uploadedModelName.replace(/\.[^/.]+$/, '')}_${activeImageLabel}`
          : activeImageLabel;
      const result = exportGroupToOBJ(target, exportBase, {
        sourceImage: cachedDataRef.current?.image,
        skinColorHex: cachedDataRef.current?.skinColorHex,
      });
      setStatusMsg(
        result.hasTextureFiles
          ? `Exported ${result.objFileName} with baked vertex colors, .MTL & texture PNG`
          : `Exported ${result.objFileName} with baked vertex colors`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'OBJ export failed');
    } finally {
      setIsExportingFormat(null);
    }
  };

  const handleExportBakedTexture = () => {
    const data = cachedDataRef.current;
    if (!data?.image) return;
    try {
      const fileName = exportBakedTexturePNG(
        data.image,
        activeImageLabel,
        data.skinColorHex
      );
      setStatusMsg(`Downloaded baked texture map ${fileName}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Texture export failed');
    }
  };

  const handleExport3DRender = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;

    setIsExportingFormat('png');
    setTimeout(() => {
      try {
        renderer.render(scene, camera);
        const dataUrl = renderer.domElement.toDataURL('image/png');
        const label =
          characterMode === 'glb' && uploadedModelName
            ? `3D GLB (${uploadedModelName})`
            : characterMode === 'bust'
              ? `3D Face Bust (${activeImageLabel})`
              : `3D AI Model (${activeImageLabel})`;
        onSaveRenderHistory(label, dataUrl, dataUrl);
        setStatusMsg('3D snapshot saved to Render History');
      } catch {
        setStatusMsg('Failed to export 3D render');
      } finally {
        setIsExportingFormat(null);
      }
    }, 120);
  };

  const allSelectableImages = [
    ...uploadedCustomImages,
    ...FEATURED_3D_SAMPLES.map((s) => ({ id: s.id, name: s.name, url: s.imageUrl })),
    ...PRESET_FACES.map((p) => ({ id: p.id, name: p.name, url: p.imageUrl })),
    ...customPortraits,
  ];

  return (
    <div className="flex-1 flex flex-col lg:flex-row bg-[#090a0d] lg:overflow-hidden">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*,.heic,.heif,.tif,.tiff,.avif,.webp,.bmp,.gif,.ico,.svg,.tga,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadAnyImageFile(f);
          e.target.value = '';
        }}
      />

      <input
        ref={glbInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleGlbFile(f);
          e.target.value = '';
        }}
      />

      {/* 3D Viewport Stage */}
      <div
        className="flex-1 min-h-[360px] lg:min-h-0 relative flex items-center justify-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) void handleUploadAnyImageFile(f);
        }}
      >
        <div ref={containerRef} className="absolute inset-0 w-full h-full" />

        {contextLost && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#090a0d]/95 text-xs text-[#cbd2df]">
            WebGL context paused — restoring 3D studio viewport...
          </div>
        )}

        {/* Top-left Status Readout */}
        <div className="absolute top-4 left-4 z-10 px-3 py-1.5 rounded bg-[#0b0d12]/92 border border-white/[0.1] text-[11px] font-mono text-white flex items-center gap-2 max-w-[55%]">
          <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0" />
          <span className="truncate">{statusMsg}</span>
        </div>

        {/* Top-right Camera Presets & Rendered / Wireframe View Toggle */}
        <div className="absolute top-4 right-4 z-10 flex items-center gap-1 bg-[#0b0d12]/92 border border-white/[0.1] rounded p-1">
          <Camera className="w-3.5 h-3.5 text-[#7e8796] ml-1.5 mr-0.5 hidden sm:block" />
          {(
            [
              { id: 'front', label: 'Front' },
              { id: 'three-quarter', label: '3/4' },
              { id: 'profile', label: 'Side' },
              { id: 'back', label: 'Back' },
            ] as const
          ).map((camBtn) => (
            <button
              key={camBtn.id}
              type="button"
              onClick={() => handleSetCameraPreset(camBtn.id)}
              className="px-2 py-1 rounded-sm text-[11px] font-medium text-[#cbd2df] hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {camBtn.label}
            </button>
          ))}
          <div className="w-px h-4 bg-white/[0.1] mx-0.5" />
          <div className="flex items-center gap-0.5 bg-[#151822] rounded-sm p-0.5" role="group" aria-label="Model shading mode">
            <button
              type="button"
              onClick={() => setShowWireframe(false)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !showWireframe
                  ? 'bg-[#2a3142] text-white'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>Rendered</span>
            </button>
            <button
              type="button"
              onClick={() => setShowWireframe(true)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showWireframe
                  ? 'bg-purple-500/30 text-purple-100 border border-purple-400/40'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              <Grid className="w-3 h-3" />
              <span>Wireframe</span>
            </button>
          </div>
        </div>

        {/* Bottom-left Metadata Line (unboxed text, tabular-nums) */}
        {(aiSubjectSummary || meshStats) && (
          <div className="hidden sm:flex items-center gap-2 absolute bottom-4 left-4 z-10 px-3 py-1.5 rounded bg-[#0b0d12]/90 border border-white/[0.08] text-[11px] text-[#9aa3b2] font-mono tabular-nums">
            {aiSubjectSummary && <span className="text-[#e4e8f0]">{aiSubjectSummary}</span>}
            {aiSubjectSummary && meshStats && <span aria-hidden="true">·</span>}
            {meshStats && <span>{meshStats.vertices.toLocaleString()} verts</span>}
            {meshStats && <span aria-hidden="true">·</span>}
            {meshStats && <span>{meshStats.triangles.toLocaleString()} tris</span>}
          </div>
        )}

        {/* Bottom-right Orbit / Zoom / Pan Viewport Navigation Dock */}
        <div
          className="absolute bottom-4 right-4 z-10 flex items-center gap-1 bg-[#0b0d12]/92 border border-white/[0.1] rounded p-1"
          title="Drag to orbit or pan · Scroll/Pinch to zoom · Right-drag to pan"
        >
          <button
            type="button"
            onClick={() => setNavMode('orbit')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              navMode === 'orbit'
                ? 'bg-[#2a3142] text-white'
                : 'text-[#8b93a2] hover:text-white hover:bg-white/[0.06]'
            }`}
            title="Orbit mode (Left-drag rotates model)"
          >
            <Rotate3d className="w-3.5 h-3.5" />
            <span>Orbit</span>
          </button>
          <button
            type="button"
            onClick={() => setNavMode('pan')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              navMode === 'pan'
                ? 'bg-[#2a3142] text-white'
                : 'text-[#8b93a2] hover:text-white hover:bg-white/[0.06]'
            }`}
            title="Pan mode (Left-drag moves model across canvas)"
          >
            <Move className="w-3.5 h-3.5" />
            <span>Pan</span>
          </button>
          <div className="w-px h-4 bg-white/[0.1] mx-0.5" />
          <button
            type="button"
            onClick={() => handleZoomStep('in')}
            aria-label="Zoom in"
            title="Zoom in"
            className="p-1.5 rounded-sm text-[#cbd2df] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep('out')}
            aria-label="Zoom out"
            title="Zoom out"
            className="p-1.5 rounded-sm text-[#cbd2df] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Reset camera framing"
            title="Reset orbit, zoom, and pan framing"
            className="p-1.5 rounded-sm text-[#cbd2df] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Server AI / Format Diagnostic Banner */}
        {(aiErrorBanner || topologyWarning) && (
          <div className="absolute bottom-14 left-4 right-4 z-10 max-w-xl mx-auto p-3.5 rounded-lg bg-[#141722] border border-amber-500/35 text-xs text-amber-100 space-y-2.5 shadow-xl">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{aiErrorBanner || topologyWarning}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {aiErrorBanner && !allowOfflineHeightmap && (
                <button
                  type="button"
                  onClick={() => {
                    setAllowOfflineHeightmap(true);
                    setAiErrorBanner(null);
                  }}
                  className="px-3 py-1.5 rounded bg-[#f2f4f8] hover:bg-white text-[#0b0d11] text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  Use Local Heightmap Relief
                </button>
              )}
              {topologyWarning && characterMode === 'bust' && (
                <button
                  type="button"
                  onClick={() => {
                    setCharacterMode('ai-depth');
                    setTopologyWarning(null);
                  }}
                  className="px-3 py-1.5 rounded bg-[#f2f4f8] hover:bg-white text-[#0b0d11] text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  Switch to AI Depth 3D Model
                </button>
              )}
              {topologyWarning && characterMode === 'glb' && uploadedModelUrl && cachedDataRef.current && (
                <button
                  type="button"
                  onClick={() =>
                    void loadGlbModel(uploadedModelUrl, cachedDataRef.current!, true)
                  }
                  className="px-3 py-1.5 rounded bg-white/[0.08] hover:bg-white/[0.15] text-white text-[11px] font-medium transition-colors cursor-pointer"
                >
                  Force Project Onto All UV Meshes
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3D Reconstruction & Export Sidebar */}
      <aside className="w-full lg:w-[316px] shrink-0 bg-[#0e1015] border-t lg:border-t-0 lg:border-l border-white/[0.07] p-4 sm:p-5 flex flex-col space-y-4 overflow-y-auto studio-scroll">
        <div>
          <h2 className="font-display text-sm font-semibold text-white tracking-tight">
            Image-to-3D Converter
          </h2>
          <p className="text-xs text-[#8b93a2] mt-0.5">
            Upload any image format (PNG, JPG, WebP, HEIC, AVIF, TIFF, SVG) to reconstruct a 3D model.
          </p>
        </div>

        {/* Universal Any-Image Upload CTA */}
        <div className="space-y-2">
          <button
            type="button"
            disabled={isReconstructing}
            onClick={() => imageInputRef.current?.click()}
            className="w-full py-2.5 px-3 rounded bg-[#f2f4f8] hover:bg-white text-[#0b0d11] text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <ImagePlus className="w-4 h-4" />
            <span>
              {isReconstructing ? 'Converting to 3D...' : 'Upload Any Image → Convert to 3D'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => glbInputRef.current?.click()}
            className="w-full py-1.5 px-3 rounded bg-[#151820] hover:bg-[#1c202c] border border-dashed border-white/[0.14] text-[11px] font-medium text-[#cbd2df] transition-colors cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5 text-purple-400" />
            <span className="truncate">
              {uploadedModelName ? `GLB: ${uploadedModelName}` : 'Or Import Existing .GLB / .GLTF'}
            </span>
          </button>
        </div>

        {/* 3D Reconstruction Engine Selector */}
        <div className="space-y-2 pt-2 border-t border-white/[0.08]">
          <span className="text-[11px] font-semibold tracking-wide text-[#7e8796]">
            3D Mesh Mode
          </span>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#151820] rounded border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setCharacterMode('ai-depth')}
              className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                characterMode === 'ai-depth'
                  ? 'bg-[#262b38] text-white'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3 shrink-0" />
              <span>AI Depth</span>
            </button>
            <button
              type="button"
              onClick={() => setCharacterMode('bust')}
              className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                characterMode === 'bust'
                  ? 'bg-[#262b38] text-white'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              <User className="w-3 h-3 shrink-0" />
              <span>Face Bust</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (uploadedModelUrl) {
                  setCharacterMode('glb');
                } else {
                  glbInputRef.current?.click();
                }
              }}
              className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                characterMode === 'glb'
                  ? 'bg-[#262b38] text-white'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              <Box className="w-3 h-3 shrink-0" />
              <span>GLB</span>
            </button>
          </div>
        </div>

        {/* Image / Character Gallery */}
        <div className="space-y-2 pt-2 border-t border-white/[0.08]">
          <span className="text-[11px] font-semibold tracking-wide text-[#7e8796]">
            Source Image Library
          </span>

          <div className="grid grid-cols-4 gap-2">
            {allSelectableImages.map((item) => (
              <button
                key={item.id}
                type="button"
                title={item.name}
                onClick={() => {
                  setAllowOfflineHeightmap(false);
                  setActiveImageLabel(item.name);
                  setActiveFaceUrl(item.url);
                }}
                className={`aspect-square rounded overflow-hidden border transition-all cursor-pointer ${
                  activeFaceUrl === item.url
                    ? 'border-purple-400 ring-2 ring-purple-500/30'
                    : 'border-white/[0.1] opacity-75 hover:opacity-100'
                }`}
              >
                <img
                  src={item.url}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                />
              </button>
            ))}
          </div>
        </div>

        {/* AI Depth Geometry Sculpt Controls */}
        {characterMode === 'ai-depth' && (
          <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
            <span className="text-[11px] font-semibold tracking-wide text-[#7e8796]">
              3D Geometry Sculpting
            </span>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a3abb8]">Depth Extrusion</span>
                <span className="font-mono text-[#e5e8ee] tabular-nums">
                  {Math.round(depthExtrusion * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.06}
                max={0.45}
                step={0.01}
                value={depthExtrusion}
                onChange={(e) => setDepthExtrusion(parseFloat(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a3abb8]">Back-Shell Volume</span>
                <span className="font-mono text-[#e5e8ee] tabular-nums">
                  {Math.round(backShellVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={backShellVolume}
                onChange={(e) => setBackShellVolume(parseFloat(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a3abb8]">Background Cutout</span>
                <span className="font-mono text-[#e5e8ee] tabular-nums">
                  {Math.round(cutoutThreshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.75}
                step={0.02}
                value={cutoutThreshold}
                onChange={(e) => setCutoutThreshold(parseFloat(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a3abb8]">Surface Smoothing</span>
                <span className="font-mono text-[#e5e8ee] tabular-nums">{smoothingPasses}×</span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                step={1}
                value={smoothingPasses}
                onChange={(e) => setSmoothingPasses(parseInt(e.target.value, 10))}
                className="studio-slider w-full"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] pt-1">
              <span className="text-[#a3abb8]">Mesh Detail</span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { label: 'Std', val: 104 },
                    { label: 'High', val: 144 },
                    { label: 'Ultra', val: 184 },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.val}
                    type="button"
                    onClick={() => setMeshDensity(d.val)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                      meshDensity === d.val
                        ? 'bg-[#262b38] text-white'
                        : 'bg-[#151820] text-[#8b93a2] hover:text-white'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* PBR Material & Studio Lighting */}
        <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
          <span className="text-[11px] font-semibold tracking-wide text-[#7e8796] flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-300" />
            <span>PBR Surface & Lighting</span>
          </span>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#a3abb8]">Roughness</span>
              <span className="font-mono text-[#e5e8ee] tabular-nums">
                {Math.round(roughness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.12}
              max={0.95}
              step={0.02}
              value={roughness}
              onChange={(e) => setRoughness(parseFloat(e.target.value))}
              className="studio-slider w-full"
            />
          </div>

          {characterMode === 'ai-depth' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a3abb8]">Metalness</span>
                <span className="font-mono text-[#e5e8ee] tabular-nums">
                  {Math.round(metalness * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.03}
                value={metalness}
                onChange={(e) => setMetalness(parseFloat(e.target.value))}
                className="studio-slider w-full"
              />
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#a3abb8]">Key Light Angle</span>
              <span className="font-mono text-[#e5e8ee] tabular-nums">{lightAngleDeg}°</span>
            </div>
            <input
              type="range"
              min={-85}
              max={85}
              step={1}
              value={lightAngleDeg}
              onChange={(e) => setLightAngleDeg(parseFloat(e.target.value))}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#a3abb8]">Light Intensity</span>
              <span className="font-mono text-[#e5e8ee] tabular-nums">
                {lightIntensity.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={3.0}
              step={0.1}
              value={lightIntensity}
              onChange={(e) => setLightIntensity(parseFloat(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        </div>

        {/* 3D Model Export (.GLB, .OBJ, Texture .PNG, Snapshot .PNG) */}
        <div className="pt-3 border-t border-white/[0.08] space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isExportingFormat !== null || isReconstructing}
              onClick={handleExportGLB}
              title="Download binary .GLB with original image colors baked as embedded texture map"
              className="py-2 px-3 rounded text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingFormat === 'glb' ? 'Baking...' : 'Export .GLB'}</span>
            </button>

            <button
              type="button"
              disabled={isExportingFormat !== null || isReconstructing}
              onClick={handleExportOBJ}
              title="Download .OBJ with baked vertex colors plus paired .MTL and texture .PNG"
              className="py-2 px-3 rounded text-xs font-semibold text-white bg-[#1e2330] hover:bg-[#272e3f] border border-white/[0.1] transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingFormat === 'obj' ? 'Baking...' : 'Export .OBJ'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isExportingFormat !== null || isReconstructing || !cachedDataRef.current?.image}
              onClick={handleExportBakedTexture}
              title="Download standalone sRGB baked texture map (.PNG)"
              className="py-1.5 px-2.5 rounded text-[11px] font-medium text-[#cbd2df] hover:text-white bg-[#151820] border border-white/[0.06] transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Texture .PNG</span>
            </button>

            <button
              type="button"
              disabled={isExportingFormat !== null || isReconstructing}
              onClick={handleExport3DRender}
              className="py-1.5 px-2.5 rounded text-[11px] font-medium text-[#cbd2df] hover:text-white bg-[#151820] border border-white/[0.06] transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Snapshot PNG</span>
            </button>
          </div>

          <p className="text-[10px] text-[#7e8796] leading-snug">
            Exports bake original portrait skin tones & details into embedded GLB textures and vertex-colored OBJ + MTL files.
          </p>
        </div>
      </aside>
    </div>
  );
};
