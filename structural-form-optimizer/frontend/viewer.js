import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const COLOR_LOW = new THREE.Color(0x5ec8d8); // accent-2, cool / low
const COLOR_HIGH = new THREE.Color(0xe8a33d); // accent, warm / high
const COLOR_SUPPORT = new THREE.Color(0xe8593d); // support marker

function lerpColor(t) {
  const c = COLOR_LOW.clone();
  c.lerp(COLOR_HIGH, Math.min(Math.max(t, 0), 1));
  return c;
}

export class GridshellViewer {
  constructor(container) {
    this.container = container;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);
    this.camera.position.set(26, 22, 30);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 2, 0);

    this._setupLights();
    this._setupGround();

    this.nodes0 = null;
    this.edges = null;
    this.fixedSet = new Set();
    this.free = [];
    this.zColorRange = [0, 1];

    this.lineGeom = null;
    this.lineMesh = null;
    this.freePointsGeom = null;
    this.freePointsMesh = null;
    this.supportPointsMesh = null;

    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(container);
    this._resize();

    this._raf = requestAnimationFrame(this._tick);
  }

  _tick = () => {
    this._raf = requestAnimationFrame(this._tick);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0x8fa6b8, 0x0c0e12, 1.0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(28, 40, 18);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x5ec8d8, 0.22);
    fill.position.set(-26, 12, -22);
    this.scene.add(fill);
  }

  _setupGround() {
    const grid = new THREE.GridHelper(160, 40, 0x2a2f38, 0x181c22);
    grid.position.y = -0.02;
    this.scene.add(grid);

    const axes = new THREE.AxesHelper(3);
    axes.position.set(-0.02, 0, -0.02);
    this.scene.add(axes);
  }

  _disposeMeshes() {
    for (const mesh of [this.lineMesh, this.freePointsMesh, this.supportPointsMesh]) {
      if (!mesh) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.lineMesh = null;
    this.freePointsMesh = null;
    this.supportPointsMesh = null;
  }

  /** nodes: [[x,y,z], ...] (world space, y-up expected by caller mapping) */
  setGeometry(nodesXYZ, edges, fixed) {
    // Backend uses (x, y-plan, z-up); we remap to three.js Y-up so the shell
    // reads naturally: three.x = x, three.y = z (height), three.z = y (plan depth)
    this.nodes0 = nodesXYZ.map(([x, y, z]) => [x, z, y]);
    this.edges = edges;
    this.fixedSet = new Set(fixed);
    this.free = [];
    for (let i = 0; i < this.nodes0.length; i++) {
      if (!this.fixedSet.has(i)) this.free.push(i);
    }

    let zMax = 0;
    for (const n of this.nodes0) zMax = Math.max(zMax, n[1]);
    this.zColorRange = [0, Math.max(zMax, 0.001)];

    this._disposeMeshes();
    this._buildMeshes(this.nodes0);
    this._frameCamera(this.nodes0);
  }

  _buildMeshes(nodes) {
    // --- edges as LineSegments with vertex colors ---
    const linePositions = new Float32Array(this.edges.length * 2 * 3);
    const lineColors = new Float32Array(this.edges.length * 2 * 3);
    this._writeLineArrays(nodes, linePositions, lineColors);

    this.lineGeom = new THREE.BufferGeometry();
    this.lineGeom.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
    this.lineGeom.setAttribute("color", new THREE.BufferAttribute(lineColors, 3));
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 1 });
    this.lineMesh = new THREE.LineSegments(this.lineGeom, lineMat);
    this.scene.add(this.lineMesh);

    // --- free nodes as small points, colored by height ---
    const freePositions = new Float32Array(this.free.length * 3);
    const freeColors = new Float32Array(this.free.length * 3);
    this._writeFreePointArrays(nodes, freePositions, freeColors);

    this.freePointsGeom = new THREE.BufferGeometry();
    this.freePointsGeom.setAttribute("position", new THREE.BufferAttribute(freePositions, 3));
    this.freePointsGeom.setAttribute("color", new THREE.BufferAttribute(freeColors, 3));
    const freeMat = new THREE.PointsMaterial({ vertexColors: true, size: 0.22, sizeAttenuation: true });
    this.freePointsMesh = new THREE.Points(this.freePointsGeom, freeMat);
    this.scene.add(this.freePointsMesh);

    // --- fixed/support nodes: static, drawn once ---
    const supArr = fixedArrayFrom(this.fixedSet, nodes);
    const supGeom = new THREE.BufferGeometry();
    supGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(supArr), 3));
    const supMat = new THREE.PointsMaterial({ color: COLOR_SUPPORT, size: 0.34, sizeAttenuation: true });
    this.supportPointsMesh = new THREE.Points(supGeom, supMat);
    this.scene.add(this.supportPointsMesh);
  }

  _writeLineArrays(nodes, positions, colors) {
    const [zMin, zMax] = this.zColorRange;
    for (let e = 0; e < this.edges.length; e++) {
      const [a, b] = this.edges[e];
      const pa = nodes[a];
      const pb = nodes[b];
      const base = e * 6;
      positions[base] = pa[0];
      positions[base + 1] = pa[1];
      positions[base + 2] = pa[2];
      positions[base + 3] = pb[0];
      positions[base + 4] = pb[1];
      positions[base + 5] = pb[2];

      const ca = lerpColor((pa[1] - zMin) / (zMax - zMin));
      const cb = lerpColor((pb[1] - zMin) / (zMax - zMin));
      colors[base] = ca.r;
      colors[base + 1] = ca.g;
      colors[base + 2] = ca.b;
      colors[base + 3] = cb.r;
      colors[base + 4] = cb.g;
      colors[base + 5] = cb.b;
    }
  }

  _writeFreePointArrays(nodes, positions, colors) {
    const [zMin, zMax] = this.zColorRange;
    for (let k = 0; k < this.free.length; k++) {
      const p = nodes[this.free[k]];
      positions[k * 3] = p[0];
      positions[k * 3 + 1] = p[1];
      positions[k * 3 + 2] = p[2];
      const c = lerpColor((p[1] - zMin) / (zMax - zMin));
      colors[k * 3] = c.r;
      colors[k * 3 + 1] = c.g;
      colors[k * 3 + 2] = c.b;
    }
  }

  /** zFree: array aligned 1:1 with this.free (heights only) */
  updateZ(zFree) {
    if (!this.nodes0) return;
    const nodes = this.nodes0.map((p) => [p[0], p[1], p[2]]);
    for (let k = 0; k < this.free.length; k++) {
      nodes[this.free[k]][1] = zFree[k];
    }

    const posAttr = this.lineGeom.attributes.position;
    const colAttr = this.lineGeom.attributes.color;
    this._writeLineArrays(nodes, posAttr.array, colAttr.array);
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;

    const fPosAttr = this.freePointsGeom.attributes.position;
    const fColAttr = this.freePointsGeom.attributes.color;
    this._writeFreePointArrays(nodes, fPosAttr.array, fColAttr.array);
    fPosAttr.needsUpdate = true;
    fColAttr.needsUpdate = true;
  }

  _frameCamera(nodes) {
    let maxR = 1;
    for (const [x, y, z] of nodes) {
      maxR = Math.max(maxR, Math.hypot(x, z));
    }
    const dist = maxR * 1.6 + 6;
    this.camera.position.set(dist * 0.75, dist * 0.62, dist * 0.85);
    this.controls.target.set(0, 1.5, 0);
    this.camera.lookAt(this.controls.target);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._resizeObserver.disconnect();
    this._disposeMeshes();
    this.renderer.dispose();
  }
}

function fixedArrayFrom(fixedSet, nodes) {
  const out = [];
  fixedSet.forEach((i) => {
    const p = nodes[i];
    out.push(p[0], p[1], p[2]);
  });
  return out;
}
