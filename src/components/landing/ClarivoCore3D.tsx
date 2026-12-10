import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { prefersReducedMotion, probeWebGL } from '../../lib/webgl.ts';

export function ClarivoCore3D() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState<boolean>(() => probeWebGL().supported);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const { supported, isSoftwareGl } = probeWebGL();
    if (!supported) {
      setWebglReady(false);
      return;
    }

    const reducedMotion = prefersReducedMotion();
    const width = container.clientWidth || 460;
    const height = container.clientHeight || 460;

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
    renderer.toneMappingExposure = 1.25;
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
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 0.5, 6.8);
    camera.lookAt(0, 0, 0);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.05);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Lighting rig: Burnt orange ambient, tangerine directional, acid lime rim
    const hemi = new THREE.HemisphereLight(0xff963d, 0x070806, 1.1);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xff7135, 2.2);
    keyLight.position.set(5, 6, 4);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xb9f451, 1.8, 14, 2);
    rimLight.position.set(-4, -3, 3);
    scene.add(rimLight);

    const coreGroup = new THREE.Group();
    scene.add(coreGroup);

    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // 1. Central complex kinetic core (Icosahedron with metal-chrome + burnt orange emissive)
    const centralGeo = track(new THREE.IcosahedronGeometry(1.1, 1));
    const centralMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x11130f,
        metalness: 0.92,
        roughness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.1,
        emissive: new THREE.Color(0xf15a24),
        emissiveIntensity: 0.25,
      })
    );
    const centralMesh = new THREE.Mesh(centralGeo, centralMat);
    coreGroup.add(centralMesh);

    // 2. Wireframe precision lattice over core
    const latticeGeo = track(new THREE.EdgesGeometry(centralGeo, 1));
    const latticeMat = track(
      new THREE.LineBasicMaterial({
        color: 0xff963d,
        transparent: true,
        opacity: 0.45,
      })
    );
    const latticeMesh = new THREE.LineSegments(latticeGeo, latticeMat);
    latticeMesh.scale.setScalar(1.04);
    coreGroup.add(latticeMesh);

    // 3. Interconnected gyro rings (Burnt orange & tangerine)
    const ringCount = 3;
    const ringRadii = [1.6, 2.05, 2.5];
    const ringColors = [0xf15a24, 0xff7135, 0xb9f451];

    const rings: { mesh: THREE.Mesh; speedX: number; speedY: number }[] = [];
    for (let i = 0; i < ringCount; i++) {
      const ringGeo = track(new THREE.TorusGeometry(ringRadii[i], 0.035, 16, 96));
      const ringMat = track(
        new THREE.MeshStandardMaterial({
          color: ringColors[i],
          metalness: 0.85,
          roughness: 0.2,
          emissive: ringColors[i],
          emissiveIntensity: 0.35,
        })
      );
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      coreGroup.add(ringMesh);
      rings.push({
        mesh: ringMesh,
        speedX: (i % 2 === 0 ? 1 : -1) * (0.15 + i * 0.08),
        speedY: (i % 2 === 0 ? -1 : 1) * (0.2 + i * 0.05),
      });
    }

    // 4. Floating geometric data fragments (Tetrahedrons & Octahedrons)
    const fragmentCount = 18;
    const fragmentGroup = new THREE.Group();
    coreGroup.add(fragmentGroup);

    const fragGeoOpts = [
      () => new THREE.TetrahedronGeometry(0.18),
      () => new THREE.OctahedronGeometry(0.15),
      () => new THREE.BoxGeometry(0.15, 0.15, 0.15),
    ];

    for (let i = 0; i < fragmentCount; i++) {
      const gFn = fragGeoOpts[i % fragGeoOpts.length];
      const geo = track(gFn());
      const isLime = i % 4 === 0;
      const mat = track(
        new THREE.MeshStandardMaterial({
          color: isLime ? 0xb9f451 : 0xff963d,
          metalness: 0.9,
          roughness: 0.25,
          emissive: isLime ? 0xb9f451 : 0xf15a24,
          emissiveIntensity: 0.4,
        })
      );
      const mesh = new THREE.Mesh(geo, mat);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);
      const r = 2.8 + Math.random() * 1.2;
      mesh.position.set(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.sin(phi) * Math.sin(theta),
        r * Math.cos(phi)
      );
      fragmentGroup.add(mesh);
    }

    // 5. Controlled particle cloud (Tangerine & Acid Lime dots)
    const particleCount = 200;
    const particleGeo = track(new THREE.BufferGeometry());
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);

    const colOrange = new THREE.Color(0xff7135);
    const colLime = new THREE.Color(0xb9f451);

    for (let i = 0; i < particleCount * 3; i += 3) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * 2.0 * Math.PI;
      const phi = Math.acos(2.0 * v - 1.0);
      const r = 2.2 + Math.random() * 2.0;

      positions[i] = r * Math.sin(phi) * Math.cos(theta);
      positions[i + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i + 2] = r * Math.cos(phi);

      const c = Math.random() > 0.25 ? colOrange : colLime;
      colors[i] = c.r;
      colors[i + 1] = c.g;
      colors[i + 2] = c.b;
    }

    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const particleMat = track(
      new THREE.PointsMaterial({
        size: 0.055,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
      })
    );
    const particleSystem = new THREE.Points(particleGeo, particleMat);
    coreGroup.add(particleSystem);

    // Pointer and scroll interaction state
    let targetRotationX = 0.1;
    let targetRotationY = -0.2;
    let pointerX = 0;
    let pointerY = 0;
    let scrollYOffset = 0;

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        targetRotationY = pointerX * 0.45;
        targetRotationX = pointerY * 0.4;
      }
    };

    const onScroll = () => {
      scrollYOffset = window.scrollY * 0.0015;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('scroll', onScroll, { passive: true });

    const handleResize = () => {
      const w = container.clientWidth || 460;
      const h = container.clientHeight || 460;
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

    const tick = () => {
      const deltaSec = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      if (!reducedMotion) {
        centralMesh.rotation.y += deltaSec * 0.3;
        centralMesh.rotation.x += deltaSec * 0.15;
        latticeMesh.rotation.y -= deltaSec * 0.2;

        for (const r of rings) {
          r.mesh.rotation.x += deltaSec * r.speedX;
          r.mesh.rotation.y += deltaSec * r.speedY;
        }

        fragmentGroup.rotation.y = elapsed * 0.12;
        particleSystem.rotation.y = -elapsed * 0.08;
      }

      coreGroup.rotation.x = THREE.MathUtils.damp(
        coreGroup.rotation.x,
        targetRotationX + scrollYOffset * 0.5,
        5,
        deltaSec
      );
      coreGroup.rotation.y = THREE.MathUtils.damp(
        coreGroup.rotation.y,
        targetRotationY + elapsed * 0.08,
        5,
        deltaSec
      );

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(tick);
    };

    tick();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObs?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('scroll', onScroll);
      disposables.forEach((d) => d.dispose());
      envTarget.dispose();
      renderer.dispose();
    };
  }, []);

  if (!webglReady) {
    return (
      <div className="flex h-[420px] w-full items-center justify-center rounded-2xl border border-[#292B24] bg-[#050605] p-6 text-center">
        <div>
          <p className="font-mono text-sm text-[#FF7135]">CLARIVO CORE [WebGL Standby]</p>
          <p className="mt-2 text-xs text-[#A5A69B]">
            Interactive 3D kinetic sculpture active in hardware-accelerated viewports.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="CLARIVO CORE 3D Kinetic Sculpture representing requirements intelligence transformation"
      className="relative h-[440px] w-full sm:h-[500px] lg:h-[560px] cursor-grab active:cursor-grabbing"
    />
  );
}
