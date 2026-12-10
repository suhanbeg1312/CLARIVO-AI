import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RotateCcw } from 'lucide-react';
import { prefersReducedMotion, probeWebGL } from '../lib/webgl.ts';
import type { ScopeRiskDimension } from '../types/clarivo.ts';

interface RiskRadar3DProps {
  dimensions: ScopeRiskDimension[];
  selectedAxisIndex: number;
  onSelectAxis: (index: number) => void;
}

const DEFAULT_CAM_POS = new THREE.Vector3(3.45, 3.1, 4.35);
const DEFAULT_TARGET = new THREE.Vector3(0, 0.42, 0);

export function RiskRadar3D({
  dimensions,
  selectedAxisIndex,
  onSelectAxis,
}: RiskRadar3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState<boolean>(() => probeWebGL().supported);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const selectedRef = useRef(selectedAxisIndex);
  selectedRef.current = selectedAxisIndex;

  const onSelectRef = useRef(onSelectAxis);
  onSelectRef.current = onSelectAxis;

  const dimensionsRef = useRef(dimensions);
  dimensionsRef.current = dimensions;

  const rebuildRadarRef = useRef<((dims: ScopeRiskDimension[]) => void) | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    rebuildRadarRef.current?.(dimensions);
  }, [dimensions]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const { supported, isSoftwareGl } = probeWebGL();
    if (!supported) {
      setWebglReady(false);
      return;
    }

    const reducedMotion = prefersReducedMotion();
    const width = container.clientWidth || 380;
    const height = container.clientHeight || 290;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglReady(false);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 60);
    camera.position.copy(DEFAULT_CAM_POS);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(DEFAULT_TARGET);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 3.8;
    controls.maxDistance = 8.4;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();

    let isResettingCamera = false;
    let isUserInteracting = false;

    const handleControlStart = () => {
      isResettingCamera = false;
      isUserInteracting = true;
    };
    const handleControlEnd = () => {
      isUserInteracting = false;
    };
    controls.addEventListener('start', handleControlStart);
    controls.addEventListener('end', handleControlEnd);

    resetViewRef.current = () => {
      isResettingCamera = true;
    };

    // Three-point warm/cool studio lights
    const hemi = new THREE.HemisphereLight(0x9cb2cf, 0x0d0f14, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffe6b8, 1.75);
    keyLight.position.set(5, 7, 4);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xd6b87c, 1.25, 18, 2);
    rimLight.position.set(-4, 2.5, -3.5);
    scene.add(rimLight);

    const staticDisposables: { dispose: () => void }[] = [];
    const trackStatic = <T extends { dispose: () => void }>(item: T): T => {
      staticDisposables.push(item);
      return item;
    };

    // Grounded architectural stage group
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const baseGeo = trackStatic(new THREE.CylinderGeometry(2.38, 2.52, 0.12, 6));
    const baseMat = trackStatic(
      new THREE.MeshStandardMaterial({
        color: 0x13161e,
        metalness: 0.72,
        roughness: 0.36,
      })
    );
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.06;
    stageGroup.add(baseMesh);

    const bezelGeo = trackStatic(new THREE.EdgesGeometry(baseGeo, 15));
    const bezelMat = trackStatic(
      new THREE.LineBasicMaterial({
        color: 0x3b4252,
        transparent: true,
        opacity: 0.75,
      })
    );
    const bezelLines = new THREE.LineSegments(bezelGeo, bezelMat);
    bezelLines.position.copy(baseMesh.position);
    stageGroup.add(bezelLines);

    // Subtle concentric hexagonal tier grids on stage top (offset +0.015 to avoid z-fighting)
    const tiers = [0.25, 0.5, 0.75, 1.0];
    const axisCount = Math.max(4, dimensionsRef.current.length || 6);
    const maxStageRadius = 2.05;

    for (const tier of tiers) {
      const pts: THREE.Vector3[] = [];
      const r = 0.25 + tier * (maxStageRadius - 0.25);
      for (let i = 0; i < axisCount; i++) {
        const a = (Math.PI * 2 * i) / axisCount - Math.PI / 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0.018, Math.sin(a) * r));
      }
      const ringGeo = trackStatic(new THREE.BufferGeometry().setFromPoints(pts));
      const ringMat = trackStatic(
        new THREE.LineBasicMaterial({
          color: tier === 1.0 ? 0x525a6b : 0x2a2f3b,
          transparent: true,
          opacity: tier === 1.0 ? 0.85 : 0.65,
        })
      );
      stageGroup.add(new THREE.LineLoop(ringGeo, ringMat));
    }

    // Radial spokes
    const spokePositions: number[] = [];
    for (let i = 0; i < axisCount; i++) {
      const a = (Math.PI * 2 * i) / axisCount - Math.PI / 2;
      spokePositions.push(0, 0.02, 0);
      spokePositions.push(
        Math.cos(a) * maxStageRadius,
        0.02,
        Math.sin(a) * maxStageRadius
      );
    }
    const spokesGeo = trackStatic(new THREE.BufferGeometry());
    spokesGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(spokePositions, 3)
    );
    const spokesMat = trackStatic(
      new THREE.LineBasicMaterial({
        color: 0x353b48,
        transparent: true,
        opacity: 0.7,
      })
    );
    stageGroup.add(new THREE.LineSegments(spokesGeo, spokesMat));

    // Dynamic data group (rebuilt cleanly whenever dimensions prop updates)
    const dataGroup = new THREE.Group();
    scene.add(dataGroup);

    let dynamicDisposables: { dispose: () => void }[] = [];
    let interactiveProxies: THREE.Mesh[] = [];
    let visibleNodeMeshes: THREE.Mesh[] = [];
    let selectedHalo: THREE.Mesh | null = null;
    let nodeBasePositions: THREE.Vector3[] = [];

    const haloGeo = trackStatic(new THREE.TorusGeometry(0.18, 0.018, 12, 32));
    const haloMat = trackStatic(
      new THREE.MeshBasicMaterial({
        color: 0xf4f1ea,
        transparent: true,
        opacity: 0.9,
      })
    );

    const buildDataGeometry = (dims: ScopeRiskDimension[]) => {
      while (dataGroup.children.length > 0) {
        dataGroup.remove(dataGroup.children[0]);
      }
      dynamicDisposables.forEach((d) => d.dispose());
      dynamicDisposables = [];
      interactiveProxies = [];
      visibleNodeMeshes = [];
      nodeBasePositions = [];

      const count = dims.length;
      if (count < 3) return;

      const trackDyn = <T extends { dispose: () => void }>(item: T): T => {
        dynamicDisposables.push(item);
        return item;
      };

      const apexPts: THREE.Vector3[] = [];
      let avgY = 0;

      for (let i = 0; i < count; i++) {
        const val = Math.max(0, Math.min(100, dims[i].score)) / 100;
        const a = (Math.PI * 2 * i) / count - Math.PI / 2;
        const r = 0.34 + val * (maxStageRadius - 0.34);
        const y = 0.24 + val * 1.32;
        avgY += y;
        apexPts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      }
      avgY = avgY / count + 0.14;
      const centerPeak = new THREE.Vector3(0, avgY, 0);
      const centerBase = new THREE.Vector3(0, 0.03, 0);

      // Faceted 3D risk surface volume (top facets + vertical skirt to stage)
      const volVerts: number[] = [];
      const volIndices: number[] = [];

      // 0: centerPeak, 1..count: apexPts, count+1..2*count: floorPts, 2*count+1: centerBase
      volVerts.push(centerPeak.x, centerPeak.y, centerPeak.z);
      for (const p of apexPts) volVerts.push(p.x, p.y, p.z);
      for (const p of apexPts) volVerts.push(p.x, 0.03, p.z);
      volVerts.push(centerBase.x, centerBase.y, centerBase.z);

      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count;
        const topA = 1 + i;
        const topB = 1 + next;
        const botA = 1 + count + i;
        const botB = 1 + count + next;

        // Top crown facet
        volIndices.push(0, topA, topB);
        // Outer perimeter curtain
        volIndices.push(topA, botA, botB);
        volIndices.push(topA, botB, topB);
      }

      const volGeo = trackDyn(new THREE.BufferGeometry());
      volGeo.setAttribute('position', new THREE.Float32BufferAttribute(volVerts, 3));
      volGeo.setIndex(volIndices);
      volGeo.computeVertexNormals();

      const volMat = trackDyn(
        new THREE.MeshPhysicalMaterial({
          color: 0xd6b87c,
          metalness: 0.28,
          roughness: 0.26,
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const volMesh = new THREE.Mesh(volGeo, volMat);
      dataGroup.add(volMesh);

      // Perimeter crest ridge line
      const crestGeo = trackDyn(new THREE.BufferGeometry().setFromPoints(apexPts));
      const crestMat = trackDyn(
        new THREE.LineBasicMaterial({
          color: 0xe3c88e,
          transparent: true,
          opacity: 0.95,
        })
      );
      dataGroup.add(new THREE.LineLoop(crestGeo, crestMat));

      // Spokes to peak center
      const peakSpokePos: number[] = [];
      for (const p of apexPts) {
        peakSpokePos.push(centerPeak.x, centerPeak.y, centerPeak.z, p.x, p.y, p.z);
      }
      const peakSpokeGeo = trackDyn(new THREE.BufferGeometry());
      peakSpokeGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(peakSpokePos, 3)
      );
      const peakSpokeMat = trackDyn(
        new THREE.LineBasicMaterial({
          color: 0xd6b87c,
          transparent: true,
          opacity: 0.45,
        })
      );
      dataGroup.add(new THREE.LineSegments(peakSpokeGeo, peakSpokeMat));

      // Axis pillars + raycastable nodes
      const nodeGeo = trackDyn(new THREE.SphereGeometry(0.11, 20, 20));
      const proxyGeo = trackDyn(new THREE.SphereGeometry(0.28, 10, 10));
      const proxyMat = trackDyn(new THREE.MeshBasicMaterial({ visible: false }));

      for (let i = 0; i < count; i++) {
        const pt = apexPts[i];
        const score = dims[i].score;
        const isHigh = score >= 70;

        // Vertical stem pillar
        const pillarGeo = trackDyn(
          new THREE.CylinderGeometry(0.018, 0.022, pt.y - 0.02, 8)
        );
        const pillarMat = trackDyn(
          new THREE.MeshStandardMaterial({
            color: isHigh ? 0xe07a5f : 0x8e794f,
            metalness: 0.75,
            roughness: 0.3,
          })
        );
        const pillar = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.set(pt.x, (pt.y + 0.02) / 2, pt.z);
        dataGroup.add(pillar);

        // Node sphere
        const nodeMat = trackDyn(
          new THREE.MeshStandardMaterial({
            color: isHigh ? 0xe07a5f : 0xd6b87c,
            metalness: 0.75,
            roughness: 0.2,
            emissive: new THREE.Color(isHigh ? 0x8a3420 : 0x6b5220),
            emissiveIntensity: 0.45,
          })
        );
        const node = new THREE.Mesh(nodeGeo, nodeMat);
        node.position.copy(pt);
        node.userData.axisIndex = i;
        node.userData.baseColor = isHigh ? 0xe07a5f : 0xd6b87c;
        dataGroup.add(node);
        visibleNodeMeshes.push(node);
        nodeBasePositions.push(pt.clone());

        // Invisible collision proxy on layer 1 for crisp clicking
        const proxy = new THREE.Mesh(proxyGeo, proxyMat);
        proxy.position.copy(pt);
        proxy.layers.set(1);
        proxy.userData.axisIndex = i;
        dataGroup.add(proxy);
        interactiveProxies.push(proxy);
      }

      selectedHalo = new THREE.Mesh(haloGeo, haloMat);
      selectedHalo.rotation.x = Math.PI / 2;
      dataGroup.add(selectedHalo);
    };

    buildDataGeometry(dimensionsRef.current);
    rebuildRadarRef.current = buildDataGeometry;

    // Raycasting on layer 1
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    const canvas = renderer.domElement;

    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverTime = 0;

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      return true;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y
      );
      if (dist > 6) return; // User orbited rather than clicked
      if (!updatePointer(e.clientX, e.clientY)) return;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveProxies, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.axisIndex;
        if (typeof idx === 'number') {
          onSelectRef.current(idx);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;
      if (!updatePointer(e.clientX, e.clientY)) return;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveProxies, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.axisIndex;
        if (typeof idx === 'number') {
          setHoveredIndex(idx);
          canvas.style.cursor = 'pointer';
          return;
        }
      }
      setHoveredIndex(null);
      canvas.style.cursor = 'grab';
    };

    const onPointerLeave = () => {
      setHoveredIndex(null);
      canvas.style.cursor = 'grab';
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    const handleResize = () => {
      const w = container.clientWidth || 380;
      const h = container.clientHeight || 290;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : null;
    resizeObs?.observe(container);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const deltaSec = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      if (isResettingCamera) {
        camera.position.x = THREE.MathUtils.damp(
          camera.position.x,
          DEFAULT_CAM_POS.x,
          6,
          deltaSec
        );
        camera.position.y = THREE.MathUtils.damp(
          camera.position.y,
          DEFAULT_CAM_POS.y,
          6,
          deltaSec
        );
        camera.position.z = THREE.MathUtils.damp(
          camera.position.z,
          DEFAULT_CAM_POS.z,
          6,
          deltaSec
        );
        controls.target.x = THREE.MathUtils.damp(
          controls.target.x,
          DEFAULT_TARGET.x,
          6,
          deltaSec
        );
        controls.target.y = THREE.MathUtils.damp(
          controls.target.y,
          DEFAULT_TARGET.y,
          6,
          deltaSec
        );
        controls.target.z = THREE.MathUtils.damp(
          controls.target.z,
          DEFAULT_TARGET.z,
          6,
          deltaSec
        );
        if (camera.position.distanceTo(DEFAULT_CAM_POS) < 0.02) {
          camera.position.copy(DEFAULT_CAM_POS);
          controls.target.copy(DEFAULT_TARGET);
          isResettingCamera = false;
        }
      } else if (!reducedMotion && !isUserInteracting) {
        // Gentle architectural turntable rotation when idle
        stageGroup.rotation.y += deltaSec * 0.08;
        dataGroup.rotation.y = stageGroup.rotation.y;
      }

      const activeIdx = selectedRef.current;
      for (let i = 0; i < visibleNodeMeshes.length; i++) {
        const mesh = visibleNodeMeshes[i];
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const isSelected = i === activeIdx;
        const targetScale = isSelected ? 1.38 : 1.0;
        const nextScale = THREE.MathUtils.damp(mesh.scale.x, targetScale, 8, deltaSec);
        mesh.scale.setScalar(nextScale);
        mat.color.setHex(isSelected ? 0xf4f1ea : mesh.userData.baseColor);
        mat.emissiveIntensity = isSelected ? 0.95 : 0.42;

        if (isSelected && selectedHalo && nodeBasePositions[i]) {
          selectedHalo.position.copy(nodeBasePositions[i]);
          if (!reducedMotion) {
            selectedHalo.rotation.z = elapsed * 1.4;
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObs?.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('end', handleControlEnd);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      rebuildRadarRef.current = null;
      resetViewRef.current = null;
      dynamicDisposables.forEach((d) => d.dispose());
      staticDisposables.forEach((d) => d.dispose());
      envTarget.dispose();
      renderer.dispose();
    };
  }, []);

  // Fallback 2D Radar if WebGL context is unavailable
  if (!webglReady) {
    const size = 280;
    const cx = size / 2;
    const cy = size / 2;
    const maxRadius = 96;
    const count = dimensions.length || 6;

    const getPoint = (index: number, value: number) => {
      const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
      const r = (Math.max(0, Math.min(100, value)) / 100) * maxRadius;
      return {
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
      };
    };

    const polygonPoints = dimensions
      .map((d, i) => {
        const pt = getPoint(i, d.score);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');

    return (
      <div className="flex justify-center py-2">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="h-auto w-full max-w-[280px] overflow-visible"
          role="img"
          aria-label="Scope Risk Radar Chart"
        >
          {[25, 50, 75, 100].map((ring) => (
            <polygon
              key={ring}
              points={dimensions
                .map((_, i) => {
                  const pt = getPoint(i, ring);
                  return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                })
                .join(' ')}
              fill="none"
              stroke="#242832"
              strokeWidth="1"
            />
          ))}
          <polygon
            points={polygonPoints}
            fill="rgba(214, 184, 124, 0.18)"
            stroke="#FF7135"
            strokeWidth="2"
          />
          {dimensions.map((dim, i) => {
            const pt = getPoint(i, dim.score);
            const selected = i === selectedAxisIndex;
            return (
              <circle
                key={dim.axis}
                cx={pt.x}
                cy={pt.y}
                r={selected ? 5.5 : 4}
                fill={selected ? '#F7F5EE' : '#FF7135'}
                onClick={() => onSelectAxis(i)}
                className="cursor-pointer"
              />
            );
          })}
        </svg>
      </div>
    );
  }

  const hoveredDim = hoveredIndex !== null ? dimensions[hoveredIndex] : null;

  return (
    <div className="relative overflow-hidden rounded-xl surface-well">
      <div
        ref={mountRef}
        aria-label="Interactive 3D Scope Risk Radar. Drag to orbit or click an axis node."
        className="h-[280px] w-full cursor-grab active:cursor-grabbing"
      />

      {/* Minimal non-occluding corner readout & reset view */}
      <div className="pointer-events-none absolute inset-x-3 top-2.5 flex items-center justify-between gap-2">
        <div className="rounded-md bg-[#080908]/85 px-2.5 py-1 text-[11px] text-[#9A9E96]">
          {hoveredDim ? (
            <span>
              <span className="font-medium text-[#F7F5EE]">{hoveredDim.axis}</span>
              <span className="mx-1.5 text-[#5E6573]">·</span>
              <span className="font-mono font-semibold tabular-nums text-[#FF7135]">
                {hoveredDim.score}/100
              </span>
            </span>
          ) : (
            <span>Drag to orbit · Click node</span>
          )}
        </div>

        <button
          type="button"
          onClick={() => resetViewRef.current?.()}
          title="Reset 3D camera angle"
          className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#12141A]/90 px-2.5 py-1 text-[11px] font-medium text-[#F7F5EE] transition-colors hover:border-[#FF7135]/60 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap"
        >
          <RotateCcw className="h-3 w-3" />
          Reset View
        </button>
      </div>
    </div>
  );
}
