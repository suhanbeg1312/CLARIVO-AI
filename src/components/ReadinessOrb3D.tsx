import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { prefersReducedMotion, probeWebGL } from '../lib/webgl.ts';

interface ReadinessOrb3DProps {
  score: number;
  delta?: number;
}

const _dummy = new THREE.Object3D();

export function ReadinessOrb3D({ score, delta = 0 }: ReadinessOrb3DProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState<boolean>(() => probeWebGL().supported);

  const scoreRef = useRef(clamped);
  scoreRef.current = clamped;

  const rebuildArcRef = useRef<((nextScore: number) => void) | null>(null);

  useEffect(() => {
    rebuildArcRef.current?.(clamped);
  }, [clamped]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const { supported, isSoftwareGl } = probeWebGL();
    if (!supported) {
      setWebglReady(false);
      return;
    }

    const reducedMotion = prefersReducedMotion();
    const width = container.clientWidth || 184;
    const height = container.clientHeight || 184;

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
    renderer.toneMappingExposure = 1.15;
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
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.25, 6.2);
    camera.lookAt(0, 0, 0);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // 3-point warm gold + cool slate lighting rig
    const hemi = new THREE.HemisphereLight(0x9bb0cc, 0x101218, 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffe7ba, 1.85);
    keyLight.position.set(4, 5, 5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xd6b87c, 1.4, 16, 2);
    rimLight.position.set(-3.5, -2.5, 2.5);
    scene.add(rimLight);

    const assembly = new THREE.Group();
    scene.add(assembly);

    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // 1. Faceted dark obsidian core
    const coreGeo = track(new THREE.IcosahedronGeometry(0.88, 1));
    const coreMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x141720,
        metalness: 0.78,
        roughness: 0.24,
        clearcoat: 1.0,
        clearcoatRoughness: 0.14,
        emissive: new THREE.Color(clamped >= 50 ? 0xd6b87c : 0xd97757),
        emissiveIntensity: 0.08 + (clamped / 100) * 0.18,
      })
    );
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    assembly.add(coreMesh);

    // 2. Wireframe precision lattice over core
    const cageGeo = track(new THREE.EdgesGeometry(coreGeo, 1));
    const cageMat = track(
      new THREE.LineBasicMaterial({
        color: 0xd6b87c,
        transparent: true,
        opacity: 0.34,
      })
    );
    const cageMesh = new THREE.LineSegments(cageGeo, cageMat);
    cageMesh.scale.setScalar(1.03);
    assembly.add(cageMesh);

    // 3. Outer brushed obsidian bezel ring
    const outerTrackGeo = track(new THREE.TorusGeometry(1.56, 0.036, 16, 72));
    const outerTrackMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x262b36,
        metalness: 0.88,
        roughness: 0.34,
      })
    );
    const outerTrack = new THREE.Mesh(outerTrackGeo, outerTrackMat);
    assembly.add(outerTrack);

    // 4. Calibrated champagne-gold readiness progress arc
    const progressGroup = new THREE.Group();
    assembly.add(progressGroup);

    const progressMat = track(
      new THREE.MeshStandardMaterial({
        color: clamped >= 50 ? 0xd6b87c : 0xe07a5f,
        metalness: 0.94,
        roughness: 0.16,
        emissive: new THREE.Color(clamped >= 50 ? 0x6e5420 : 0x6b2819),
        emissiveIntensity: 0.35,
      })
    );
    let progressMesh: THREE.Mesh | null = null;

    const buildArc = (nextScore: number) => {
      if (progressMesh) {
        progressGroup.remove(progressMesh);
        progressMesh.geometry.dispose();
      }
      const ratio = Math.max(0.04, Math.min(1, nextScore / 100));
      const arcAngle = ratio * Math.PI * 2;
      const arcGeo = new THREE.TorusGeometry(1.56, 0.056, 16, 64, arcAngle);
      progressMesh = new THREE.Mesh(arcGeo, progressMat);
      progressMesh.rotation.z = Math.PI / 2 - arcAngle;
      progressGroup.add(progressMesh);

      const isHealthy = nextScore >= 50;
      progressMat.color.setHex(isHealthy ? 0xd6b87c : 0xe07a5f);
      progressMat.emissive.setHex(isHealthy ? 0x6e5420 : 0x6b2819);
      coreMat.emissive.setHex(isHealthy ? 0xd6b87c : 0xd97757);
      coreMat.emissiveIntensity = 0.08 + (nextScore / 100) * 0.2;
    };

    buildArc(scoreRef.current);
    rebuildArcRef.current = buildArc;

    // 5. Tilted inner gimbal ring + orbiting accent node
    const gimbalGroup = new THREE.Group();
    gimbalGroup.rotation.set(Math.PI * 0.28, -Math.PI * 0.16, 0);
    assembly.add(gimbalGroup);

    const gimbalGeo = track(new THREE.TorusGeometry(1.28, 0.022, 12, 64));
    const gimbalMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xc5a86e,
        metalness: 0.9,
        roughness: 0.22,
      })
    );
    const gimbalRing = new THREE.Mesh(gimbalGeo, gimbalMat);
    gimbalGroup.add(gimbalRing);

    const nodeGeo = track(new THREE.SphereGeometry(0.065, 16, 16));
    const nodeMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf4f1ea,
        metalness: 0.6,
        roughness: 0.2,
        emissive: 0xd6b87c,
        emissiveIntensity: 0.45,
      })
    );
    const orbitNode = new THREE.Mesh(nodeGeo, nodeMat);
    orbitNode.position.set(1.28, 0, 0);
    gimbalGroup.add(orbitNode);

    // 6. Instanced calibration tick marks (24 around outer ring)
    const tickCount = 24;
    const tickGeo = track(new THREE.BoxGeometry(0.018, 0.08, 0.025));
    const tickMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x5c6373,
        metalness: 0.8,
        roughness: 0.35,
      })
    );
    const ticksMesh = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * Math.PI * 2;
      _dummy.position.set(Math.cos(a) * 1.72, Math.sin(a) * 1.72, 0);
      _dummy.rotation.set(0, 0, a + Math.PI / 2);
      _dummy.scale.set(1, i % 6 === 0 ? 1.5 : 0.85, 1);
      _dummy.updateMatrix();
      ticksMesh.setMatrixAt(i, _dummy.matrix);
    }
    ticksMesh.instanceMatrix.needsUpdate = true;
    ticksMesh.computeBoundingSphere();
    assembly.add(ticksMesh);

    // Pointer drag & hover interaction state
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;
    let targetTiltX = 0.08;
    let targetTiltY = -0.12;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    const canvas = renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (isDragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        dragOffsetY = THREE.MathUtils.clamp(dragOffsetY + dx * 0.012, -1.1, 1.1);
        dragOffsetX = THREE.MathUtils.clamp(dragOffsetX + dy * 0.012, -0.85, 0.85);
      } else if (rect.width > 0 && rect.height > 0) {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        targetTiltY = nx * 0.28;
        targetTiltX = ny * 0.24;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      canvas.releasePointerCapture?.(e.pointerId);
    };

    const onPointerLeave = () => {
      isDragging = false;
      targetTiltX = 0.08;
      targetTiltY = -0.12;
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    const handleResize = () => {
      const w = container.clientWidth || 184;
      const h = container.clientHeight || 184;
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

      if (!reducedMotion) {
        coreMesh.rotation.y += deltaSec * 0.28;
        coreMesh.rotation.x += deltaSec * 0.14;
        cageMesh.rotation.y -= deltaSec * 0.18;
        gimbalGroup.rotation.z = elapsed * 0.32;
      }

      if (!isDragging) {
        dragOffsetX = THREE.MathUtils.damp(dragOffsetX, 0, 3.2, deltaSec);
        dragOffsetY = THREE.MathUtils.damp(dragOffsetY, 0, 3.2, deltaSec);
      }

      const idleSway = reducedMotion ? 0 : Math.sin(elapsed * 0.9) * 0.05;
      assembly.rotation.x = THREE.MathUtils.damp(
        assembly.rotation.x,
        targetTiltX + dragOffsetX + idleSway,
        6,
        deltaSec
      );
      assembly.rotation.y = THREE.MathUtils.damp(
        assembly.rotation.y,
        targetTiltY + dragOffsetY,
        6,
        deltaSec
      );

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
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      rebuildArcRef.current = null;
      if (progressMesh) {
        progressMesh.geometry.dispose();
      }
      disposables.forEach((d) => d.dispose());
      envTarget.dispose();
      renderer.dispose();
    };
  }, []);

  const scoreTone =
    clamped >= 75
      ? 'text-[#FF7135]'
      : clamped >= 50
        ? 'text-[#FF7135]'
        : 'text-[#E07A5F]';

  // Graceful 2D SVG fallback if WebGL is unavailable
  if (!webglReady) {
    const radius = 56;
    const strokeWidth = 8;
    const circumference = 2 * Math.PI * radius;
    const arcLength = circumference * 0.75;
    const filledLength = (clamped / 100) * arcLength;

    return (
      <div className="relative flex h-[176px] w-[176px] shrink-0 items-center justify-center">
        <svg
          width="160"
          height="148"
          viewBox="0 0 148 136"
          aria-label={`Project Readiness Index: ${clamped} out of 100`}
        >
          <g transform="translate(74, 74) rotate(135)">
            <circle
              cx="0"
              cy="0"
              r={radius}
              fill="none"
              stroke="#191B16"
              strokeWidth={strokeWidth}
              strokeDasharray={`${arcLength} ${circumference}`}
              strokeLinecap="round"
            />
            <circle
              cx="0"
              cy="0"
              r={radius}
              fill="none"
              stroke={clamped >= 50 ? '#FF7135' : '#D97757'}
              strokeWidth={strokeWidth}
              strokeDasharray={`${filledLength} ${circumference}`}
              strokeLinecap="round"
              className="transition-all duration-500 ease-out"
            />
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1">
          <span className={`font-mono text-3xl font-semibold tabular-nums ${scoreTone}`}>
            {clamped}
          </span>
          <span className="mt-0.5 text-[11px] tracking-wide text-[#9A9E96]">
            of 100 index
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-[184px] w-[184px] shrink-0 flex-col items-center justify-center">
      <div
        ref={mountRef}
        aria-label={`Interactive 3D Readiness Orb showing ${clamped} out of 100`}
        className="h-full w-full cursor-grab active:cursor-grabbing"
      />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="flex flex-col items-center rounded-full bg-[#080908]/75 px-3 py-1.5">
          <span className={`font-mono text-3xl font-semibold leading-none tabular-nums ${scoreTone}`}>
            {clamped}
          </span>
          <span className="mt-1 text-[10.5px] font-medium tracking-wide text-[#9A9E96]">
            {delta > 0 ? `+${delta} live` : 'of 100'}
          </span>
        </div>
      </div>
    </div>
  );
}
