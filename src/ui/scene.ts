import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  assemblyPlan,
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
  scene.background = new T.Color('#ecf3fa');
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
  const light = new T.DirectionalLight(0xffffff, 2);
  light.position.set(3, 7, 4);
  scene.add(light, new T.HemisphereLight(0xffffff, 0xb6c4df, 2));
  const grid = new T.GridHelper(span * 4, 60, 0x90acc3, 0xc4d6e5);
  grid.position.copy(center);
  grid.position.y = -10;
  scene.add(grid);
  function box(parent: T.Group, w: number, h: number, d: number, x: number, y: number, z: number, color: string) {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({ color }));
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const { steps } = assemblyPlan(cat, pieces, owned);
  const sections = steps.map(({ piece, supports }) => {
    const group = new T.Group();
    scene.add(group);
    for (const path of worldSamples(cat, piece)) {
      function strip(offset: number, w: number, h: number, y: number, color: string, opacity = 1) {
        group.add(
          new T.Mesh(
            ribbon(path, level, offset, w, h, y),
            new T.MeshStandardMaterial({ side: T.DoubleSide, color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }),
          ),
        );
      }
      strip(0, tw, 8, -8, cat.get(piece.code).color);
      for (const sign of [-1, 1]) strip(sign * tw * 0.32, 3, 4, 0, '#24344c');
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
        box(frame, body.w, h, side, body.x + body.w / 2, h / 2 - 9, z, '#64748b');
      box(frame, body.w, 9, body.h, body.x + body.w / 2, h - 12, body.y + body.h / 2, '#475569');
    }
    for (const j of supports) {
      if (j.self) continue;
      const h = j.level * level;
      box(group, tw * 0.65, h, tw * 0.65, j.x, h / 2 - 9, j.y, j.uses ? '#ca8a04' : '#dc2626');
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
          const paint = ['#dc2626', '#2563eb', '#16a34a', '#9333ea'][i % 4];
          box(car, vehicleWidth * 0.57, 25, vehicleWidth * 0.7, 0, 18, 0, paint);
          if (j === 0) {
            box(car, vehicleWidth * 0.37, 16, vehicleWidth * 0.6, -5, 38, 0, '#172554');
            box(car, 5, 10, 15, vehicleWidth * 0.3, 20, 0, '#fde047');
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
    const d = (span * 1.35) / Math.min(1, camera.aspect);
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
        for (const mat of [obj.material].flat()) mat.dispose();
      }
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}
