import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  assemblyPlan,
  shade,
  layoutBounds,
  worldSamples,
  trafficAt,
  type RunPath,
  type Catalog,
  type Counts,
  type PlacedPiece,
  type Sample,
} from '../core';

export interface PreviewOptions {
  ground: boolean;
  clearance: boolean;
  mode: 'idle' | 'build' | 'run';
  count: number;
  opposing: boolean;
  faster: boolean;
}

/** Extrude a rectangular rail along a sampled centre line in x/z, with y up. */
function ribbon(path: Sample[], level: number, offset: number, width: number, height: number, y: number) {
  const vertices: number[] = [],
    indices: number[] = [];
  path.forEach((s, i) => {
    const a = path[Math.max(0, i - 1)],
      b = path[Math.min(i + 1, path.length - 1)];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    for (const [side, h] of [
      [-1, 0],
      [1, 0],
      [1, height],
      [-1, height],
    ]) {
      const d = offset + (side * width) / 2;
      vertices.push(s.x - d * Math.sin(angle), s.z * level + y + h, s.y + d * Math.cos(angle));
    }
    if (!i) return;
    for (let j = 0; j < 4; j++) {
      const l = (i - 1) * 4 + j,
        r = (i - 1) * 4 + ((j + 1) % 4);
      indices.push(l, r, l + 4, r, r + 4, l + 4);
    }
  });
  const mesh = new T.BufferGeometry();
  mesh.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

/** Ladder sleepers across a path, as one instanced mesh. */
function sleepers(path: Sample[], level: number, tw: number, color: string) {
  const at: { x: number; y: number; z: number; angle: number }[] = [];
  let next = 7;
  let run = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    for (; len > 0 && next <= run + len; next += 15) {
      const t = (next - run) / len;
      at.push({
        x: a.x + (b.x - a.x) * t,
        y: (a.z + (b.z - a.z) * t) * level - 2,
        z: a.y + (b.y - a.y) * t,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
      });
    }
    run += len;
  }
  const mesh = new T.InstancedMesh(new T.BoxGeometry(8, 6, tw), new T.MeshStandardMaterial({ color, roughness: 0.45 }), at.length);
  const m = new T.Matrix4();
  at.forEach((p, i) => mesh.setMatrixAt(i, m.makeRotationY(-p.angle).setPosition(p.x, p.y, p.z)));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Floorboards painted on a small canvas; each board is 10 cm wide. */
function floorTexture(dark: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;
  const tones = dark ? ['#4a3b2f', '#443629', '#4e3f32', '#463829'] : ['#ecd3a6', '#e6ca99', '#efd8ae', '#e8cd9e'];
  tones.forEach((tone, i) => {
    g.fillStyle = tone;
    g.fillRect(0, i * 64, 512, 64);
    g.fillStyle = dark ? '#2f251d' : '#cfae7c';
    g.fillRect(0, i * 64, 512, 1.5);
    g.fillRect([120, 380, 230, 470][i], i * 64, 1.5, 64);
  });
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function supportColor(cat: Catalog, uses: Counts) {
  const code = Object.keys(uses).find((c) => c !== 'D1' && cat.has(c));
  return code ? cat.get(code).color : '#cf3f38';
}

export function mountScene(
  host: HTMLDivElement,
  cat: Catalog,
  pieces: PlacedPiece[],
  owned: Counts,
  run: RunPath,
  options: PreviewOptions,
  status: (s: string) => void,
) {
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D layout. Arrow keys orbit, plus and minus zoom.');
  host.appendChild(renderer.domElement);
  const scene = new T.Scene();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  scene.background = new T.Color(dark ? '#1c2633' : '#cfe6f3');
  const camera = new T.PerspectiveCamera(45, 1, 1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  const { minX, minY, width, height } = layoutBounds(cat, pieces);
  const span = Math.max(width, height, 300);
  const { levelHeight: level, trackWidth: tw, vehicleWidth, clearanceLevels } = cat.params;
  const center = new T.Vector3(minX + width / 2, 0, minY + height / 2);
  controls.target.copy(center);
  renderer.domElement.addEventListener('keydown', (e) => {
    const offset = camera.position.clone().sub(controls.target);
    const pose = new T.Spherical().setFromVector3(offset);
    switch (e.key) {
      case 'ArrowLeft':
        pose.theta -= 0.12;
        break;
      case 'ArrowRight':
        pose.theta += 0.12;
        break;
      case 'ArrowUp':
        pose.phi -= 0.12;
        break;
      case 'ArrowDown':
        pose.phi += 0.12;
        break;
      case '=':
      case '+':
        pose.radius *= 0.9;
        break;
      case '-':
        pose.radius /= 0.9;
        break;
      default:
        return;
    }
    e.preventDefault();
    pose.phi = T.MathUtils.clamp(pose.phi, 0.01, Math.PI / 2 - 0.01);
    camera.position.copy(controls.target).add(offset.setFromSpherical(pose));
    controls.update();
  });
  controls.maxPolarAngle = Math.PI / 2 - 0.01;
  controls.minDistance = 40;
  controls.maxDistance = span * 8;
  // sunlight from the same side as the drawings, with real shadows on the floor
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const light = new T.DirectionalLight(0xfff4e0, dark ? 1.6 : 2.2);
  light.position.copy(center).add(new T.Vector3(-0.75, 1.25, 0.3).multiplyScalar(span));
  light.target.position.copy(center);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 1, far: span * 4 });
  light.shadow.normalBias = 2;
  scene.add(light, light.target, new T.HemisphereLight(0xffffff, dark ? 0x3a2f26 : 0xd9b98a, dark ? 0.9 : 1.5));
  const boards = floorTexture(dark);
  const across = span * 7;
  boards.repeat.set(across / 800, across / 400);
  const floor = new T.Mesh(new T.PlaneGeometry(across, across), new T.MeshStandardMaterial({ map: boards, roughness: 0.85 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(center);
  floor.position.y = -9.5;
  floor.receiveShadow = true;
  scene.add(floor);
  scene.fog = new T.Fog(scene.background, span * 3, span * 8);
  function box(parent: T.Group, w: number, h: number, d: number, x: number, y: number, z: number, color: string) {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  function wheel(parent: T.Group, r: number, w: number, x: number, y: number, z: number, color = '#2b3440') {
    const mesh = new T.Mesh(new T.CylinderGeometry(r, r, w, 20), new T.MeshStandardMaterial({ color, roughness: 0.45 }));
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }
  const { steps } = assemblyPlan(cat, pieces, owned);
  const sections = steps.map(({ piece, supports }) => {
    const group = new T.Group();
    scene.add(group);
    for (const path of worldSamples(cat, piece)) {
      function strip(offset: number, w: number, h: number, y: number, color: string, opacity = 1) {
        const mesh = new T.Mesh(
          ribbon(path, level, offset, w, h, y),
          new T.MeshStandardMaterial({
            side: T.DoubleSide,
            color,
            roughness: 0.45,
            transparent: opacity < 1,
            opacity,
            depthWrite: opacity === 1,
          }),
        );
        mesh.castShadow = opacity === 1;
        mesh.receiveShadow = opacity === 1;
        group.add(mesh);
      }
      const color = cat.get(piece.code).color;
      strip(0, tw * 0.8, 6, -8, shade(color, -0.35));
      for (const sign of [-1, 1]) strip(sign * tw * 0.3, tw * 0.13, 7, -2, shade(color, 0.12));
      group.add(sleepers(path, level, tw, color));
      if (options.clearance) strip(0, vehicleWidth, level * clearanceLevels, 4, '#0891b2', 0.17);
    }
    const body = cat.get(piece.code).bodyRect;
    if (body) {
      const frame = new T.Group();
      frame.position.set(piece.x, piece.z * level, piece.y);
      frame.rotation.y = (-piece.rot * Math.PI) / 180;
      group.add(frame);
      const base = cat.get(piece.code).body!.zMin;
      frame.position.y += base * level;
      const h = (body.zMax - base) * level;
      const side = body.tunnel ? Math.max(5, body.h / 2 - body.tunnel) : body.h / 2;
      for (const z of [body.y + side / 2, body.y + body.h - side / 2])
        box(frame, body.w, h, side, body.x + body.w / 2, h / 2 - 9, z, cat.get(piece.code).color);
      box(frame, body.w, 9, body.h, body.x + body.w / 2, h - 12, body.y + body.h / 2, shade(cat.get(piece.code).color, 0.15));
    }
    for (const j of supports) {
      if (j.self) continue;
      const h = j.level * level;
      box(group, tw * 0.65, h, tw * 0.65, j.x, h / 2 - 9, j.y, j.uses ? supportColor(cat, j.uses) : '#ff2d2d');
    }
    return group;
  });
  const stock: T.Group[][] = [];
  let travel = 0,
    elapsed = 0,
    last = performance.now(),
    stopped = false;
  function move() {
    const { trains, collision } = trafficAt(cat, run, options.count, travel, options.opposing && run.end === 'loop', options.faster);
    trains.forEach((parts, i) => {
      const cars = (stock[i] ??= []);
      cars.forEach((car) => (car.visible = false));
      parts.forEach((p, j) => {
        if (!cars[j]) {
          const car = new T.Group();
          const paint = ['#e0a82e', '#2f9e8f', '#cf3f38', '#7a5bc0'][i % 4];
          const vw = vehicleWidth;
          for (const x of [-0.17, 0.17]) for (const side of [-1, 1]) wheel(car, vw * 0.11, vw * 0.08, x * vw, 7, side * vw * 0.3);
          if (j === 0) {
            // a plain little tank engine: frame, boiler, cab, chimney and lamp
            box(car, vw * 0.62, 6, vw * 0.62, 0, 13, 0, '#2b3440');
            const boiler = wheel(car, vw * 0.21, vw * 0.4, vw * 0.09, 28, 0, paint);
            boiler.rotation.set(0, 0, Math.PI / 2);
            box(car, vw * 0.24, 28, vw * 0.54, -vw * 0.19, 30, 0, paint);
            box(car, vw * 0.3, 4, vw * 0.62, -vw * 0.19, 46, 0, '#2b3440');
            box(car, vw * 0.09, 16, vw * 0.09, vw * 0.2, 45, 0, '#2b3440');
            box(car, 4, 7, 7, vw * 0.3, 28, 0, '#fff0b8');
          } else {
            // an open wagon with a load
            box(car, vw * 0.6, 14, vw * 0.6, 0, 19, 0, paint);
            box(car, vw * 0.5, 8, vw * 0.5, 0, 27, 0, '#8a6a4a');
          }
          cars.push(car);
          scene.add(car);
        }
        const car = cars[j];
        car.visible = true;
        car.position.set(p.x, p.z * level, p.y);
        car.rotation.y = -p.yaw;
      });
    });
    if (collision || (travel >= run.length && run.end !== 'loop')) {
      status(collision ?? 'Reached ' + run.end);
      stopped = true;
    }
  }
  let frame = 0;
  function draw(now: number) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    elapsed += dt;
    last = now;
    if (options.mode === 'build') {
      const n = Math.floor(elapsed * 2) + 1;
      sections.forEach((group, i) => (group.visible = i < n));
      stopped = n >= sections.length;
      status(stopped ? 'Assembly complete' : 'Placing piece ' + n + ' of ' + sections.length);
    }
    if (options.mode === 'run') {
      move();
      travel += dt * 180;
    }
    renderer.render(scene, camera);
    if (!stopped && options.mode !== 'idle') frame = requestAnimationFrame(draw);
  }
  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);
  const resize = () => {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const d = span / Math.min(1, camera.aspect * 0.8);
    camera.position.copy(center).add(options.ground ? new T.Vector3(0, 55, d) : new T.Vector3(d * 0.3, d, d * 0.8));
    controls.update();
    renderer.setSize(w, h);
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  draw(last);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    controls.dispose();
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.LineSegments) {
        obj.geometry.dispose();
        if (obj instanceof T.InstancedMesh) obj.dispose();
        for (const mat of [obj.material].flat()) mat.dispose();
      }
    });
    boards.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
