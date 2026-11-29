/**
 * 管道 3D 模拟器 — Three.js 3D 查看器与弯制模式渲染模块
 * 特性：
 * - Z-up 工程坐标系（XY 为水平面，Z 垂直向上）
 * - 流畅 OrbitControls（桌面旋转/缩放/平移 + 移动端单指旋转/双指捏合缩放与平移）
 * - 圆柱管段 + 球形弯头过渡 + 三通金属环 + 可调管径
 * - 虚线辅助三角形（红 X / 绿 Y / 橙 XY投影闭合 / 蓝 Z高程）及长度/角度 3D Sprite 标注
 * - 弯制模式：点击管段多选绿色高亮、水平放置按工作台坐标重算辅助线与角度、三段连续双平面（红/蓝）与二面角标注
 */

import * as THREE from '../vendor/three.module.min.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import {
  DEFAULT_PIPE_DIAMETER,
  MAIN_PIPE_COLOR,
  normalizePipeColor,
  formatNum,
  formatMm,
  applyMatrix4ToPoint,
  transformNetworkWithMatrix4,
  transformBendingPlanesData,
} from './geometry.js';

const SELECTED_COLOR = 0x22c55e;
const SELECTED_EMISSIVE = 0x15803d;
const FLIP_SELECTED_COLOR = 0xfb923c;
const FLIP_SELECTED_EMISSIVE = 0xc2410c;

export class PipeViewer3D {
  constructor(container, options = {}) {
    this.container = container;
    this.onSelectionChange = options.onSelectionChange || (() => {});
    this.onSegmentHover = options.onSegmentHover || (() => {});
    this.onEraserChange = options.onEraserChange || (() => {});

    this.displayOptions = {
      showPipeLength: true,
      showPipeAngle: true,
      showAxes: true,
      showGuides: true,
      showGuideLength: true,
      showGuideAngle: true,
      showPointLabels: false,
      pipeDiameter: DEFAULT_PIPE_DIAMETER,
      labelScale: 0.5,
      pipeColor: MAIN_PIPE_COLOR,
    };

    this.baseNetwork = null;
    this.network = null;
    this.poseElements = null;
    this.bendingMode = false;
    this.flipMode = false;
    this.eraserMode = false;
    this.erasedLabels = new Set();
    this.selectionColor = SELECTED_COLOR;
    this.selectionEmissive = SELECTED_EMISSIVE;
    this.selectedSegmentIds = [];
    this.highlightedPoint = null;
    this.basePlanesData = null;
    this.planesData = null;
    this.planesVisible = true;
    this.hasCustomPose = false;

    // 供每帧恒定屏幕尺寸缩放的 3D Sprite 列表
    this.dynamicSprites = [];
    this.segmentMeshes = [];
    this.segmentMeshMap = new Map();
    this.segmentProxyMeshes = [];
    this.pickProxyRadius = 40;
    this._lastJointRadius = DEFAULT_PIPE_DIAMETER * 0.53;

    this._pointerDownPos = null;
    this._raycaster = new THREE.Raycaster();
    this._pointerNDC = new THREE.Vector2();
    this._camDir = new THREE.Vector3();
    this._tmpVec = new THREE.Vector3();
    this._disposed = false;
    this._rafId = null;
    this._needsRender = true;
    this._rebuildPending = false;

    this._initScene();
    this._initLights();
    this._initEnvironment();
    this._initEvents();
    this._animate();
  }

  invalidate() {
    this._needsRender = true;
  }

  _scheduleRebuild() {
    this._rebuildPending = true;
    this.invalidate();
  }

  _initScene() {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);

    this.scene = new THREE.Scene();
    this.scene.background = null; // 透出 CSS 渐变背景

    // 工程 Z-up 坐标系（默认按 mm 尺度初始化，加载模型后按包围盒自适应）
    this.camera = new THREE.PerspectiveCamera(45, width / height, 1, 200000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(6000, -6000, 4500);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.1;
    this.controls.panSpeed = 0.9;
    this.controls.screenSpacePanning = true;
    this.controls.maxDistance = 100000;
    this.controls.minDistance = 50;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // 模型根节点（保持单位阵；弯制模式水平放置时改为按工作台坐标重算管网与辅助线/角度）
    this.modelRoot = new THREE.Group();
    this.modelRoot.matrixAutoUpdate = false;
    this.modelRoot.matrix.identity();
    this.scene.add(this.modelRoot);

    this.pipeGroup = new THREE.Group();
    this.pickProxyGroup = new THREE.Group();
    this.guideGroup = new THREE.Group();
    this.labelGroup = new THREE.Group();
    this.planesGroup = new THREE.Group();
    this.highlightGroup = new THREE.Group();

    this.modelRoot.add(this.pipeGroup);
    this.modelRoot.add(this.pickProxyGroup);
    this.modelRoot.add(this.guideGroup);
    this.modelRoot.add(this.labelGroup);
    this.modelRoot.add(this.planesGroup);
    this.modelRoot.add(this.highlightGroup);
  }

  _initLights() {
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 0.95);
    hemi.position.set(0, 0, 30);
    this.scene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 1.15);
    dir1.position.set(18, -16, 28);
    this.scene.add(dir1);

    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.55);
    dir2.position.set(-20, 18, 12);
    this.scene.add(dir2);

    const rim = new THREE.DirectionalLight(0xfef08a, 0.25);
    rim.position.set(0, 22, -14);
    this.scene.add(rim);
  }

  _initEnvironment() {
    this.envGroup = new THREE.Group();
    this.scene.add(this.envGroup);
    this.axisGroup = new THREE.Group();
    this.scene.add(this.axisGroup);
    this._rebuildEnvironment(5000);
  }

  /**
   * 按目标网格覆盖范围自动取整网格步长（1 / 2 / 5 × 10^n，常规 mm 模型取 500 mm）
   */
  _chooseGridStep(targetSize) {
    const rawStep = targetSize / 20;
    const exp = Math.floor(Math.log10(Math.max(rawStep, 1e-4)));
    const pow = 10 ** exp;
    const norm = rawStep / pow;
    let nice;
    if (norm <= 1.2) nice = 1;
    else if (norm <= 2.4) nice = 2;
    else if (norm <= 6.5) nice = 5;
    else nice = 10;
    return nice * pow;
  }

  _updateCameraBounds(modelRadius, fitDist = 0) {
    const r = Math.max(modelRadius || 2500, 1);
    const minMaxDist = Math.max(600, r * 18, fitDist * 2.5, fitDist * 1.15);
    this.camera.near = Math.max(0.05, Math.min(r * 0.002, fitDist > 0 ? fitDist * 0.001 : r * 0.002));
    this.camera.far = Math.max(2000, r * 60, minMaxDist * 3);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = Math.max(0.4, Math.min(r * 0.04, 50));
    this.controls.maxDistance = minMaxDist;
  }

  _rebuildEnvironment(maxExtent) {
    this._clearGroup(this.envGroup);
    this._clearGroup(this.axisGroup);

    // 常规 mm 模型至少覆盖 10000 mm（步长 500 mm）；若导入极小尺度旧模型则按实际尺度自适应
    const ext = Math.max(maxExtent || 0, 0);
    const minTargetSize = ext > 0 && ext < 50 ? 12 : 10000;
    const targetSize = Math.max(minTargetSize, ext * 2.4);
    const step = this._chooseGridStep(targetSize);
    let divisions = Math.max(10, Math.ceil(targetSize / step));
    if (divisions % 2 !== 0) divisions += 1; // 保证原点落在网格交点上
    const size = divisions * step;

    // XY 水平网格（GridHelper 默认在 XZ 平面，绕 X 旋转 90° 到 XY 平面）
    const grid = new THREE.GridHelper(size, divisions, 0x334155, 0x1e293b);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -Math.max(0.004, step * 0.002);
    grid.material.transparent = true;
    grid.material.opacity = 0.72;
    this.envGroup.add(grid);

    // 坐标轴（红 X、绿 Y、蓝 Z），长度与箭头按模型/网格尺度自适应
    const axisLen = Math.max(step * 3, Math.min(size * 0.4, (ext || step * 4) * 0.85));
    this._addAxisLine(new THREE.Vector3(0, 0, 0), new THREE.Vector3(axisLen, 0, 0), 0xef4444, 'X', axisLen);
    this._addAxisLine(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, axisLen, 0), 0x22c55e, 'Y', axisLen);
    this._addAxisLine(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, axisLen), 0x3b82f6, 'Z', axisLen);
  }

  _addAxisLine(start, end, colorHex, axisName, axisLen) {
    const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
    const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.85 });
    const line = new THREE.Line(geo, mat);
    this.axisGroup.add(line);

    // 轴端小圆锥箭头（随轴长自适应）
    const dir = new THREE.Vector3().subVectors(end, start).normalize();
    const coneRadius = Math.max(0.11, axisLen * 0.022);
    const coneHeight = Math.max(0.34, axisLen * 0.07);
    const arrowGeo = new THREE.ConeGeometry(coneRadius, coneHeight, 12);
    const arrowMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const cone = new THREE.Mesh(arrowGeo, arrowMat);
    cone.position.copy(end);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.axisGroup.add(cone);

    // 轴标签（参与恒定屏幕尺寸缩放）
    const labelPos = end.clone().addScaledVector(dir, coneHeight * 1.35);
    const hexStr = `#${colorHex.toString(16).padStart(6, '0')}`;
    const sprite = this._createTextSprite(axisName, {
      borderColor: hexStr,
      textColor: hexStr,
      bgColor: 'rgba(11, 17, 32, 0.90)',
      fontSize: 15,
      isStaticEnv: true,
      labelKind: 'axis',
    });
    sprite.position.copy(labelPos);
    this.axisGroup.add(sprite);
  }

  _initEvents() {
    this._resizeObserver = new ResizeObserver(() => this._handleResize());
    this._resizeObserver.observe(this.container);

    this._onWindowResize = () => this._handleResize();
    window.addEventListener('resize', this._onWindowResize);

    this._onControlsChange = () => this.invalidate();
    this.controls.addEventListener('change', this._onControlsChange);

    const dom = this.renderer.domElement;
    this._onPointerDown = (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY, time: performance.now() };
    };

    this._onPointerUp = (e) => {
      if (!this._pointerDownPos) return;
      const dx = e.clientX - this._pointerDownPos.x;
      const dy = e.clientY - this._pointerDownPos.y;
      const dist = Math.hypot(dx, dy);
      this._pointerDownPos = null;
      if (dist > 12) return; // 拖动视角不触发点击选中或擦除（阈值放宽至 ≤12px 适配移动端触控）

      // 橡皮擦模式（不依赖弯制/翻转模式）：优先对可见且带 labelKey 的标注做 raycast
      if (this.eraserMode && this._eraseLabelAt(e.clientX, e.clientY)) {
        return;
      }

      if (!this.bendingMode && !this.flipMode) return;
      this._pickSegmentAt(e.clientX, e.clientY);
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointerup', this._onPointerUp);
  }

  _handleResize() {
    if (this._disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    const fitParams = this._computeFitParams();
    this._updateCameraBounds(fitParams.radius, fitParams.distance);
    this.invalidate();
  }

  _eraseLabelAt(clientX, clientY) {
    const candidates = [];
    for (const child of this.labelGroup.children) {
      if (child.isSprite && child.visible && child.userData?.labelKey) {
        candidates.push(child);
      }
    }
    if (this.planesGroup.visible) {
      for (const child of this.planesGroup.children) {
        if (child.isSprite && child.visible && child.userData?.labelKey) {
          candidates.push(child);
        }
      }
    }
    if (candidates.length === 0) return false;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this._pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.modelRoot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._pointerNDC, this.camera);

    const hits = this._raycaster.intersectObjects(candidates, false);
    if (hits.length === 0) return false;

    const hitSprite = hits[0].object;
    const key = hitSprite.userData?.labelKey;
    if (!key) return false;

    this.erasedLabels.add(key);
    hitSprite.visible = false;
    this.invalidate();
    this.onEraserChange(this.erasedLabels.size);
    return true;
  }

  _pickSegmentAt(clientX, clientY) {
    if (this.segmentProxyMeshes.length === 0 && this.segmentMeshes.length === 0) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this._pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.modelRoot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    this._raycaster.setFromCamera(this._pointerNDC, this.camera);

    // 弯制模式优先检测不可见拾取代理圆柱，再回退真实管道网格
    let hits = this._raycaster.intersectObjects(this.segmentProxyMeshes, false);
    if (hits.length === 0) {
      hits = this._raycaster.intersectObjects(this.segmentMeshes, false);
    }
    if (hits.length === 0) return;

    const hitData = hits[0].object.userData || {};
    const segId = hitData.segmentId;
    if (!segId) return;

    const idx = this.selectedSegmentIds.indexOf(segId);
    if (idx >= 0) {
      this.selectedSegmentIds.splice(idx, 1);
    } else {
      if (this.flipMode && this.selectedSegmentIds.length >= 2) {
        this.selectedSegmentIds.shift();
      }
      this.selectedSegmentIds.push(segId);
    }

    this._refreshSegmentHighlightMaterials();
    this.onSelectionChange([...this.selectedSegmentIds]);
  }

  // ==================== 外部 API ====================

  _buildEffectiveNetwork(baseNetwork) {
    if (!baseNetwork) return null;
    if (!this.poseElements) return baseNetwork;
    return transformNetworkWithMatrix4(baseNetwork, this.poseElements, {
      mainPipeColor: this.displayOptions.pipeColor,
    });
  }

  _buildEffectivePlanesData(basePlanesData) {
    if (!basePlanesData) return null;
    if (!this.poseElements) return basePlanesData;
    return transformBendingPlanesData(basePlanesData, this.poseElements);
  }

  setNetwork(network, { autoFit = false } = {}) {
    this.baseNetwork = network || null;
    this.network = this.poseElements && this.baseNetwork
      ? this._buildEffectiveNetwork(this.baseNetwork)
      : this.baseNetwork;

    // 清除已不存在的选中段 ID（对有效 network 生效）
    const validIds = new Set((this.network?.segments || []).map((s) => s.id));
    this.selectedSegmentIds = this.selectedSegmentIds.filter((id) => validIds.has(id));

    if (this.network?.bounds) {
      const maxExtent = Math.max(
        Math.abs(this.network.bounds.min.x),
        Math.abs(this.network.bounds.max.x),
        Math.abs(this.network.bounds.min.y),
        Math.abs(this.network.bounds.max.y),
        Math.abs(this.network.bounds.max.z),
        this.network.bounds.radius
      );
      this._rebuildEnvironment(maxExtent);
    } else {
      this._rebuildEnvironment(5000);
    }

    const fitParams = this._computeFitParams();
    this._updateCameraBounds(fitParams.radius, fitParams.distance);
    this._rebuildSceneObjects();

    if (autoFit) {
      this.fitAll('iso');
    } else {
      this._updateSpriteScales();
      this.invalidate();
    }
  }

  setDisplayOptions(partial) {
    const keys = Object.keys(partial || {});
    const next = { ...(partial || {}) };
    if (next.labelScale !== undefined) {
      next.labelScale = THREE.MathUtils.clamp(Number(next.labelScale) || 0.5, 0.1, 0.5);
    }
    if (next.pipeColor !== undefined) {
      next.pipeColor = normalizePipeColor(next.pipeColor, MAIN_PIPE_COLOR);
    }
    Object.assign(this.displayOptions, next);
    if (this.axisGroup) {
      this.axisGroup.visible = this.displayOptions.showAxes !== false;
    }
    if (keys.length === 1 && keys[0] === 'labelScale') {
      this._updateSpriteScales();
      this.invalidate();
      return;
    }
    if (keys.length === 1 && keys[0] === 'showAxes') {
      this.invalidate();
      return;
    }
    if (next.pipeColor !== undefined && this.poseElements && this.baseNetwork) {
      this.network = this._buildEffectiveNetwork(this.baseNetwork);
    }
    this._scheduleRebuild();
  }

  setPipeColor(color) {
    this.setDisplayOptions({ pipeColor: color });
  }

  setLabelScale(scale) {
    const clamped = THREE.MathUtils.clamp(Number(scale) || 0.5, 0.1, 0.5);
    this.displayOptions.labelScale = clamped;
    this._updateSpriteScales();
    this.invalidate();
  }

  setBendingMode(enabled) {
    this.bendingMode = Boolean(enabled);
    if (this.bendingMode) {
      this.selectionColor = SELECTED_COLOR;
      this.selectionEmissive = SELECTED_EMISSIVE;
    }
    this.container.classList.toggle('bending-cursor', this.bendingMode || this.flipMode);
    if (!this.bendingMode) {
      this.clearBendingSelection();
      this.clearBendingPlanes();
      this.resetPose();
    } else {
      this._refreshSegmentHighlightMaterials();
    }
    this.invalidate();
  }

  setFlipMode(enabled) {
    this.flipMode = Boolean(enabled);
    if (this.flipMode) {
      this.selectionColor = FLIP_SELECTED_COLOR;
      this.selectionEmissive = FLIP_SELECTED_EMISSIVE;
    }
    this.container.classList.toggle('bending-cursor', this.bendingMode || this.flipMode);
    if (!this.flipMode) {
      this.clearBendingSelection();
    } else {
      this._refreshSegmentHighlightMaterials();
    }
    this.invalidate();
  }

  setEraserMode(enabled) {
    this.eraserMode = Boolean(enabled);
    this.container.classList.toggle('eraser-cursor', this.eraserMode);
    this.invalidate();
  }

  clearErasedLabels() {
    this.erasedLabels.clear();
    for (const child of this.labelGroup.children) {
      if (child.isSprite) {
        child.visible = true;
      }
    }
    for (const child of this.planesGroup.children) {
      if (child.isSprite && child.userData?.labelKey) {
        child.visible = true;
      }
    }
    this._updateSpriteScales();
    this.invalidate();
    this.onEraserChange(0);
  }

  clearBendingSelection() {
    this.selectedSegmentIds = [];
    this._refreshSegmentHighlightMaterials();
    this.invalidate();
    this.onSelectionChange([]);
  }

  applyPoseMatrix(matrix4Elements, { viewPreset = 'top' } = {}) {
    if (!matrix4Elements || matrix4Elements.length < 16) return;
    this.poseElements = Array.from(matrix4Elements);
    // modelRoot 保持单位阵，改为在工作台坐标系下重算点集、辅助线、角度与弯制平面
    this.modelRoot.matrix.identity();
    this.modelRoot.matrixWorldNeedsUpdate = true;
    this.modelRoot.updateMatrixWorld(true);
    this.hasCustomPose = true;

    this.network = this._buildEffectiveNetwork(this.baseNetwork);
    this.planesData = this._buildEffectivePlanesData(this.basePlanesData);

    const fitParams = this._computeFitParams();
    this._updateCameraBounds(fitParams.radius, fitParams.distance);
    this._rebuildSceneObjects();

    if (viewPreset) {
      this.setPresetView(viewPreset);
    } else {
      this.invalidate();
    }
  }

  resetPose() {
    this.poseElements = null;
    this.modelRoot.matrix.identity();
    this.modelRoot.matrixWorldNeedsUpdate = true;
    this.modelRoot.updateMatrixWorld(true);
    this.hasCustomPose = false;

    this.network = this.baseNetwork;
    this.planesData = this.basePlanesData;

    const fitParams = this._computeFitParams();
    this._updateCameraBounds(fitParams.radius, fitParams.distance);
    this._rebuildSceneObjects();
    this.invalidate();
  }

  setBendingPlanes(planesData) {
    this.basePlanesData = planesData || null;
    this.planesData = this._buildEffectivePlanesData(this.basePlanesData);
    this.planesVisible = true;
    this._rebuildBendingPlanes();
    this.invalidate();
  }

  setPlanesVisible(visible) {
    this.planesVisible = Boolean(visible);
    this.planesGroup.visible = this.planesVisible;
    this.invalidate();
  }

  clearBendingPlanes() {
    this.basePlanesData = null;
    this.planesData = null;
    this.planesVisible = true;
    this._clearGroup(this.planesGroup);
    this.invalidate();
  }

  highlightPoint(pt) {
    this.highlightedPoint = pt || null;
    this._rebuildPointHighlight();
    this.invalidate();
  }

  _computeFitParams() {
    const center = new THREE.Vector3(0, 0, 0);
    let radius = 2500;

    if (this.network?.bounds) {
      const b = this.network.bounds;
      center.set(b.center.x, b.center.y, b.center.z);
      if (this.network.points.length <= 1) {
        radius = Math.max((this.displayOptions.pipeDiameter || DEFAULT_PIPE_DIAMETER) * 15, 1500);
      } else {
        radius = Math.max(b.radius, 1);
      }
    }

    const width = Math.max(this.container?.clientWidth || 1, 1);
    const height = Math.max(this.container?.clientHeight || 1, 1);
    const aspect = width / height;

    const halfVFov = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const halfHFov = Math.atan(Math.tan(halfVFov) * aspect);
    // 竖屏 aspect < 1 时水平视角更窄，取 min(垂直半角, 水平半角) 约束确保全屏容纳包围球
    const limitingHalfFov = Math.min(halfVFov, halfHFov);
    const minFitDist = radius / Math.sin(Math.max(limitingHalfFov, 1e-4));
    const distance = minFitDist * 1.12;

    return {
      center,
      radius,
      aspect,
      halfVFov,
      halfHFov,
      limitingHalfFov,
      minFitDist,
      distance,
    };
  }

  /**
   * 按包围球 + 相机 fov + 画布宽高比（竖屏取水平 fov 约束）自适应全屏容纳整个模型
   */
  fitAll(preset = 'iso') {
    const width = Math.max(this.container?.clientWidth || 1, 1);
    const height = Math.max(this.container?.clientHeight || 1, 1);
    this.camera.aspect = width / height;

    const params = this._computeFitParams();
    this._updateCameraBounds(params.radius, params.distance);

    const viewDir = new THREE.Vector3();
    switch (preset) {
      case 'top': // XY 俯视（Z 轴朝向屏幕外）
        viewDir.set(0, -1e-4, 1).normalize();
        break;
      case 'front': // XZ 前视（从 -Y 看向 +Y）
        viewDir.set(0, -1, 0);
        break;
      case 'right': // YZ 右视（从 +X 看向 -X）
        viewDir.set(1, 0, 0);
        break;
      case 'iso':
      default:
        viewDir.set(0.72, -0.78, 0.56).normalize();
        break;
    }

    this.controls.target.copy(params.center);
    this.camera.position.copy(params.center).addScaledVector(viewDir, params.distance);
    this.camera.lookAt(params.center);
    this.camera.updateMatrixWorld();
    this.controls.update();
    this._updateSpriteScales();
    this.invalidate();

    return {
      center: params.center.clone(),
      radius: params.radius,
      minFitDist: params.minFitDist,
      distance: params.distance,
      maxDistance: this.controls.maxDistance,
    };
  }

  resetView() {
    return this.fitAll('iso');
  }

  setPresetView(preset = 'iso') {
    return this.fitAll(preset);
  }

  // ==================== 场景对象构建 ====================

  _rebuildSceneObjects() {
    this._rebuildPending = false;
    this._clearGroup(this.pipeGroup);
    this._clearGroup(this.pickProxyGroup);
    this._clearGroup(this.guideGroup);
    this._clearGroup(this.labelGroup);
    this.segmentMeshes = [];
    this.segmentMeshMap.clear();
    this.segmentProxyMeshes = [];

    const net = this.network;
    if (!net) {
      this.invalidate();
      return;
    }

    // 管径单位与坐标同为 mm，圆柱半径 = 管径 / 2
    const pipeDiameter = Math.max(0.5, Number(this.displayOptions.pipeDiameter) || DEFAULT_PIPE_DIAMETER);
    const radius = pipeDiameter / 2;
    const scaleHint = net.bounds ? Math.max(net.bounds.radius, 2) : 2500;
    const dashSize = Math.max(0.08, scaleHint * 0.03);
    const gapSize = dashSize * 0.6;

    // 节点球半径按管径比例并设温和下限，确保 2mm 极细管径时节点依然可辨
    const avgSegLen = net.segments.length > 0 ? net.totalLength / net.segments.length : 0;
    const jointRadius = Math.max(pipeDiameter * 0.53, avgSegLen * 0.004);
    const teeRadius = Math.max(jointRadius * 1.25, pipeDiameter * 0.66);
    this._lastJointRadius = jointRadius;
    const visualRefRadius = Math.max(radius, jointRadius);

    // 弯制模式不可见拾取代理圆柱半径 = clamp(模型包围半径 * 0.02, 40, 300) mm
    const boundsRadius = net.bounds ? net.bounds.radius : 2500;
    const pickProxyRadius = THREE.MathUtils.clamp(boundsRadius * 0.02, 40, 300);
    this.pickProxyRadius = pickProxyRadius;

    // 主管道自定义颜色（三通分支保持原有区分色不变）
    const mainPipeColor = normalizePipeColor(this.displayOptions.pipeColor, MAIN_PIPE_COLOR);
    const mainThreeColor = new THREE.Color(mainPipeColor);
    const mainEndpointThreeColor = mainThreeColor.clone().lerp(new THREE.Color(0xffffff), 0.25);

    // 1. 绘制管道圆柱段 + 同轴不可见拾取代理
    const upVec = new THREE.Vector3(0, 1, 0);
    net.segments.forEach((seg, segIndex) => {
      const pStart = new THREE.Vector3(seg.start.x, seg.start.y, seg.start.z);
      const pEnd = new THREE.Vector3(seg.end.x, seg.end.y, seg.end.z);
      const dir = new THREE.Vector3().subVectors(pEnd, pStart);
      const len = dir.length();
      if (len < 1e-5) return;
      const dirNorm = dir.clone().normalize();

      const isMainSeg = !seg.branchId || seg.branchId <= 0;
      const segColor = isMainSeg ? mainPipeColor : seg.color;
      const geo = new THREE.CylinderGeometry(radius, radius, len, 24, 1, false);
      const baseColor = new THREE.Color(segColor);
      const isSelected = this.selectedSegmentIds.includes(seg.id);

      const mat = new THREE.MeshStandardMaterial({
        color: isSelected ? this.selectionColor : baseColor,
        emissive: isSelected ? this.selectionEmissive : 0x000000,
        emissiveIntensity: isSelected ? 0.55 : 0,
        roughness: 0.34,
        metalness: 0.38,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pStart).add(pEnd).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(upVec, dirNorm);
      mesh.userData = {
        segmentId: seg.id,
        segmentIndex: segIndex,
        baseColor: segColor,
      };

      this.pipeGroup.add(mesh);
      this.segmentMeshes.push(mesh);
      this.segmentMeshMap.set(seg.id, mesh);

      // 不可见拾取代理圆柱（完全不写入颜色/深度缓冲，仅供弯制模式射线拾取）
      const proxyGeo = new THREE.CylinderGeometry(pickProxyRadius, pickProxyRadius, len, 16, 1, false);
      const proxyMat = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        transparent: true,
        opacity: 0,
      });
      const proxyMesh = new THREE.Mesh(proxyGeo, proxyMat);
      proxyMesh.position.copy(mesh.position);
      proxyMesh.quaternion.copy(mesh.quaternion);
      proxyMesh.userData = {
        segmentId: seg.id,
        segmentIndex: segIndex,
        isPickProxy: true,
        pickProxyRadius,
      };
      this.pickProxyGroup.add(proxyMesh);
      this.segmentProxyMeshes.push(proxyMesh);

      // 管道段长标注（位于管段中点上方）
      if (this.displayOptions.showPipeLength) {
        const lenSprite = this._createTextSprite(formatMm(seg.length), {
          borderColor: segColor,
          textColor: '#f8fafc',
          bgColor: 'rgba(15, 23, 42, 0.92)',
          fontSize: 16,
          labelKind: 'pipeLength',
          labelKey: `pipeLength:${seg.id}`,
        });
        lenSprite.position.set(
          seg.midpoint.x,
          seg.midpoint.y,
          seg.midpoint.z + visualRefRadius * 2.0
        );
        this.labelGroup.add(lenSprite);
      }

      // 虚线辅助三角形、辅助线长、辅助线角（仅斜管/爬坡段）
      if (this.displayOptions.showGuides && seg.guides) {
        seg.guides.lines.forEach((gl, lineIdx) => {
          let gStart;
          let gEnd;
          let gMid;
          if (gl.isAxial && gl.offsetDir && gl.baseStart && gl.baseEnd) {
            const axialOffset = Math.max(pipeDiameter, seg.length * 0.02);
            gStart = new THREE.Vector3(
              gl.baseStart.x + gl.offsetDir.x * axialOffset,
              gl.baseStart.y + gl.offsetDir.y * axialOffset,
              gl.baseStart.z + gl.offsetDir.z * axialOffset
            );
            gEnd = new THREE.Vector3(
              gl.baseEnd.x + gl.offsetDir.x * axialOffset,
              gl.baseEnd.y + gl.offsetDir.y * axialOffset,
              gl.baseEnd.z + gl.offsetDir.z * axialOffset
            );
            gMid = gStart.clone().add(gEnd).multiplyScalar(0.5);
          } else {
            gStart = new THREE.Vector3(gl.start.x, gl.start.y, gl.start.z);
            gEnd = new THREE.Vector3(gl.end.x, gl.end.y, gl.end.z);
            gMid = new THREE.Vector3(gl.midpoint.x, gl.midpoint.y, gl.midpoint.z);
          }

          const lineGeo = new THREE.BufferGeometry().setFromPoints([gStart, gEnd]);
          const lineMat = new THREE.LineDashedMaterial({
            color: gl.color,
            dashSize,
            gapSize,
            transparent: true,
            opacity: 0.92,
          });
          const dashedLine = new THREE.Line(lineGeo, lineMat);
          dashedLine.computeLineDistances();
          dashedLine.userData = {
            kind: gl.kind,
            isAxial: Boolean(gl.isAxial),
            segmentId: seg.id,
          };
          this.guideGroup.add(dashedLine);

          if (this.displayOptions.showGuideLength) {
            const gSprite = this._createTextSprite(gl.label, {
              borderColor: gl.color,
              textColor: gl.color,
              bgColor: 'rgba(11, 17, 32, 0.90)',
              fontSize: 16,
              labelKind: 'guideLength',
              labelKey: `guideLength:${seg.id}:${lineIdx}`,
            });
            if (gl.isAxial && gl.offsetDir) {
              const extraShift = Math.max(pipeDiameter * 0.5, seg.length * 0.01);
              gSprite.position.set(
                gMid.x + gl.offsetDir.x * extraShift,
                gMid.y + gl.offsetDir.y * extraShift,
                gMid.z + gl.offsetDir.z * extraShift
              );
            } else {
              gSprite.position.set(gMid.x, gMid.y, gMid.z + Math.max(0.08, visualRefRadius * 0.35));
            }
            this.labelGroup.add(gSprite);
          }
        });

        if (this.displayOptions.showGuideAngle) {
          seg.guides.angles.forEach((ga, angleIdx) => {
            this._addAngleArc(this.guideGroup, ga.vertex, ga.dir1, ga.dir2, ga.arcRadius, ga.color, 0.85);
            const aSprite = this._createTextSprite(ga.label, {
              borderColor: ga.color,
              textColor: '#fef3c7',
              bgColor: 'rgba(11, 17, 32, 0.88)',
              fontSize: 15.5,
              labelKind: 'guideAngle',
              labelKey: `guideAngle:${seg.id}:${angleIdx}`,
            });
            aSprite.position.set(ga.position.x, ga.position.y, ga.position.z);
            this.labelGroup.add(aSprite);
          });
        }
      }
    });

    // 2. 绘制节点球 / 弯头过渡 / 三通接头环
    const jointGeo = new THREE.SphereGeometry(jointRadius, 20, 16);
    const teeRingGeo = new THREE.SphereGeometry(teeRadius, 22, 18);

    // 主管道节点
    net.mainPoints.forEach((pt, idx) => {
      const isTee = net.teeMainIndices.has(idx);
      const isSingleOrEndpoint = idx === 0 || idx === net.mainPoints.length - 1;
      const mat = new THREE.MeshStandardMaterial({
        color: isTee ? 0xfbbf24 : (isSingleOrEndpoint ? mainEndpointThreeColor.clone() : mainThreeColor.clone()),
        roughness: isTee ? 0.25 : 0.35,
        metalness: isTee ? 0.65 : 0.4,
      });
      const sphere = new THREE.Mesh(isTee ? teeRingGeo.clone() : jointGeo.clone(), mat);
      sphere.position.set(pt.x, pt.y, pt.z);
      sphere.userData = {
        nodeKind: isTee ? 'tee' : 'main',
        mainIndex: idx,
      };
      this.pipeGroup.add(sphere);

      if (this.displayOptions.showPointLabels || net.mainPoints.length === 1) {
        const pSprite = this._createTextSprite(isTee ? `主#${idx}(三通)` : `主#${idx}`, {
          borderColor: isTee ? '#fbbf24' : mainPipeColor,
          textColor: '#f8fafc',
          bgColor: 'rgba(15, 23, 42, 0.92)',
          fontSize: 14.5,
          labelKind: 'pointLabel',
        });
        pSprite.position.set(pt.x, pt.y, pt.z + visualRefRadius * 2.3);
        this.labelGroup.add(pSprite);
      }
    });

    // 分支节点
    for (const branch of net.branches) {
      branch.points.forEach((pt, bIdx) => {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(branch.color),
          roughness: 0.35,
          metalness: 0.4,
        });
        const sphere = new THREE.Mesh(jointGeo.clone(), mat);
        sphere.position.set(pt.x, pt.y, pt.z);
        sphere.userData = {
          nodeKind: 'branch',
          branchId: branch.branchId,
          branchLocalIndex: bIdx,
        };
        this.pipeGroup.add(sphere);

        if (this.displayOptions.showPointLabels) {
          const pSprite = this._createTextSprite(`B${branch.branchId}#${bIdx}`, {
            borderColor: branch.color,
            textColor: '#f8fafc',
            bgColor: 'rgba(15, 23, 42, 0.92)',
            fontSize: 14,
            labelKind: 'pointLabel',
          });
          pSprite.position.set(pt.x, pt.y, pt.z + visualRefRadius * 2.3);
          this.labelGroup.add(pSprite);
        }
      });
    }

    jointGeo.dispose();
    teeRingGeo.dispose();

    // 3. 转弯处管道角度标注
    if (this.displayOptions.showPipeAngle) {
      net.corners.forEach((corner, cornerIdx) => {
        const isMainCorner = !corner.branchId || corner.branchId <= 0;
        const arcColor = corner.isTee ? '#fbbf24' : '#e2e8f0';
        this._addAngleArc(
          this.guideGroup,
          corner.vertex,
          corner.uHat,
          corner.vHat,
          corner.arcRadius,
          arcColor,
          0.9
        );

        const cSprite = this._createTextSprite(corner.label, {
          borderColor: corner.isTee ? '#fbbf24' : (isMainCorner ? mainPipeColor : corner.color),
          textColor: corner.isTee ? '#fde68a' : '#bae6fd',
          bgColor: 'rgba(15, 23, 42, 0.92)',
          fontSize: 16,
          labelKind: 'pipeAngle',
          labelKey: `pipeAngle:${corner.branchId || 0}:${cornerIdx}`,
        });
        cSprite.position.set(corner.position.x, corner.position.y, corner.position.z);
        this.labelGroup.add(cSprite);
      });
    }

    // 重建高亮与弯制平面
    this._rebuildPointHighlight();
    if (this.planesData) {
      this._rebuildBendingPlanes();
    }
    this._updateSpriteScales();
    this.invalidate();
  }

  _rebuildPointHighlight() {
    this._clearGroup(this.highlightGroup);
    if (!this.highlightedPoint) {
      this.invalidate();
      return;
    }

    const r = Math.max(
      0.16,
      (this._lastJointRadius || DEFAULT_PIPE_DIAMETER * 0.53) * 1.55,
      (this.displayOptions.pipeDiameter || DEFAULT_PIPE_DIAMETER) * 0.85
    );
    const geo = new THREE.SphereGeometry(r, 20, 16);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      wireframe: true,
      transparent: true,
      opacity: 0.95,
    });
    const halo = new THREE.Mesh(geo, mat);
    const pos = this.poseElements
      ? applyMatrix4ToPoint(this.poseElements, this.highlightedPoint)
      : this.highlightedPoint;
    halo.position.set(pos.x, pos.y, pos.z);
    this.highlightGroup.add(halo);
    this.invalidate();
  }

  _rebuildBendingPlanes() {
    this._clearGroup(this.planesGroup);
    this.planesGroup.visible = this.planesVisible;
    const data = this.planesData;
    if (!data) {
      this.invalidate();
      return;
    }

    const addPlaneMesh = (planeSpec, fillColorHex, edgeColorHex, planeIndex) => {
      if (!planeSpec || !Number.isFinite(planeSpec.sizeU) || !Number.isFinite(planeSpec.sizeV)) return;
      if (planeSpec.sizeU <= 1e-5 || planeSpec.sizeV <= 1e-5) return;

      // 严格构造右手正交基 (uVec, vVec, uVec × vVec)，保证 det(basis) = +1、四元数为单位四元数
      const uVec = new THREE.Vector3(planeSpec.axisU.x, planeSpec.axisU.y, planeSpec.axisU.z);
      if (uVec.lengthSq() < 1e-8) return;
      uVec.normalize();

      const vRaw = new THREE.Vector3(planeSpec.axisV.x, planeSpec.axisV.y, planeSpec.axisV.z);
      vRaw.addScaledVector(uVec, -vRaw.dot(uVec));
      if (vRaw.lengthSq() < 1e-8) return;
      const vVec = vRaw.normalize();

      const nVec = new THREE.Vector3().crossVectors(uVec, vVec).normalize();
      const basis = new THREE.Matrix4().makeBasis(uVec, vVec, nVec);

      const geo = new THREE.PlaneGeometry(planeSpec.sizeU, planeSpec.sizeV);
      const mat = new THREE.MeshBasicMaterial({
        color: fillColorHex,
        transparent: true,
        opacity: 0.30,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -planeIndex,
        polygonOffsetUnits: -planeIndex,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(planeSpec.center.x, planeSpec.center.y, planeSpec.center.z);
      mesh.quaternion.setFromRotationMatrix(basis).normalize();
      mesh.renderOrder = 4 + planeIndex;
      mesh.userData = {
        isBendingPlane: true,
        planeIndex,
        planeId: `plane${planeIndex}`,
        name: planeSpec.name,
      };
      this.planesGroup.add(mesh);

      // 平面边框（独立几何与材质，不与平面共用）
      const edgesGeo = new THREE.EdgesGeometry(geo);
      const edgesMat = new THREE.LineBasicMaterial({
        color: edgeColorHex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const border = new THREE.LineSegments(edgesGeo, edgesMat);
      border.position.copy(mesh.position);
      border.quaternion.copy(mesh.quaternion);
      border.renderOrder = 7;
      border.userData = {
        isBendingPlaneBorder: true,
        planeIndex,
        planeId: `plane${planeIndex}`,
      };
      this.planesGroup.add(border);
    };

    addPlaneMesh(data.plane1, 0xef4444, 0xf87171, 1); // 红平面（A+B 前两段）
    addPlaneMesh(data.plane2, 0x3b82f6, 0x60a5fa, 2); // 蓝平面（B+C 后两段）

    // 计算旋向显隐判定：共面（|signed|<=0.05 或 >=179.95）不显示旋向与箭头
    const signed = Number.isFinite(data.signedRotation) ? data.signedRotation : null;
    const absSigned = signed === null ? null : Math.abs(signed);
    const hasHandedness = absSigned !== null && absSigned > 0.05 && absSigned < 179.95;

    // 在公共管段中点绘制二面角方向弧线（从 u1 绕 hingeAxis 指向 u2）
    this._addAngleArc(
      this.planesGroup,
      data.hingeMid,
      data.u1,
      data.u2,
      data.arcRadius,
      '#fbbf24',
      1.0
    );

    // 非共面时在弧线 u2 端绘制锥体箭头，方向为实际旋转在 u2 处的切线：±normalize(hingeAxis × u2)
    if (hasHandedness && data.hingeAxis && Number.isFinite(data.arcRadius) && data.arcRadius > 1e-4) {
      const hingeVec = new THREE.Vector3(data.hingeAxis.x, data.hingeAxis.y, data.hingeAxis.z);
      const u2Vec = new THREE.Vector3(data.u2.x, data.u2.y, data.u2.z);
      if (hingeVec.lengthSq() > 1e-8 && u2Vec.lengthSq() > 1e-8) {
        hingeVec.normalize();
        u2Vec.normalize();
        const tangent = new THREE.Vector3().crossVectors(hingeVec, u2Vec);
        if (tangent.lengthSq() > 1e-8) {
          tangent.normalize();
          if (signed < 0) tangent.negate();

          const arcLen = data.arcRadius * THREE.MathUtils.degToRad(absSigned);
          const coneHeight = Math.max(data.arcRadius * 0.08, Math.min(data.arcRadius * 0.18, arcLen * 0.5));
          const coneRadius = coneHeight * 0.42;

          const arcEnd = new THREE.Vector3(
            data.hingeMid.x + u2Vec.x * data.arcRadius,
            data.hingeMid.y + u2Vec.y * data.arcRadius,
            data.hingeMid.z + u2Vec.z * data.arcRadius
          );
          const coneGeo = new THREE.ConeGeometry(coneRadius, coneHeight, 12);
          const coneMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
          const cone = new THREE.Mesh(coneGeo, coneMat);
          cone.position.copy(arcEnd).addScaledVector(tangent, -coneHeight * 0.5);
          cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
          cone.renderOrder = 9;
          cone.userData = { isDihedralArrow: true };
          this.planesGroup.add(cone);
        }
      }
    }

    // 标出两条半平面法向/展开参考线
    const r = data.arcRadius * 1.12;
    const addRay = (dir, color) => {
      const p1 = new THREE.Vector3(data.hingeMid.x, data.hingeMid.y, data.hingeMid.z);
      const p2 = p1.clone().add(new THREE.Vector3(dir.x * r, dir.y * r, dir.z * r));
      const g = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
      const line = new THREE.Line(g, m);
      line.renderOrder = 8;
      this.planesGroup.add(line);
    };
    addRay(data.u1, 0xf87171);
    addRay(data.u2, 0x60a5fa);

    // 标签位置
    let labelDir = new THREE.Vector3(
      data.u1.x + data.u2.x,
      data.u1.y + data.u2.y,
      data.u1.z + data.u2.z
    );
    if (labelDir.length() < 1e-4) {
      labelDir.set(data.normal1.x, data.normal1.y, data.normal1.z);
    }
    labelDir.normalize();

    const dihedralText = hasHandedness
      ? `二面角 ${formatNum(absSigned, 1)}° ${signed > 0 ? '顺时针' : '逆时针'}`
      : `二面角 ${formatNum(data.rotationAngle, 1)}°`;
    const sprite = this._createTextSprite(dihedralText, {
      borderColor: '#fbbf24',
      textColor: '#fef08a',
      bgColor: 'rgba(15, 23, 42, 0.95)',
      fontSize: 18,
      labelKind: 'dihedral',
      labelKey: 'dihedral:main',
    });
    const labelOffset = data.arcRadius * 1.32;
    sprite.position.set(
      data.hingeMid.x + labelDir.x * labelOffset,
      data.hingeMid.y + labelDir.y * labelOffset,
      data.hingeMid.z + labelDir.z * labelOffset
    );
    this.planesGroup.add(sprite);
    this.modelRoot.updateMatrixWorld(true);
    this._updateSpriteScales();
    this.invalidate();
  }

  _refreshSegmentHighlightMaterials() {
    for (const [segId, mesh] of this.segmentMeshMap.entries()) {
      const selected = this.selectedSegmentIds.includes(segId);
      if (selected) {
        mesh.material.color.setHex(this.selectionColor);
        mesh.material.emissive.setHex(this.selectionEmissive);
        mesh.material.emissiveIntensity = 0.55;
      } else {
        mesh.material.color.set(mesh.userData.baseColor);
        mesh.material.emissive.setHex(0x000000);
        mesh.material.emissiveIntensity = 0;
      }
      mesh.material.needsUpdate = true;
    }
    this.invalidate();
  }

  _addAngleArc(targetGroup, vertex, dir1, dir2, radius, color, opacity = 0.85) {
    const v1 = new THREE.Vector3(dir1.x, dir1.y, dir1.z).normalize();
    const v2 = new THREE.Vector3(dir2.x, dir2.y, dir2.z).normalize();
    const dot = THREE.MathUtils.clamp(v1.dot(v2), -1, 1);
    const totalAngle = Math.acos(dot);
    if (totalAngle < 1e-3) return;

    const axis = new THREE.Vector3().crossVectors(v1, v2);
    if (axis.length() < 1e-5) {
      // 180° 退化情况，找任一正交轴
      axis.set(0, 0, 1).cross(v1);
      if (axis.length() < 1e-5) axis.set(1, 0, 0).cross(v1);
    }
    axis.normalize();

    const origin = new THREE.Vector3(vertex.x, vertex.y, vertex.z);
    const pts = [];
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * totalAngle;
      const p = v1.clone().applyAxisAngle(axis, t).multiplyScalar(radius).add(origin);
      pts.push(p);
    }

    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    targetGroup.add(new THREE.Line(geo, mat));
  }

  /**
   * 创建高清文字 Sprite（canvas 至少 3 倍超采样 + 恒定屏幕 CSS 像素高度）
   */
  _createTextSprite(text, opts = {}) {
    const {
      fontSize = 16, // 逻辑 CSS 字号（手机屏幕默认清晰可读）
      textColor = '#f8fafc',
      borderColor = '#38bdf8',
      bgColor = 'rgba(15, 23, 42, 0.92)',
      isStaticEnv = false,
      applyUserScale = true,
      labelKind = 'other',
      labelKey = null,
    } = opts;

    // 至少 3 倍超采样，高 DPR 手机最高 4 倍，保证缩放和放大倍率下字体锐利无模糊
    const renderScale = Math.max(3, Math.min(Math.ceil((window.devicePixelRatio || 1) * 1.5), 4));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.font = font;
    const metrics = ctx.measureText(text);
    const padX = Math.round(fontSize * 0.62);
    const padY = Math.round(fontSize * 0.42);
    const logicalW = Math.ceil(metrics.width + padX * 2);
    const logicalH = Math.ceil(fontSize + padY * 2);

    canvas.width = Math.ceil(logicalW * renderScale);
    canvas.height = Math.ceil(logicalH * renderScale);

    ctx.scale(renderScale, renderScale);

    // 圆角胶囊背景（高对比边框）
    const borderW = 1.8;
    const inset = borderW / 2;
    const r = Math.min(logicalH / 2, 10);
    ctx.fillStyle = bgColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderW;
    ctx.beginPath();
    ctx.moveTo(r, inset);
    ctx.lineTo(logicalW - r, inset);
    ctx.quadraticCurveTo(logicalW - inset, inset, logicalW - inset, r);
    ctx.lineTo(logicalW - inset, logicalH - r);
    ctx.quadraticCurveTo(logicalW - inset, logicalH - inset, logicalW - r, logicalH - inset);
    ctx.lineTo(r, logicalH - inset);
    ctx.quadraticCurveTo(inset, logicalH - inset, inset, logicalH - r);
    ctx.lineTo(inset, r);
    ctx.quadraticCurveTo(inset, inset, r, inset);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 清晰高对比文字
    ctx.font = font;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 2;
    ctx.fillText(text, logicalW / 2, logicalH / 2 + 0.5);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    const sprite = new THREE.Sprite(material);
    const aspect = logicalW / logicalH;
    sprite.scale.set(aspect, 1, 1);
    sprite.renderOrder = isStaticEnv ? 12 : 20;
    sprite.userData = {
      aspect,
      screenPxHeight: logicalH,
      applyUserScale,
      labelKind,
      labelKey,
      text,
      fontSize,
      borderColor,
    };

    if (labelKey && this.erasedLabels.has(labelKey)) {
      sprite.visible = false;
    }

    this.dynamicSprites.push(sprite);
    return sprite;
  }

  /**
   * 恒定屏幕尺寸核心：每帧按标签沿相机视轴的深度动态计算世界缩放，
   * 使所有文字标签的屏幕像素高度完全不随模型缩放或坐标尺度变化
   */
  _updateSpriteScales() {
    if (!this.camera || !this.container) return;
    const viewHeight = Math.max(this.container.clientHeight, 1);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalfFov = Math.tan(fovRad / 2);
    const camPos = this.camera.position;
    this.camera.getWorldDirection(this._camDir);
    const userScale = this.displayOptions.labelScale || 1.0;

    for (const sp of this.dynamicSprites) {
      if (!sp.parent || !sp.visible) continue;
      let ancestorHidden = false;
      for (let p = sp.parent; p; p = p.parent) {
        if (!p.visible) {
          ancestorHidden = true;
          break;
        }
      }
      if (ancestorHidden) continue;

      sp.getWorldPosition(this._tmpVec);
      this._tmpVec.sub(camPos);
      const depth = this._tmpVec.dot(this._camDir);
      if (depth <= this.camera.near) continue;

      const targetPx = sp.userData.screenPxHeight * (sp.userData.applyUserScale !== false ? userScale : 1.0);
      const worldHeight = (targetPx / viewHeight) * (2 * depth * tanHalfFov);
      sp.scale.set(worldHeight * sp.userData.aspect, worldHeight, 1);
    }
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => {
            if (m.map) m.map.dispose();
            m.dispose();
          });
        } else {
          if (child.material.map) child.material.map.dispose();
          child.material.dispose();
        }
      }
    }
    this.dynamicSprites = this.dynamicSprites.filter((sp) => sp.parent);
  }

  _animate() {
    if (this._disposed) return;
    this._rafId = requestAnimationFrame(() => this._animate());

    if (this._rebuildPending) {
      this._rebuildSceneObjects();
    }

    this.controls.update();

    if (this._needsRender) {
      this._updateSpriteScales();
      this.renderer.render(this.scene, this.camera);
      this._needsRender = false;
    }
  }

  dispose() {
    this._disposed = true;
    this._rebuildPending = false;
    this._needsRender = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this._onWindowResize) window.removeEventListener('resize', this._onWindowResize);
    if (this._onControlsChange) this.controls.removeEventListener('change', this._onControlsChange);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    dom.removeEventListener('pointerup', this._onPointerUp);
    this._clearGroup(this.pipeGroup);
    this._clearGroup(this.pickProxyGroup);
    this._clearGroup(this.guideGroup);
    this._clearGroup(this.labelGroup);
    this._clearGroup(this.planesGroup);
    this._clearGroup(this.highlightGroup);
    this._clearGroup(this.envGroup);
    this._clearGroup(this.axisGroup);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
