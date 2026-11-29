/**
 * 管道 3D 模拟器 — 应用主控制器
 * 负责：项目管理、坐标输入（绝对/相对 + 快捷步进）、分支三通管理、撤销重做、JSON 导入导出、弯制模式交互
 */

import {
  DEFAULT_PIPE_DIAMETER,
  MAIN_PIPE_COLOR,
  normalizePipeColor,
  getPipeColor,
  roundNum,
  formatNum,
  formatMm,
  formatMmValue,
  vecSub,
  vecDist,
  analyzePipeNetwork,
  normalizePoints,
  multiplyMatrix4Elements,
  computeAxisAssignmentPose,
  computeHorizontalPlacement,
  computeBendingPlanes,
  computeBendingPlaneHorizontalPlacement,
} from './geometry.js';
import {
  loadProjectsState,
  loadProjectWithDraft,
  saveProject,
  saveProjectDraft,
  saveCurrentProjectId,
  deleteProjectRecord,
  createEmptyProject,
  createAndSaveEmptyProject,
  duplicateProject,
  createDemoProject,
  exportProjectToJSONById,
  importAndSaveProjectJSON,
  loadPipeColorSetting,
  savePipeColorSetting,
} from './storage.js';
import { PipeViewer3D } from './viewer3d.js';

// ==================== 应用状态 ====================
const state = {
  projects: [],
  activeProjectId: null,
  dirtyProjectIds: new Set(),
  savedAtMap: new Map(),
  network: null,

  // 坐标输入状态
  inputMode: 'abs', // 'abs' | 'rel'
  // 当前添加目标：{ type: 'main' } 或 { type: 'branch', branchId: number, parentIndex: number }
  activeTarget: { type: 'main' },
  editingRawIndex: null,
  selectedPointRawIndex: null,

  // 撤销/重做历史（针对当前项目 points）
  undoStack: [],
  redoStack: [],

  // 弯制模式
  bendingMode: false,
  selectedSegmentIds: [],
  planesCreated: false,
  planesVisible: true,
  planesData: null,
  activeHorizontalPlane: null, // null | 1（前两段·红） | 2（后两段·蓝）
  hasCustomPose: false,
  lastDihedralInfo: null,

  // 翻转模式
  flipMode: false,
  flipAssign: [null, null],
  flipAssignSegKey: '',
  flipStatusMessage: null,

  // 显示设置（独立持久化，不进入项目 JSON）
  pipeColor: MAIN_PIPE_COLOR,

  // 橡皮擦（逐个隐藏 3D 标注）
  eraserMode: false,
  eraserToastShown: false,

  // 项目名称弹窗与导出上下文
  nameModalMode: 'create', // 'create' | 'rename' | 'save-as'
  nameModalTargetId: null,
  savedListCollapsed: false,
  exportingProjectId: null,
  exportingProjectName: '',
};

let viewer = null;

// ==================== DOM 引用 ====================
const dom = {
  // Topbar
  btnNewProject: document.getElementById('btn-new-project'),
  btnSaveAsProject: document.getElementById('btn-save-as-project'),
  btnProjectsModal: document.getElementById('btn-projects-modal'),
  btnImportJson: document.getElementById('btn-import-json'),
  btnExportJson: document.getElementById('btn-export-json'),
  btnBendingMode: document.getElementById('btn-bending-mode'),
  bendingModeLabel: document.getElementById('bending-mode-label'),
  btnFlipMode: document.getElementById('btn-flip-mode'),
  flipModeLabel: document.getElementById('flip-mode-label'),

  // Sidebar & Mobile
  sidebar: document.getElementById('sidebar'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  btnCloseSidebar: document.getElementById('btn-close-sidebar'),
  btnMobileFab: document.getElementById('btn-mobile-fab'),
  sidebarProjectSection: document.getElementById('sidebar-project-section'),
  sidebarSaveBar: document.getElementById('sidebar-save-bar'),
  btnSaveProject: document.getElementById('btn-save-project'),
  btnSidebarNewProject: document.getElementById('btn-sidebar-new-project'),
  btnSidebarImportJson: document.getElementById('btn-sidebar-import-json'),
  saveDirtyDot: document.getElementById('save-dirty-dot'),
  saveStatusText: document.getElementById('save-status-text'),
  savedProjectsBox: document.getElementById('saved-projects-box'),
  savedProjectsCount: document.getElementById('saved-projects-count'),
  btnToggleSavedList: document.getElementById('btn-toggle-saved-list'),
  savedProjectsList: document.getElementById('saved-projects-list'),

  // Coordinate Input
  activeTargetDot: document.getElementById('active-target-dot'),
  activeTargetText: document.getElementById('active-target-text'),
  btnBackToMain: document.getElementById('btn-back-to-main'),
  modeAbs: document.getElementById('mode-abs'),
  modeRel: document.getElementById('mode-rel'),
  inputModeHint: document.getElementById('input-mode-hint'),
  inputPreview: document.getElementById('input-preview'),
  pointForm: document.getElementById('point-form'),
  labelX: document.getElementById('label-x'),
  labelY: document.getElementById('label-y'),
  labelZ: document.getElementById('label-z'),
  inputX: document.getElementById('input-x'),
  inputY: document.getElementById('input-y'),
  inputZ: document.getElementById('input-z'),
  btnClearInputs: document.getElementById('btn-clear-inputs'),
  quickStepBar: document.getElementById('quick-step-bar'),
  quickStepVal: document.getElementById('quick-step-val'),

  // List & History
  pipeStats: document.getElementById('pipe-stats'),
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  btnClearPoints: document.getElementById('btn-clear-points'),
  pointsListContainer: document.getElementById('points-list-container'),

  // Viewer
  viewerContainer: document.getElementById('viewer-container'),
  viewerEmptyHint: document.getElementById('viewer-empty-hint'),
  pipeDiameterSlider: document.getElementById('pipe-diameter-slider'),
  btnSettings: document.getElementById('btn-settings'),
  btnHelp: document.getElementById('btn-help'),
  settingsPanel: document.getElementById('settings-panel'),
  pipeDiameterValue: document.getElementById('pipe-diameter-value'),
  labelScaleSlider: document.getElementById('label-scale-slider'),
  labelScaleValue: document.getElementById('label-scale-value'),
  pipeColorControl: document.getElementById('pipe-color-control'),
  pipeColorSwatches: document.getElementById('pipe-color-swatches'),
  pipeColorInput: document.getElementById('pipe-color-input'),
  btnEraser: document.getElementById('btn-eraser'),
  btnResetView: document.getElementById('btn-reset-view'),

  // Bending Bar
  bendingBar: document.getElementById('bending-bar'),
  bendingSelectionInfo: document.getElementById('bending-selection-info'),
  btnBendingCollapse: document.getElementById('btn-bending-collapse'),
  bendingDihedralCard: document.getElementById('bending-dihedral-card'),
  btnBendHorizontal: document.getElementById('btn-bend-horizontal'),
  btnBendPlanes: document.getElementById('btn-bend-planes'),
  btnBendSwitchPlane: document.getElementById('btn-bend-switch-plane'),
  btnBendTogglePlanes: document.getElementById('btn-bend-toggle-planes'),
  btnBendResetPose: document.getElementById('btn-bend-reset-pose'),
  btnBendClear: document.getElementById('btn-bend-clear'),
  btnBendExit: document.getElementById('btn-bend-exit'),

  // Flip Bar
  flipBar: document.getElementById('flip-bar'),
  flipSelectionInfo: document.getElementById('flip-selection-info'),
  flipAssign: document.getElementById('flip-assign'),
  btnFlipApply: document.getElementById('btn-flip-apply'),
  btnFlipResetPose: document.getElementById('btn-flip-reset-pose'),
  btnFlipClear: document.getElementById('btn-flip-clear'),
  btnFlipExit: document.getElementById('btn-flip-exit'),

  // Modals
  modalProjects: document.getElementById('modal-projects'),
  projectManagerList: document.getElementById('project-manager-list'),
  btnModalNewProject: document.getElementById('btn-modal-new-project'),
  btnModalSaveAs: document.getElementById('btn-modal-save-as'),
  btnModalImport: document.getElementById('btn-modal-import'),
  btnModalExport: document.getElementById('btn-modal-export'),
  btnModalRestoreDemo: document.getElementById('btn-modal-restore-demo'),

  modalProjectName: document.getElementById('modal-project-name'),
  modalProjectNameTitle: document.getElementById('modal-project-name-title'),
  formProjectName: document.getElementById('form-project-name'),
  projectNameInput: document.getElementById('project-name-input'),

  modalExport: document.getElementById('modal-export'),
  modalExportTitle: document.getElementById('modal-export-title'),
  exportJsonTextarea: document.getElementById('export-json-textarea'),
  btnCopyJson: document.getElementById('btn-copy-json'),
  btnDownloadJson: document.getElementById('btn-download-json'),

  modalImport: document.getElementById('modal-import'),
  importFileInput: document.getElementById('import-file-input'),
  importFileName: document.getElementById('import-file-name'),
  importJsonTextarea: document.getElementById('import-json-textarea'),
  importErrorMsg: document.getElementById('import-error-msg'),
  btnConfirmImport: document.getElementById('btn-confirm-import'),

  modalHorizontal: document.getElementById('modal-horizontal'),
  horizontalSegChoices: document.getElementById('horizontal-seg-choices'),

  toastContainer: document.getElementById('toast-container'),
};

// ==================== 初始化 ====================
function init() {
  const loaded = loadProjectsState();
  state.projects = loaded.projects;
  state.activeProjectId = loaded.activeId;
  state.dirtyProjectIds = new Set(loaded.dirtyIds || []);
  state.savedAtMap = new Map(Object.entries(loaded.savedAtMap || {}));

  viewer = new PipeViewer3D(dom.viewerContainer, {
    onSelectionChange: handleViewerSelectionChange,
    onEraserChange: handleEraserChange,
  });

  // 同步管径与标注大小滑块初始值
  const initDiameter = Number(dom.pipeDiameterSlider.value) || DEFAULT_PIPE_DIAMETER;
  dom.pipeDiameterValue.textContent = `${Math.round(initDiameter)} mm`;
  viewer.displayOptions.pipeDiameter = initDiameter;

  const initLabelScale = Number(dom.labelScaleSlider.value) || 1.0;
  dom.labelScaleValue.textContent = `${initLabelScale.toFixed(1)}×`;
  viewer.displayOptions.labelScale = initLabelScale;

  // 恢复持久化的主管道自定义颜色设置
  state.pipeColor = loadPipeColorSetting();
  viewer.displayOptions.pipeColor = state.pipeColor;
  renderPipeColorControl();

  bindEvents();
  refreshAll({ autoFit: true });
}

function renderPipeColorControl() {
  const activeHex = normalizePipeColor(state.pipeColor, MAIN_PIPE_COLOR);
  if (dom.pipeColorInput) {
    dom.pipeColorInput.value = activeHex;
  }
  if (dom.pipeColorSwatches) {
    dom.pipeColorSwatches.querySelectorAll('.pipe-color-swatch').forEach((btn) => {
      const btnHex = normalizePipeColor(btn.dataset.pipeColor, '');
      const isMatch = btnHex === activeHex;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
  }
}

function applyPipeColor(color) {
  const savedHex = savePipeColorSetting(color);
  state.pipeColor = savedHex;
  renderPipeColorControl();

  const proj = getActiveProject();
  if (proj) {
    state.network = analyzePipeNetwork(proj.points, { mainPipeColor: state.pipeColor });
  }
  viewer.setDisplayOptions({ pipeColor: state.pipeColor });
  renderInputHeaderAndPreview();
  renderStatsAndList();
}

function getActiveProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0];
}

/**
 * 编辑中自动存草稿（仅写 pipe3d.draft.<id>，不改动正式记录与其他项目），并标记「未保存」
 */
function markProjectDirtyAndSaveDraft(proj) {
  if (!proj) return;
  const draft = saveProjectDraft(proj);
  if (draft?.updatedAt) {
    proj.updatedAt = draft.updatedAt;
  }
  state.dirtyProjectIds.add(proj.id);
  renderSaveStatus();
  renderAllProjectLists();
}

/**
 * 显式保存当前项目（只写 pipe3d.project.<id> 与索引，清除该项目草稿，绝不触碰其他项目）
 */
function saveCurrentProject() {
  const proj = getActiveProject();
  if (!proj) return;

  proj.updatedAt = new Date().toISOString();
  const saved = saveProject(proj);
  proj.name = saved.name;
  proj.points = saved.points;
  proj.updatedAt = saved.updatedAt;

  state.savedAtMap.set(proj.id, saved.updatedAt);
  state.dirtyProjectIds.delete(proj.id);

  renderSaveStatus();
  renderAllProjectLists();
  showToast(`已保存项目「${proj.name}」`, 'success');
}

function renderSaveStatus() {
  const proj = getActiveProject();
  const isDirty = Boolean(proj && state.dirtyProjectIds.has(proj.id));

  dom.btnSaveProject.classList.toggle('is-dirty', isDirty);
  dom.saveStatusText.classList.toggle('is-dirty', isDirty);

  if (isDirty) {
    dom.saveStatusText.textContent = '未保存';
  } else {
    const savedIso = (proj && (state.savedAtMap.get(proj.id) || proj.updatedAt)) || '';
    dom.saveStatusText.textContent = `已保存 ${formatTimeHMS(savedIso)}`;
  }
}

// ==================== 撤销 / 重做 ====================
function pushUndoSnapshot() {
  const proj = getActiveProject();
  if (!proj) return;
  state.undoStack.push(JSON.stringify(proj.points));
  if (state.undoStack.length > 50) state.undoStack.shift();
  state.redoStack = [];
  updateHistoryButtons();
}

function undo() {
  if (state.undoStack.length === 0) return;
  const proj = getActiveProject();
  state.redoStack.push(JSON.stringify(proj.points));
  proj.points = JSON.parse(state.undoStack.pop());
  state.editingRawIndex = null;
  markProjectDirtyAndSaveDraft(proj);
  refreshAll();
  showToast('已撤销上一步修改', 'info');
}

function redo() {
  if (state.redoStack.length === 0) return;
  const proj = getActiveProject();
  state.undoStack.push(JSON.stringify(proj.points));
  proj.points = JSON.parse(state.redoStack.pop());
  state.editingRawIndex = null;
  markProjectDirtyAndSaveDraft(proj);
  refreshAll();
  showToast('已重做修改', 'info');
}

function updateHistoryButtons() {
  dom.btnUndo.disabled = state.undoStack.length === 0;
  dom.btnRedo.disabled = state.redoStack.length === 0;
}

// ==================== 核心刷新 ====================
function refreshAll({ autoFit = false } = {}) {
  const proj = getActiveProject();
  if (!proj) return;

  state.network = analyzePipeNetwork(proj.points, { mainPipeColor: state.pipeColor });

  // 确保当前激活分支仍有效（若主管道被清空或父点不存在则回退到主管道）
  if (state.activeTarget.type === 'branch') {
    const parentExists = state.network.mainPoints[state.activeTarget.parentIndex];
    if (!parentExists) {
      state.activeTarget = { type: 'main' };
    }
  }

  renderSaveStatus();
  renderAllProjectLists();
  renderInputHeaderAndPreview();
  renderStatsAndList();
  updateHistoryButtons();

  dom.viewerEmptyHint.classList.toggle('hidden', state.network.hasPipe);
  viewer.setNetwork(state.network, { autoFit });

  // 若在弯制模式下修改了点，同步清理过期平面
  if (state.planesCreated) {
    clearBendingPlanesUI();
  }
  renderBendingBar();
  renderFlipBar();
}


/**
 * 获取当前录入目标（主管道或某分支）的参考基准点（即“上一点”）
 */
function getReferencePoint() {
  const net = state.network;
  if (!net) return null;

  if (state.activeTarget.type === 'main') {
    return net.mainPoints.length > 0 ? net.mainPoints[net.mainPoints.length - 1] : null;
  }

  const branch = net.branches.find((b) => b.branchId === state.activeTarget.branchId);
  if (branch && branch.points.length > 0) {
    return branch.points[branch.points.length - 1];
  }
  return net.mainPoints[state.activeTarget.parentIndex] || null;
}

function renderInputHeaderAndPreview() {
  const isRel = state.inputMode === 'rel';

  dom.modeAbs.classList.toggle('active', !isRel);
  dom.modeAbs.setAttribute('aria-selected', String(!isRel));
  dom.modeRel.classList.toggle('active', isRel);
  dom.modeRel.setAttribute('aria-selected', String(isRel));

  dom.labelX.textContent = isRel ? 'ΔX' : 'X';
  dom.labelY.textContent = isRel ? 'ΔY' : 'Y';
  dom.labelZ.textContent = isRel ? 'ΔZ' : 'Z';
  dom.quickStepBar.classList.toggle('hidden', !isRel);
  dom.inputModeHint.textContent = isRel
    ? '相对坐标：只录入下一步移动多少（ΔX / ΔY / ΔZ），不动的方向填 0 或留空。'
    : '绝对坐标：X / Y / Z 必须全部录进去，填的是该点相对原点的完整坐标。';

  if (state.activeTarget.type === 'main') {
    dom.activeTargetDot.style.background = state.pipeColor;
    dom.activeTargetText.textContent = '正在录入：主管道';
    dom.btnBackToMain.classList.add('hidden');
  } else {
    const color = getPipeColor(state.activeTarget.branchId);
    dom.activeTargetDot.style.background = color;
    dom.activeTargetText.textContent = `正在录入：分支 #${state.activeTarget.branchId}（主点 #${state.activeTarget.parentIndex} 分出）`;
    dom.btnBackToMain.classList.remove('hidden');
  }

  updateLiveInputPreview();
}

function updateLiveInputPreview() {
  const ref = getReferencePoint();
  const vx = parseInputNumber(dom.inputX.value);
  const vy = parseInputNumber(dom.inputY.value);
  const vz = parseInputNumber(dom.inputZ.value);

  if (state.inputMode === 'rel') {
    const base = ref || { x: 0, y: 0, z: 0 };
    const nextPt = {
      x: roundNum(base.x + vx),
      y: roundNum(base.y + vy),
      z: roundNum(base.z + vz),
    };
    const segLen = Math.hypot(vx, vy, vz);
    dom.inputPreview.innerHTML =
      `<span>基准: <b>(${formatMmValue(base.x)}, ${formatMmValue(base.y)}, ${formatMmValue(base.z)})</b></span>` +
      `<span>→ 目标: <b>(${formatMmValue(nextPt.x)}, ${formatMmValue(nextPt.y)}, ${formatMmValue(nextPt.z)})</b> · 长 <b>${formatMm(segLen)}</b></span>`;
  } else {
    if (!ref) {
      dom.inputPreview.innerHTML = `<span>首个坐标点（绝对坐标，mm）</span><span>目标: <b>(${formatMmValue(vx)}, ${formatMmValue(vy)}, ${formatMmValue(vz)})</b></span>`;
    } else {
      const segLen = vecDist(ref, { x: vx, y: vy, z: vz });
      dom.inputPreview.innerHTML =
        `<span>上一点: <b>(${formatMmValue(ref.x)}, ${formatMmValue(ref.y)}, ${formatMmValue(ref.z)})</b></span>` +
        `<span>本段长: <b>${formatMm(segLen)}</b></span>`;
    }
  }
}

function parseInputNumber(val) {
  if (val === '' || val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

// ==================== 渲染统计与坐标点列表 ====================
function renderStatsAndList() {
  const net = state.network;
  dom.pipeStats.innerHTML =
    `<span>点数 <b>${net.points.length}</b></span>` +
    `<span>管段 <b>${net.segments.length}</b></span>` +
    `<span>分支 <b>${net.branches.length}</b></span>` +
    `<span>总长 <b>${formatMm(net.totalLength)}</b></span>`;

  const container = dom.pointsListContainer;
  container.innerHTML = '';

  if (net.mainPoints.length === 0) {
    container.innerHTML = `<div class="empty-list-tip">暂无坐标点。请在上方输入 X / Y / Z（单位 mm）添加起点，至少 2 个点即可生成管道。</div>`;
    return;
  }

  // 1. 主管道分组
  const mainGroup = document.createElement('div');
  mainGroup.className = `pipe-group ${state.activeTarget.type === 'main' ? 'active-group' : ''}`;

  const mainHeader = document.createElement('div');
  mainHeader.className = 'pipe-group-header';
  mainHeader.innerHTML = `
    <div class="pipe-group-title">
      <span class="color-dot" style="background:${state.pipeColor}"></span>
      <span>主管道</span>
      <span class="pipe-group-sub">${net.mainPoints.length} 点</span>
    </div>
    <div class="pipe-group-actions">
      ${state.activeTarget.type !== 'main' ? '<button class="row-btn" data-action="target-main">切到此录入</button>' : '<span class="pipe-group-sub">当前录入</span>'}
    </div>
  `;
  mainGroup.appendChild(mainHeader);

  let mainMileage = 0;
  net.mainPoints.forEach((pt, idx) => {
    const prevPt = idx > 0 ? net.mainPoints[idx - 1] : null;
    if (prevPt) mainMileage += vecDist(prevPt, pt);
    const isTee = net.teeMainIndices.has(idx);
    mainGroup.appendChild(
      createPointRowElement({
        pt,
        badgeText: `#${idx}`,
        isTee,
        prevPt,
        mileage: mainMileage,
        canAddBranch: true,
        mainIndex: idx,
      })
    );
  });

  container.appendChild(mainGroup);

  // 2. 各分支分组
  for (const branch of net.branches) {
    const isActiveBranch =
      state.activeTarget.type === 'branch' && state.activeTarget.branchId === branch.branchId;
    const group = document.createElement('div');
    group.className = `pipe-group ${isActiveBranch ? 'active-group' : ''}`;
    group.style.borderLeft = `3px solid ${branch.color}`;

    const parentPt = net.mainPoints[branch.parentIndex];
    const header = document.createElement('div');
    header.className = 'pipe-group-header';
    header.innerHTML = `
      <div class="pipe-group-title">
        <span class="color-dot" style="background:${branch.color}"></span>
        <span>分支 #${branch.branchId}</span>
        <span class="pipe-group-sub">三通自 主#${branch.parentIndex}</span>
      </div>
      <div class="pipe-group-actions">
        ${!isActiveBranch
          ? `<button class="row-btn branch-btn" data-action="target-branch" data-branch-id="${branch.branchId}" data-parent-index="${branch.parentIndex}">继续加点</button>`
          : '<span class="pipe-group-sub">当前录入</span>'}
        <button class="row-btn del-btn" data-action="delete-branch" data-branch-id="${branch.branchId}" title="删除整条分支">删分支</button>
      </div>
    `;
    group.appendChild(header);

    let branchMileage = 0;
    branch.points.forEach((pt, bIdx) => {
      const prevPt = bIdx === 0 ? parentPt : branch.points[bIdx - 1];
      if (prevPt) branchMileage += vecDist(prevPt, pt);
      group.appendChild(
        createPointRowElement({
          pt,
          badgeText: `B${branch.branchId}#${bIdx}`,
          isTee: false,
          prevPt,
          mileage: branchMileage,
          canAddBranch: false,
        })
      );
    });

    container.appendChild(group);
  }

  // 若新建了空白分支且还没输入第一个点，显示一个待录入提示卡片
  if (
    state.activeTarget.type === 'branch' &&
    !net.branches.some((b) => b.branchId === state.activeTarget.branchId)
  ) {
    const color = getPipeColor(state.activeTarget.branchId);
    const pendingCard = document.createElement('div');
    pendingCard.className = 'pipe-group active-group';
    pendingCard.style.borderLeft = `3px solid ${color}`;
    pendingCard.innerHTML = `
      <div class="pipe-group-header">
        <div class="pipe-group-title">
          <span class="color-dot" style="background:${color}"></span>
          <span>分支 #${state.activeTarget.branchId}（待添加起点）</span>
          <span class="pipe-group-sub">三通自 主#${state.activeTarget.parentIndex}</span>
        </div>
        <div class="pipe-group-actions">
          <button class="row-btn" data-action="target-main">取消</button>
        </div>
      </div>
      <div class="empty-list-tip" style="padding:12px;">
        请在上方输入该分支的下一个坐标点（推荐使用相对坐标输入偏移）。
      </div>
    `;
    container.appendChild(pendingCard);
  }
}

function createPointRowElement({ pt, badgeText, isTee, prevPt, mileage = 0, canAddBranch, mainIndex }) {
  // 行内编辑状态
  if (state.editingRawIndex === pt.rawIndex) {
    const form = document.createElement('form');
    form.className = 'point-edit-form';
    form.dataset.rawIndex = String(pt.rawIndex);
    form.innerHTML = `
      <div style="font-size:11.5px;color:#38bdf8;font-weight:600;">编辑坐标点 ${badgeText} (mm)</div>
      <div class="point-edit-inputs">
        <input type="number" step="any" name="x" value="${pt.x}" aria-label="X" required />
        <input type="number" step="any" name="y" value="${pt.y}" aria-label="Y" required />
        <input type="number" step="any" name="z" value="${pt.z}" aria-label="Z" required />
      </div>
      <div class="point-edit-actions">
        <button type="button" class="row-btn" data-action="cancel-edit">取消</button>
        <button type="submit" class="row-btn branch-btn">保存</button>
      </div>
    `;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      saveEditedPoint(
        pt.rawIndex,
        parseInputNumber(fd.get('x')),
        parseInputNumber(fd.get('y')),
        parseInputNumber(fd.get('z'))
      );
    });
    return form;
  }

  const row = document.createElement('div');
  row.className = `point-row ${state.selectedPointRawIndex === pt.rawIndex ? 'selected-row' : ''}`;
  row.dataset.rawIndex = String(pt.rawIndex);

  let metaText = '起点 · 里程 0 mm';
  if (prevPt) {
    const dx = roundNum(pt.x - prevPt.x, 1);
    const dy = roundNum(pt.y - prevPt.y, 1);
    const dz = roundNum(pt.z - prevPt.z, 1);
    const len = vecDist(prevPt, pt);
    metaText = `Δ(${dx >= 0 ? '+' : ''}${formatMmValue(dx)}, ${dy >= 0 ? '+' : ''}${formatMmValue(dy)}, ${dz >= 0 ? '+' : ''}${formatMmValue(dz)}) · 段长 ${formatMm(len)} · 里程 ${formatMm(mileage)}`;
  }

  row.innerHTML = `
    <div class="point-main">
      <span class="point-idx ${isTee ? 'has-tee' : ''}" title="${isTee ? '三通分支起点' : ''}">${badgeText}</span>
      <div class="point-coords-wrap">
        <div class="point-coords">
          <span class="cx">${formatMmValue(pt.x)}</span>,
          <span class="cy">${formatMmValue(pt.y)}</span>,
          <span class="cz">${formatMmValue(pt.z)}</span>
        </div>
        <div class="point-meta">${metaText}</div>
      </div>
    </div>
    <div class="point-row-actions">
      ${canAddBranch ? `<button type="button" class="row-btn branch-btn" data-action="add-branch" data-main-index="${mainIndex}" title="从该点添加三通分支">+分支</button>` : ''}
      <button type="button" class="row-btn" data-action="edit-point" data-raw-index="${pt.rawIndex}" title="编辑坐标">编辑</button>
      <button type="button" class="row-btn del-btn" data-action="delete-point" data-raw-index="${pt.rawIndex}" title="删除该点">删</button>
    </div>
  `;

  return row;
}

// ==================== 坐标点 CRUD 操作 ====================
function addPointFromInputs(overrideDelta = null) {
  const proj = getActiveProject();
  if (!proj) return;

  let x, y, z;
  if (overrideDelta) {
    const base = getReferencePoint() || { x: 0, y: 0, z: 0 };
    x = roundNum(base.x + overrideDelta.dx);
    y = roundNum(base.y + overrideDelta.dy);
    z = roundNum(base.z + overrideDelta.dz);
  } else {
    const ix = parseInputNumber(dom.inputX.value);
    const iy = parseInputNumber(dom.inputY.value);
    const iz = parseInputNumber(dom.inputZ.value);

    if (state.inputMode === 'rel') {
      const base = getReferencePoint() || { x: 0, y: 0, z: 0 };
      if (Math.hypot(ix, iy, iz) < 1e-6 && state.network.points.length > 0) {
        showToast('相对偏移不能全为 0，请输入非零偏移量', 'error');
        return;
      }
      x = roundNum(base.x + ix);
      y = roundNum(base.y + iy);
      z = roundNum(base.z + iz);
    } else {
      if (dom.inputX.value.trim() === '' || dom.inputY.value.trim() === '' || dom.inputZ.value.trim() === '') {
        showToast('绝对坐标 X / Y / Z 必须全部录进去', 'error');
        return;
      }
      x = roundNum(ix);
      y = roundNum(iy);
      z = roundNum(iz);
    }
  }

  pushUndoSnapshot();

  const newPt = { x, y, z };
  if (state.activeTarget.type === 'branch') {
    newPt.branchId = state.activeTarget.branchId;
    newPt.parentIndex = state.activeTarget.parentIndex;
  }

  proj.points = normalizePoints([...proj.points, newPt]);
  markProjectDirtyAndSaveDraft(proj);

  // 相对模式下添加完自动清空输入，方便连续敲偏移；绝对模式下保留便于微调
  if (state.inputMode === 'rel' && !overrideDelta) {
    dom.inputX.value = '';
    dom.inputY.value = '';
    dom.inputZ.value = '';
    dom.inputX.focus();
  }

  refreshAll();
  // 如果刚好从 <2 点变成第一段管道，自动适配视角
  if (state.network.segments.length === 1) {
    viewer.fitAll();
  }
}

function saveEditedPoint(rawIndex, x, y, z) {
  const proj = getActiveProject();
  if (!proj || rawIndex < 0 || rawIndex >= proj.points.length) return;

  pushUndoSnapshot();
  proj.points[rawIndex] = {
    ...proj.points[rawIndex],
    x: roundNum(x),
    y: roundNum(y),
    z: roundNum(z),
  };
  proj.points = normalizePoints(proj.points);
  state.editingRawIndex = null;
  markProjectDirtyAndSaveDraft(proj);
  refreshAll();
  showToast('坐标已更新（请点击保存）', 'success');
}

function deletePointByRawIndex(rawIndex) {
  const proj = getActiveProject();
  if (!proj || rawIndex < 0 || rawIndex >= proj.points.length) return;

  const targetPt = proj.points[rawIndex];
  const isMain = !targetPt.branchId;

  pushUndoSnapshot();

  if (isMain) {
    // 找出该主点在主管道中的序号
    const mainIdx = state.network.mainPoints.findIndex((p) => p.rawIndex === rawIndex);
    const nextPoints = [];
    proj.points.forEach((p, idx) => {
      if (idx === rawIndex) return;
      if (p.branchId && p.branchId >= 1) {
        if (p.parentIndex === mainIdx) {
          // 依附于被删主点的分支点一并移除
          return;
        }
        const adjustedParent = p.parentIndex > mainIdx ? p.parentIndex - 1 : p.parentIndex;
        nextPoints.push({ ...p, parentIndex: adjustedParent });
      } else {
        nextPoints.push({ ...p });
      }
    });
    proj.points = normalizePoints(nextPoints);
  } else {
    proj.points = normalizePoints(proj.points.filter((_, idx) => idx !== rawIndex));
  }

  if (state.editingRawIndex === rawIndex) state.editingRawIndex = null;
  if (state.selectedPointRawIndex === rawIndex) {
    state.selectedPointRawIndex = null;
    viewer.highlightPoint(null);
  }

  markProjectDirtyAndSaveDraft(proj);
  refreshAll();
}

function startNewBranchFromMainPoint(mainIndex) {
  const net = state.network;
  if (!net || !net.mainPoints[mainIndex]) return;

  const maxBranchId = net.branches.reduce((acc, b) => Math.max(acc, b.branchId), 0);
  const nextBranchId = maxBranchId + 1;

  state.activeTarget = {
    type: 'branch',
    branchId: nextBranchId,
    parentIndex: mainIndex,
  };

  // 自动切到相对坐标模式，录入分支极其顺手！
  state.inputMode = 'rel';
  dom.inputX.value = '';
  dom.inputY.value = '';
  dom.inputZ.value = '';

  renderInputHeaderAndPreview();
  renderStatsAndList();
  dom.inputX.focus();
  showToast(`已从主点 #${mainIndex} 创建分支 #${nextBranchId}，请输入分支走向坐标`, 'info');
}

function deleteBranch(branchId) {
  const proj = getActiveProject();
  if (!proj) return;
  pushUndoSnapshot();
  proj.points = normalizePoints(proj.points.filter((p) => p.branchId !== branchId));

  if (state.activeTarget.type === 'branch' && state.activeTarget.branchId === branchId) {
    state.activeTarget = { type: 'main' };
  }

  markProjectDirtyAndSaveDraft(proj);
  refreshAll();
  showToast(`已删除分支 #${branchId}`, 'info');
}

// ==================== 弯制模式 ====================
function toggleBendingMode(forceState = null) {
  const next = forceState === null ? !state.bendingMode : Boolean(forceState);
  if (next && state.flipMode) {
    toggleFlipMode(false);
  }

  const hadCustomPose = state.hasCustomPose;
  state.bendingMode = next;
  state.selectedSegmentIds = [];
  state.planesCreated = false;
  state.planesVisible = true;
  state.planesData = null;
  state.activeHorizontalPlane = null;
  state.hasCustomPose = false;
  state.lastDihedralInfo = null;

  dom.btnBendingMode.classList.toggle('active', next);
  dom.bendingModeLabel.textContent = next ? '退出弯制' : '弯制模式';
  dom.bendingBar.classList.toggle('hidden', !next);
  if (!next) {
    dom.bendingBar.classList.remove('collapsed');
    dom.btnBendingCollapse.textContent = '折叠';
    dom.btnBendingCollapse.setAttribute('aria-expanded', 'true');
    dom.btnBendSwitchPlane.disabled = true;
    dom.btnBendSwitchPlane.classList.add('hidden');
    dom.btnBendSwitchPlane.classList.remove('plane-1', 'plane-2');
    dom.btnBendSwitchPlane.textContent = '切换水平面';
    dom.btnBendSwitchPlane.dataset.activePlane = '';
  }

  viewer.setBendingMode(next);
  if (!next && hadCustomPose) {
    viewer.fitAll('iso');
  }
  renderBendingBar();

  if (next) {
    showToast('已进入弯制模式：点击 3D 管道段可多选（绿色高亮）', 'info');
  }
}

// ==================== 翻转模式 ====================
function dominantAxis(seg) {
  if (!seg) return 'X';
  const dx = Number.isFinite(seg.dx) ? seg.dx : (seg.end?.x ?? 0) - (seg.start?.x ?? 0);
  const dy = Number.isFinite(seg.dy) ? seg.dy : (seg.end?.y ?? 0) - (seg.start?.y ?? 0);
  const dz = Number.isFinite(seg.dz) ? seg.dz : (seg.end?.z ?? 0) - (seg.start?.z ?? 0);
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);
  if (ax >= ay && ax >= az) return 'X';
  if (ay >= ax && ay >= az) return 'Y';
  return 'Z';
}

function dominantAxisLabel(seg) {
  return seg ? `${dominantAxis(seg)} 向` : '';
}

function findSharedEndpoint(segA, segB) {
  if (!segA || !segB) return null;
  if (segA.endNodeKey && (segA.endNodeKey === segB.startNodeKey || segA.endNodeKey === segB.endNodeKey)) {
    return segA.end;
  }
  if (segA.startNodeKey && (segA.startNodeKey === segB.startNodeKey || segA.startNodeKey === segB.endNodeKey)) {
    return segA.start;
  }
  if (segA.end && segB.start && vecDist(segA.end, segB.start) < 1e-6) return segA.end;
  if (segA.end && segB.end && vecDist(segA.end, segB.end) < 1e-6) return segA.end;
  if (segA.start && segB.start && vecDist(segA.start, segB.start) < 1e-6) return segA.start;
  if (segA.start && segB.end && vecDist(segA.start, segB.end) < 1e-6) return segA.start;
  return null;
}

function toggleFlipMode(forceState = null) {
  const next = forceState === null ? !state.flipMode : Boolean(forceState);
  if (next && state.bendingMode) {
    toggleBendingMode(false);
  }

  const hadCustomPose = state.hasCustomPose || Boolean(viewer?.hasCustomPose);
  state.flipMode = next;
  state.selectedSegmentIds = [];
  state.hasCustomPose = false;
  state.flipAssign = [null, null];
  state.flipAssignSegKey = '';
  state.flipStatusMessage = null;

  dom.btnFlipMode.classList.toggle('active', next);
  dom.flipModeLabel.textContent = next ? '退出翻转' : '翻转模式';
  dom.flipBar.classList.toggle('hidden', !next);
  if (!next) {
    dom.flipAssign.classList.add('hidden');
    dom.flipAssign.innerHTML = '';
  }

  viewer.setFlipMode(next);
  if (!next) {
    viewer.resetPose();
    if (hadCustomPose) {
      viewer.fitAll('iso');
    }
  }
  renderFlipBar();

  if (next) {
    showToast('已进入翻转模式：点击选择任意 2 段管道后指定各自的目标轴线', 'info');
  }
}

function renderFlipBar() {
  if (!state.flipMode) return;

  const effectiveNet = viewer?.network || state.network;
  const segMap = new Map((effectiveNet?.segments || []).map((s) => [s.id, s]));
  const selectedSegs = state.selectedSegmentIds.map((id) => segMap.get(id)).filter(Boolean);
  const count = selectedSegs.length;

  dom.btnFlipResetPose.classList.toggle('hidden', !state.hasCustomPose);

  const formatFlipSeg = (seg) => `${seg.label}(${seg.shortLabel})（当前 ${dominantAxisLabel(seg)}）`;

  if (count < 2) {
    state.flipAssign = [null, null];
    state.flipAssignSegKey = '';
    dom.flipAssign.classList.add('hidden');
    dom.flipAssign.innerHTML = '';
    dom.btnFlipApply.disabled = true;

    if (count === 0) {
      dom.flipSelectionInfo.textContent =
        state.flipStatusMessage || '请在 3D 视图中点击选择任意 2 段管道（选满后指定各段目标轴线对齐）';
    } else {
      dom.flipSelectionInfo.textContent = `① ${formatFlipSeg(selectedSegs[0])}——请再选第 2 段管道（任意段，不必连续）`;
    }
    return;
  }

  const segKey = `${selectedSegs[0].id}|${selectedSegs[1].id}`;
  if (state.flipAssignSegKey !== segKey || !state.flipAssign[0] || !state.flipAssign[1]) {
    state.flipAssignSegKey = segKey;
    state.flipAssign = [dominantAxis(selectedSegs[0]), dominantAxis(selectedSegs[1])];
  }

  const numBadges = ['①', '②'];
  const axes = ['X', 'Y', 'Z'];
  dom.flipAssign.innerHTML = selectedSegs
    .slice(0, 2)
    .map((seg, idx) => {
      const curAxis = dominantAxis(seg);
      const assigned = state.flipAssign[idx] || curAxis;
      const btnsHtml = axes
        .map((ax) => {
          const isActive = assigned === ax;
          return `<button type="button" class="flip-assign-btn${isActive ? ' active' : ''}" data-seg="${idx}" data-axis="${ax}" aria-pressed="${isActive}">${ax}</button>`;
        })
        .join('');
      return `
        <div class="flip-assign-row">
          <span class="flip-assign-seg">${numBadges[idx]} ${escapeHtml(seg.label)}(${escapeHtml(seg.shortLabel)})（当前 ${curAxis} 向）</span>
          <span class="flip-assign-target">
            <span class="flip-assign-label">目标轴线：</span>
            <span class="flip-assign-btns" role="group" aria-label="第 ${idx + 1} 段目标轴线">${btnsHtml}</span>
          </span>
        </div>
      `;
    })
    .join('');

  dom.flipAssign.classList.remove('hidden');
  dom.flipSelectionInfo.textContent = '已选 2 段：请在下方为两段指定目标轴线，点「执行翻转」刚体对齐';
  dom.btnFlipApply.disabled = dom.flipAssign.classList.contains('hidden');
}

function handleApplyFlip() {
  if (!state.flipMode) return;
  if (dom.flipAssign.classList.contains('hidden')) return;
  const effectiveNet = viewer?.network;
  if (!effectiveNet) return;

  const segMap = new Map((effectiveNet.segments || []).map((s) => [s.id, s]));
  const segs = state.selectedSegmentIds.map((id) => segMap.get(id)).filter(Boolean);
  if (segs.length !== 2) {
    showToast('请先选择 2 段管道', 'error');
    return;
  }

  const [segA, segB] = segs;
  const rawDirA = vecSub(segA.end, segA.start);
  const rawDirB = vecSub(segB.end, segB.start);
  if (Math.hypot(rawDirA.x, rawDirA.y, rawDirA.z) < 1e-9) {
    showToast(`管段「${segA.label}」长度为 0，无法对齐`, 'error');
    return;
  }
  if (Math.hypot(rawDirB.x, rawDirB.y, rawDirB.z) < 1e-9) {
    showToast(`管段「${segB.label}」长度为 0，无法对齐`, 'error');
    return;
  }

  const axisA = state.flipAssign[0] || dominantAxis(segA);
  const axisB = state.flipAssign[1] || dominantAxis(segB);
  const center = findSharedEndpoint(segA, segB) || segA.start;

  const res = computeAxisAssignmentPose(rawDirA, axisA, rawDirB, axisB, center);
  if (!res || !res.elements) {
    showToast('无法计算指定轴线对齐姿态', 'error');
    return;
  }

  const identity = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
  const currentPose = viewer.poseElements ? Array.from(viewer.poseElements) : identity;
  const nextPose = multiplyMatrix4Elements(res.elements, currentPose);
  viewer.applyPoseMatrix(nextPose, { viewPreset: null });

  state.hasCustomPose = true;
  const segAName = `${segA.label}(${segA.shortLabel})`;
  const segBName = `${segB.label}(${segB.shortLabel})`;
  let infoMsg = `已翻转：${segAName} 对齐 ${axisA} 轴；${segBName} 对齐 ${axisB} 轴`;
  if (res.diffDeg > 0.5) {
    infoMsg += `（第 2 段差 ${res.diffDeg.toFixed(1)}°，受两段夹角限制，已取最近）`;
  }
  state.flipStatusMessage = infoMsg;
  viewer.clearBendingSelection();
  showToast(infoMsg, 'success');
}

function handleEraserChange(count) {
  if (dom.btnEraser) {
    dom.btnEraser.textContent = count > 0 ? `橡皮擦 (${count})` : '橡皮擦';
  }
  if (count > 0 && !state.eraserToastShown) {
    state.eraserToastShown = true;
    showToast('已隐藏该标注，点右上角「重置」可全部恢复', 'info');
  }
}

function handleViewerSelectionChange(selectedIds) {
  state.selectedSegmentIds = selectedIds;
  if (state.flipMode) {
    if (selectedIds.length > 0) {
      state.flipStatusMessage = null;
    }
    renderFlipBar();
  } else {
    renderBendingBar();
  }
}

function renderBendingBar() {
  if (!state.bendingMode) return;

  const count = state.selectedSegmentIds.length;
  const segMap = new Map((state.network?.segments || []).map((s) => [s.id, s]));
  const selectedSegs = state.selectedSegmentIds.map((id) => segMap.get(id)).filter(Boolean);

  if (count === 0) {
    dom.bendingSelectionInfo.textContent = '请在 3D 视图中点击管道段进行选择（选 2 段可水平放置，选 3 段连续管道可创建平面）';
  } else {
    const names = selectedSegs.map((s) => `${s.label}(${s.shortLabel})`).join('、');
    dom.bendingSelectionInfo.textContent = `已选 ${count} 段：${names}`;
  }

  dom.btnBendHorizontal.disabled = count !== 2;
  dom.btnBendPlanes.disabled = count !== 3;
  dom.btnBendSwitchPlane.disabled = !state.planesCreated;
  dom.btnBendSwitchPlane.classList.toggle('hidden', !state.planesCreated);
  dom.btnBendSwitchPlane.classList.toggle('plane-1', state.activeHorizontalPlane === 1);
  dom.btnBendSwitchPlane.classList.toggle('plane-2', state.activeHorizontalPlane === 2);
  dom.btnBendSwitchPlane.dataset.activePlane = state.activeHorizontalPlane ? String(state.activeHorizontalPlane) : '';
  if (state.activeHorizontalPlane === 1) {
    dom.btnBendSwitchPlane.textContent = '水平面：前两段（红）';
  } else if (state.activeHorizontalPlane === 2) {
    dom.btnBendSwitchPlane.textContent = '水平面：后两段（蓝）';
  } else {
    dom.btnBendSwitchPlane.textContent = '切换水平面';
  }

  dom.btnBendTogglePlanes.classList.toggle('hidden', !state.planesCreated);
  dom.btnBendTogglePlanes.textContent = state.planesVisible ? '隐藏平面' : '显示平面';
  dom.btnBendResetPose.classList.toggle('hidden', !state.hasCustomPose);

  if (state.lastDihedralInfo && state.planesCreated) {
    dom.bendingDihedralCard.classList.remove('hidden');
    const signed = Number.isFinite(state.lastDihedralInfo.signedRotation)
      ? state.lastDihedralInfo.signedRotation
      : null;
    const absSigned = signed === null ? null : Math.abs(signed);
    const hasHandedness = absSigned !== null && absSigned > 0.05 && absSigned < 179.95;
    const rot = hasHandedness
      ? formatNum(absSigned, 1)
      : formatNum(state.lastDihedralInfo.rotationAngle, 1);
    const dirSuffix = hasHandedness ? `（${signed > 0 ? '顺时针' : '逆时针'}）` : '';
    const acute = formatNum(state.lastDihedralInfo.acuteDihedral, 1);
    const extra = Math.abs(state.lastDihedralInfo.rotationAngle - state.lastDihedralInfo.acuteDihedral) > 0.1
      ? `<span>两平面锐角二面角：<b>${acute}°</b></span>`
      : '';
    const horizStatus = state.activeHorizontalPlane === 1
      ? '<span style="color:#fca5a5;">当前水平面：<b>前两段（红·平面1）</b></span>'
      : state.activeHorizontalPlane === 2
        ? '<span style="color:#93c5fd;">当前水平面：<b>后两段（蓝·平面2）</b></span>'
        : '';
    dom.bendingDihedralCard.innerHTML =
      `<span>平面旋转角：<strong>${rot}°</strong>${dirSuffix}</span>${extra}${horizStatus}` +
      `<span style="color:#94a3b8;font-size:12px;">公共轴：${state.lastDihedralInfo.hingeLabel}</span>` +
      `<span style="flex-basis:100%;color:#94a3b8;font-size:11.5px;">旋向视角：站在前一个弯头处，沿中段管望向后一个弯头</span>`;
  } else {
    dom.bendingDihedralCard.classList.add('hidden');
  }
}

function openHorizontalPlacementModal() {
  const segMap = new Map((state.network?.segments || []).map((s) => [s.id, s]));
  const segs = state.selectedSegmentIds.map((id) => segMap.get(id)).filter(Boolean);
  if (segs.length !== 2) {
    showToast('请先选择 2 段管道', 'error');
    return;
  }

  dom.horizontalSegChoices.innerHTML = '';
  segs.forEach((seg) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'horiz-choice-btn';
    btn.innerHTML = `
      <strong>对齐「${seg.label}」到 Y 轴（${seg.shortLabel}）</strong>
      <span class="horiz-choice-sub">长度 ${formatMm(seg.length)} · 坐标 (${formatMmValue(seg.start.x)}, ${formatMmValue(seg.start.y)}, ${formatMmValue(seg.start.z)}) → (${formatMmValue(seg.end.x)}, ${formatMmValue(seg.end.y)}, ${formatMmValue(seg.end.z)})</span>
    `;
    btn.addEventListener('click', () => {
      const res = computeHorizontalPlacement(segs[0], segs[1], seg.id);
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      viewer.applyPoseMatrix(res.matrix4Elements);
      state.hasCustomPose = true;
      state.activeHorizontalPlane = null;
      closeModal('modal-horizontal');
      renderBendingBar();
      showToast(
        `已水平放置并令「${seg.label}」对齐 Y 轴（两段夹角 ${formatNum(res.bendInteriorAngle, 1)}°）`,
        'success'
      );
    });
    dom.horizontalSegChoices.appendChild(btn);
  });

  openModal('modal-horizontal');
}

function handleCreateBendingPlanes() {
  const segMap = new Map((state.network?.segments || []).map((s) => [s.id, s]));
  const segs = state.selectedSegmentIds.map((id) => segMap.get(id)).filter(Boolean);
  const res = computeBendingPlanes(segs);
  if (!res.ok) {
    showToast(res.error, 'error');
    return;
  }

  viewer.setBendingPlanes(res);
  state.planesData = res;
  state.planesCreated = true;
  state.planesVisible = true;
  state.activeHorizontalPlane = null;
  state.lastDihedralInfo = {
    rotationAngle: res.rotationAngle,
    signedRotation: res.signedRotation,
    acuteDihedral: res.acuteDihedral,
    hingeLabel: `${res.orderedSegments[1].label} (${res.orderedSegments[1].shortLabel})`,
  };
  renderBendingBar();
  showToast(`已创建红/蓝两平面，空间夹角 ${formatNum(res.rotationAngle, 1)}°，可点击「切换水平面」切换放置姿态`, 'success');
}

function handleSwitchHorizontalPlane() {
  if (!state.planesCreated || !state.planesData) return;

  const nextPlane = state.activeHorizontalPlane === 1 ? 2 : 1;
  const pose = computeBendingPlaneHorizontalPlacement(state.planesData, nextPlane);
  if (!pose.ok) {
    showToast(pose.error, 'error');
    return;
  }

  viewer.applyPoseMatrix(pose.matrix4Elements, { viewPreset: 'iso' });
  state.hasCustomPose = true;
  state.activeHorizontalPlane = nextPlane;
  renderBendingBar();

  const segNames = pose.targetSegments.map((s) => s.label).join(' + ');
  showToast(
    `已将${nextPlane === 1 ? '平面 1（前两段·红）' : '平面 2（后两段·蓝）'}旋转至水平面：${segNames}`,
    'success'
  );
}

function clearBendingPlanesUI() {
  viewer.clearBendingPlanes();
  state.planesData = null;
  state.planesCreated = false;
  state.planesVisible = true;
  state.activeHorizontalPlane = null;
  state.lastDihedralInfo = null;
  renderBendingBar();
}

// ==================== 项目管理与 JSON 导入导出 ====================
function syncProjectFromStorage(projectId) {
  const loaded = loadProjectWithDraft(projectId);
  if (!loaded || !loaded.project) return;

  const idx = state.projects.findIndex((p) => p.id === projectId);
  if (idx >= 0) {
    state.projects[idx] = loaded.project;
  }
  state.savedAtMap.set(
    projectId,
    loaded.officialProject?.updatedAt || loaded.project.updatedAt
  );
  if (loaded.hasUnsavedDraft) {
    state.dirtyProjectIds.add(projectId);
  } else {
    state.dirtyProjectIds.delete(projectId);
  }
}

/**
 * 项目身份变更时的统一激活入口：重置编辑上下文、撤销栈、3D 高亮、橡皮擦隐藏记录及弯制/翻转模式
 * 所有切换/打开/新建/另存为/导入/载入示例/删除当前项目自动切换路径均收敛于此
 */
function setActiveProject(projectId) {
  state.activeProjectId = projectId;
  state.activeTarget = { type: 'main' };
  state.editingRawIndex = null;
  state.selectedPointRawIndex = null;
  state.undoStack = [];
  state.redoStack = [];
  viewer.highlightPoint(null);
  viewer.clearErasedLabels();
  if (state.bendingMode) toggleBendingMode(false);
  if (state.flipMode) toggleFlipMode(false);
}

function switchProject(projectId) {
  if (state.activeProjectId === projectId) return;
  const prev = getActiveProject();
  if (prev && state.dirtyProjectIds.has(prev.id)) {
    saveProjectDraft(prev);
  }
  setActiveProject(projectId);
  saveCurrentProjectId(projectId);
  syncProjectFromStorage(projectId);
  refreshAll({ autoFit: true });
}

/**
 * 直接新建一组空白坐标项目并切到新项目：
 * 若当前项目有未保存修改，先存草稿防丢并轻提示，不弹确认框打断
 */
function createNewBlankProject() {
  const prev = getActiveProject();
  const prevDirty = Boolean(prev && state.dirtyProjectIds.has(prev.id));

  const res = createAndSaveEmptyProject({
    existingProjects: state.projects,
    activeProject: prev,
    isActiveDirty: prevDirty,
  });

  const saved = res.project;
  state.projects.unshift(saved);
  state.savedAtMap.set(saved.id, saved.updatedAt);
  state.dirtyProjectIds.delete(saved.id);
  setActiveProject(saved.id);

  closeModal('modal-projects');
  refreshAll({ autoFit: true });

  if (res.savedDraftForPrevious && prev) {
    showToast(`「${prev.name}」未保存修改已存入草稿防丢，已新建空白项目「${saved.name}」`, 'info');
  } else {
    showToast(`已新建空白项目「${saved.name}」`, 'success');
  }
}

function openProjectNameModal(mode, projectId = null) {
  state.nameModalMode = mode;
  state.nameModalTargetId = projectId;
  if (mode === 'create') {
    dom.modalProjectNameTitle.textContent = '新建项目';
    dom.projectNameInput.value = `新建项目 ${state.projects.length + 1}`;
  } else if (mode === 'save-as') {
    const active = getActiveProject();
    dom.modalProjectNameTitle.textContent = '另存为新项目';
    dom.projectNameInput.value = `${active ? active.name : '未命名管道项目'} 副本`;
  } else {
    const target = state.projects.find((p) => p.id === projectId);
    dom.modalProjectNameTitle.textContent = '重命名项目';
    dom.projectNameInput.value = target ? target.name : '';
  }
  openModal('modal-project-name');
  setTimeout(() => {
    dom.projectNameInput.focus();
    dom.projectNameInput.select();
  }, 40);
}

function handleProjectNameSubmit(e) {
  e.preventDefault();
  const name = dom.projectNameInput.value.trim();
  if (!name) return;

  if (state.nameModalMode === 'create') {
    const prev = getActiveProject();
    if (prev && state.dirtyProjectIds.has(prev.id)) {
      saveProjectDraft(prev);
    }
    const proj = createEmptyProject(name);
    const saved = saveProject(proj, undefined, { clearDraft: true, prependToIndex: true });
    saveCurrentProjectId(saved.id);
    state.projects.unshift(saved);
    state.savedAtMap.set(saved.id, saved.updatedAt);
    state.dirtyProjectIds.delete(saved.id);
    setActiveProject(saved.id);
    closeModal('modal-project-name');
    refreshAll({ autoFit: true });
    showToast(`已创建项目「${name}」`, 'success');
  } else if (state.nameModalMode === 'save-as') {
    const active = getActiveProject();
    const copy = duplicateProject(active, name);
    const saved = saveProject(copy, undefined, { clearDraft: true, prependToIndex: true });
    saveCurrentProjectId(saved.id);
    state.projects.unshift(saved);
    state.savedAtMap.set(saved.id, saved.updatedAt);
    state.dirtyProjectIds.delete(saved.id);
    setActiveProject(saved.id);
    closeModal('modal-project-name');
    closeModal('modal-projects');
    refreshAll({ autoFit: true });
    showToast(`已另存为新项目「${saved.name}」并切换`, 'success');
  } else {
    const target = state.projects.find((p) => p.id === state.nameModalTargetId);
    if (target) {
      target.name = name;
      if (state.dirtyProjectIds.has(target.id)) {
        // 项目已有未保存修改：名称写入草稿，等用户点保存统一转正
        markProjectDirtyAndSaveDraft(target);
        showToast('项目名称已更新（请点击保存生效）', 'success');
      } else {
        target.updatedAt = new Date().toISOString();
        const saved = saveProject(target);
        target.updatedAt = saved.updatedAt;
        state.savedAtMap.set(target.id, saved.updatedAt);
        renderSaveStatus();
              renderAllProjectLists();
        showToast('项目名称已修改并保存', 'success');
      }
    }
    closeModal('modal-project-name');
  }
}

function deleteProjectById(projectId) {
  if (state.projects.length <= 1) {
    showToast('至少需要保留一个项目，可新建后再删除', 'error');
    return;
  }
  const target = state.projects.find((p) => p.id === projectId);
  if (!target) return;
  if (!window.confirm(`确定要删除项目「${target.name}」吗？此操作不可撤销。`)) return;

  const wasActive = state.activeProjectId === projectId;
  deleteProjectRecord(projectId);
  state.projects = state.projects.filter((p) => p.id !== projectId);
  state.dirtyProjectIds.delete(projectId);
  state.savedAtMap.delete(projectId);

  if (wasActive) {
    setActiveProject(state.projects[0].id);
    saveCurrentProjectId(state.activeProjectId);
    syncProjectFromStorage(state.activeProjectId);
  }
  refreshAll({ autoFit: wasActive });
  showToast(`已删除项目「${target.name}」`, 'info');
}

/**
 * 统一构造项目列表视图数据（面板直列「已保存」列表与「项目管理」弹窗共用）
 */
function buildProjectListViewModels() {
  return state.projects.map((p) => {
    const net = analyzePipeNetwork(p.points);
    const savedIso = state.savedAtMap.get(p.id) || p.updatedAt;
    return {
      id: p.id,
      name: p.name,
      isActive: p.id === state.activeProjectId,
      isDirty: state.dirtyProjectIds.has(p.id),
      pointCount: net.points.length,
      segmentCount: net.segments.length,
      branchCount: net.branches.length,
      totalLength: net.totalLength,
      totalLengthText: formatMm(net.totalLength),
      savedAtText: formatDateTime(savedIso),
    };
  });
}

/**
 * 统一项目列表渲染函数：面板「已保存」列表与弹窗「项目管理」列表共用同一套渲染逻辑
 */
function renderProjectListInto(container, viewModels, { compact = false } = {}) {
  if (!container) return;
  container.innerHTML = '';

  for (const vm of viewModels) {
    const item = document.createElement('div');
    item.className = `pm-item ${vm.isActive ? 'is-active' : ''} ${compact ? 'pm-item-compact' : ''}`;
    item.setAttribute('role', 'listitem');
    item.dataset.projectId = vm.id;

    const metaLine = compact
      ? `${vm.pointCount} 点 · 总长 ${vm.totalLengthText} · ${vm.savedAtText}`
      : `${vm.pointCount} 点 · ${vm.segmentCount} 段 · ${vm.branchCount} 分支 · 总长 ${vm.totalLengthText} · 保存于 ${vm.savedAtText}`;

    item.innerHTML = `
      <div class="pm-info">
        <div class="pm-name">
          <span class="pm-name-text">${escapeHtml(vm.name)}</span>
          ${vm.isActive ? '<span class="pm-badge">当前</span>' : ''}
          ${vm.isDirty ? '<span class="pm-badge pm-badge-dirty">未保存</span>' : ''}
        </div>
        <div class="pm-meta">${metaLine}</div>
      </div>
      <div class="pm-actions">
        <button type="button" class="btn btn-sm ${vm.isActive ? 'btn-ghost' : 'btn-primary'}" data-pm-action="open" data-id="${escapeHtml(vm.id)}" ${vm.isActive ? 'disabled title="当前已打开"' : 'title="打开该项目"'}>打开</button>
        <button type="button" class="btn btn-sm btn-ghost" data-pm-action="export" data-id="${escapeHtml(vm.id)}" title="导出该项目 JSON">导出</button>
        <button type="button" class="btn btn-sm btn-ghost" data-pm-action="rename" data-id="${escapeHtml(vm.id)}" title="重命名项目">改名</button>
        <button type="button" class="btn btn-sm btn-danger-ghost" data-pm-action="delete" data-id="${escapeHtml(vm.id)}" title="删除项目">删除</button>
      </div>
    `;
    container.appendChild(item);
  }
}

function renderAllProjectLists() {
  const viewModels = buildProjectListViewModels();
  if (dom.savedProjectsCount) {
    dom.savedProjectsCount.textContent = String(viewModels.length);
  }
  renderProjectListInto(dom.savedProjectsList, viewModels, { compact: true });
  renderProjectListInto(dom.projectManagerList, viewModels, { compact: false });
}

function handleProjectListAction(e, { closeProjectsModal = false } = {}) {
  const btn = e.target.closest('[data-pm-action]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.pmAction;
  const id = btn.dataset.id;
  if (!id) return;

  if (action === 'open') {
    switchProject(id);
    if (closeProjectsModal) closeModal('modal-projects');
  } else if (action === 'export') {
    openExportModal(id);
  } else if (action === 'rename') {
    openProjectNameModal('rename', id);
  } else if (action === 'delete') {
    deleteProjectById(id);
  }
}

function openExportModal(projectId = null) {
  const targetId = projectId || state.activeProjectId;
  const res = exportProjectToJSONById(targetId, state.projects);
  if (!res.ok) {
    showToast(res.error || '未找到可导出的项目', 'error');
    return;
  }
  state.exportingProjectId = res.project.id;
  state.exportingProjectName = res.project.name;
  if (dom.modalExportTitle) {
    dom.modalExportTitle.textContent = `导出项目 JSON — ${res.project.name}`;
  }
  dom.exportJsonTextarea.value = res.json;
  openModal('modal-export');
}

async function copyExportJSON() {
  const text = dom.exportJsonTextarea.value;
  try {
    await navigator.clipboard.writeText(text);
    showToast('JSON 已复制到剪贴板', 'success');
  } catch {
    dom.exportJsonTextarea.select();
    document.execCommand('copy');
    showToast('JSON 已复制到剪贴板', 'success');
  }
}

function downloadExportJSON() {
  const targetName = state.exportingProjectName || getActiveProject()?.name || 'pipe3d';
  const text = dom.exportJsonTextarea.value;
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = targetName.replace(/[\\/:*?"<>|]/g, '_');
  a.href = url;
  a.download = `${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`已开始下载 ${safeName}.json`, 'success');
}

function openImportModal() {
  dom.importJsonTextarea.value = '';
  dom.importFileName.textContent = '';
  dom.importFileInput.value = '';
  dom.importErrorMsg.classList.add('hidden');
  openModal('modal-import');
}

function confirmImportJSON() {
  const prev = getActiveProject();
  const prevDirty = Boolean(prev && state.dirtyProjectIds.has(prev.id));
  const res = importAndSaveProjectJSON(dom.importJsonTextarea.value, undefined, {
    activeProject: prev,
    isActiveDirty: prevDirty,
  });
  if (!res.ok) {
    dom.importErrorMsg.textContent = res.error;
    dom.importErrorMsg.classList.remove('hidden');
    return;
  }

  const saved = res.project;
  state.projects.unshift(saved);
  state.savedAtMap.set(saved.id, saved.updatedAt);
  state.dirtyProjectIds.delete(saved.id);
  setActiveProject(saved.id);
  closeModal('modal-import');
  closeModal('modal-projects');
  refreshAll({ autoFit: true });
  showToast(`成功导入项目「${saved.name}」（${saved.points.length} 个点）`, 'success');
}

function restoreDemoProject() {
  const prev = getActiveProject();
  if (prev && state.dirtyProjectIds.has(prev.id)) {
    saveProjectDraft(prev);
  }
  const demo = createDemoProject();
  demo.id = `demo_${Date.now().toString(36)}`;
  const saved = saveProject(demo, undefined, { clearDraft: true, prependToIndex: true });
  saveCurrentProjectId(saved.id);
  state.projects.unshift(saved);
  state.savedAtMap.set(saved.id, saved.updatedAt);
  state.dirtyProjectIds.delete(saved.id);
  setActiveProject(saved.id);
  closeModal('modal-projects');
  refreshAll({ autoFit: true });
  showToast('已载入内置示例项目', 'success');
}

// ==================== 事件绑定 ====================
function bindEvents() {
  // 顶部栏
  dom.btnNewProject.addEventListener('click', () => createNewBlankProject());
  dom.btnSaveAsProject.addEventListener('click', () => openProjectNameModal('save-as'));
  dom.btnProjectsModal.addEventListener('click', () => {
    renderAllProjectLists();
    openModal('modal-projects');
  });
  dom.btnImportJson.addEventListener('click', openImportModal);
  dom.btnExportJson.addEventListener('click', () => openExportModal());
  dom.btnBendingMode.addEventListener('click', () => toggleBendingMode());
  dom.btnFlipMode.addEventListener('click', () => toggleFlipMode());

  // 移动端抽屉开关与面板项目区（保存 / 新建 / 导入 / 已保存列表）
  dom.btnSaveProject.addEventListener('click', saveCurrentProject);
  dom.btnSidebarNewProject.addEventListener('click', () => createNewBlankProject());
  dom.btnSidebarImportJson.addEventListener('click', openImportModal);
  dom.btnToggleSavedList.addEventListener('click', () => {
    state.savedListCollapsed = !state.savedListCollapsed;
    dom.savedProjectsBox.classList.toggle('is-collapsed', state.savedListCollapsed);
    dom.btnToggleSavedList.setAttribute('aria-expanded', String(!state.savedListCollapsed));
    dom.btnToggleSavedList.textContent = state.savedListCollapsed ? '展开' : '收起';
  });
  dom.savedProjectsList.addEventListener('click', (e) =>
    handleProjectListAction(e, { closeProjectsModal: false })
  );
  const toggleMobileSidebar = (open) => {
    dom.sidebar.classList.toggle('mobile-open', open);
  };
  dom.btnToggleSidebar.addEventListener('click', () => {
    toggleMobileSidebar(!dom.sidebar.classList.contains('mobile-open'));
  });
  dom.btnMobileFab.addEventListener('click', () => toggleMobileSidebar(true));
  dom.btnCloseSidebar.addEventListener('click', () => toggleMobileSidebar(false));

  // 坐标模式切换
  dom.modeAbs.addEventListener('click', () => {
    state.inputMode = 'abs';
    renderInputHeaderAndPreview();
  });
  dom.modeRel.addEventListener('click', () => {
    state.inputMode = 'rel';
    renderInputHeaderAndPreview();
  });
  dom.btnBackToMain.addEventListener('click', () => {
    state.activeTarget = { type: 'main' };
    renderInputHeaderAndPreview();
    renderStatsAndList();
  });

  // 坐标表单与实时预览
  [dom.inputX, dom.inputY, dom.inputZ].forEach((inp) => {
    inp.addEventListener('input', updateLiveInputPreview);
  });
  dom.pointForm.addEventListener('submit', (e) => {
    e.preventDefault();
    addPointFromInputs();
  });
  dom.btnClearInputs.addEventListener('click', () => {
    dom.inputX.value = '';
    dom.inputY.value = '';
    dom.inputZ.value = '';
    updateLiveInputPreview();
    dom.inputX.focus();
  });

  // 相对模式快捷步进按钮
  dom.quickStepBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.qstep-btn');
    if (!btn) return;
    const step = Math.abs(parseInputNumber(dom.quickStepVal.value)) || 500;
    const sign = Number(btn.dataset.sign);
    const axis = btn.dataset.axis;
    const delta = { dx: 0, dy: 0, dz: 0 };
    if (axis === 'x') delta.dx = sign * step;
    if (axis === 'y') delta.dy = sign * step;
    if (axis === 'z') delta.dz = sign * step;
    addPointFromInputs(delta);
  });

  // 历史与清空
  dom.btnUndo.addEventListener('click', undo);
  dom.btnRedo.addEventListener('click', redo);
  dom.btnClearPoints.addEventListener('click', () => {
    const proj = getActiveProject();
    if (!proj || proj.points.length === 0) return;
    if (!window.confirm('确定清空当前项目的所有坐标点吗？（可通过撤销恢复）')) return;
    pushUndoSnapshot();
    proj.points = [];
    state.activeTarget = { type: 'main' };
    state.editingRawIndex = null;
    markProjectDirtyAndSaveDraft(proj);
    refreshAll();
  });

  // 列表委托事件
  dom.pointsListContainer.addEventListener('click', (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      e.stopPropagation();
      const action = actionEl.dataset.action;
      if (action === 'add-branch') {
        startNewBranchFromMainPoint(Number(actionEl.dataset.mainIndex));
      } else if (action === 'edit-point') {
        state.editingRawIndex = Number(actionEl.dataset.rawIndex);
        renderStatsAndList();
      } else if (action === 'cancel-edit') {
        state.editingRawIndex = null;
        renderStatsAndList();
      } else if (action === 'delete-point') {
        deletePointByRawIndex(Number(actionEl.dataset.rawIndex));
      } else if (action === 'target-main') {
        state.activeTarget = { type: 'main' };
        renderInputHeaderAndPreview();
        renderStatsAndList();
      } else if (action === 'target-branch') {
        state.activeTarget = {
          type: 'branch',
          branchId: Number(actionEl.dataset.branchId),
          parentIndex: Number(actionEl.dataset.parentIndex),
        };
        renderInputHeaderAndPreview();
        renderStatsAndList();
      } else if (action === 'delete-branch') {
        deleteBranch(Number(actionEl.dataset.branchId));
      }
      return;
    }

    // 点击点行在 3D 视图中高亮该节点
    const row = e.target.closest('.point-row');
    if (row) {
      const rawIdx = Number(row.dataset.rawIndex);
      if (state.selectedPointRawIndex === rawIdx) {
        state.selectedPointRawIndex = null;
        viewer.highlightPoint(null);
      } else {
        state.selectedPointRawIndex = rawIdx;
        const pt = state.network.points[rawIdx];
        viewer.highlightPoint(pt || null);
      }
      renderStatsAndList();
    }
  });

  // 3D 视图显示开关
  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.toggle;
      const active = !btn.classList.contains('active');
      btn.classList.toggle('active', active);
      viewer.setDisplayOptions({ [key]: active });
    });
  });

  // 橡皮擦开关（独立逻辑，不走 data-toggle）；关闭橡皮擦时恢复全部被擦标注
  if (dom.btnEraser) {
    dom.btnEraser.addEventListener('click', () => {
      state.eraserMode = !state.eraserMode;
      dom.btnEraser.classList.toggle('active', state.eraserMode);
      viewer.setEraserMode(state.eraserMode);
      if (!state.eraserMode) {
        viewer.clearErasedLabels();
      }
    });
  }

  // 管道直径调节（mm）
  dom.pipeDiameterSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    dom.pipeDiameterValue.textContent = `${Math.round(val)} mm`;
    viewer.setDisplayOptions({ pipeDiameter: val });
  });

  // 3D 标注大小微调（0.1× ~ 0.5×）
  dom.labelScaleSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    dom.labelScaleValue.textContent = `${val.toFixed(1)}×`;
    viewer.setLabelScale(val);
  });

  // 主管道自定义颜色（预设色点 + 取色器，立即生效并持久化）
  dom.pipeColorSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('.pipe-color-swatch[data-pipe-color]');
    if (!btn) return;
    applyPipeColor(btn.dataset.pipeColor);
  });
  dom.pipeColorInput.addEventListener('input', (e) => {
    applyPipeColor(e.target.value);
  });
  dom.pipeColorInput.addEventListener('change', (e) => {
    applyPipeColor(e.target.value);
  });

  // 视角预设与重置（走 fitAll）
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => viewer.setPresetView(btn.dataset.view));
  });
  dom.btnResetView.addEventListener('click', () => {
    viewer.clearErasedLabels();
    viewer.fitAll();
  });

  // 弯制模式操作栏
  dom.btnBendingCollapse.addEventListener('click', () => {
    const collapsed = dom.bendingBar.classList.toggle('collapsed');
    dom.btnBendingCollapse.textContent = collapsed ? '展开' : '折叠';
    dom.btnBendingCollapse.setAttribute('aria-expanded', String(!collapsed));
  });
  dom.btnBendHorizontal.addEventListener('click', openHorizontalPlacementModal);
  dom.btnBendPlanes.addEventListener('click', handleCreateBendingPlanes);
  dom.btnBendSwitchPlane.addEventListener('click', handleSwitchHorizontalPlane);
  dom.btnBendTogglePlanes.addEventListener('click', () => {
    state.planesVisible = !state.planesVisible;
    viewer.setPlanesVisible(state.planesVisible);
    renderBendingBar();
  });
  dom.btnBendResetPose.addEventListener('click', () => {
    viewer.resetPose();
    state.hasCustomPose = false;
    state.activeHorizontalPlane = null;
    viewer.fitAll();
    renderBendingBar();
    showToast('已恢复原始空间姿态', 'info');
  });
  dom.btnBendClear.addEventListener('click', () => {
    const hadPlanePose = state.activeHorizontalPlane !== null;
    viewer.clearBendingSelection();
    clearBendingPlanesUI();
    if (hadPlanePose) {
      viewer.resetPose();
      state.hasCustomPose = false;
      viewer.fitAll('iso');
      renderBendingBar();
    }
  });
  dom.btnBendExit.addEventListener('click', () => toggleBendingMode(false));

  // 翻转模式操作栏
  dom.flipAssign.addEventListener('click', (e) => {
    const btn = e.target.closest('.flip-assign-btn[data-seg][data-axis]');
    if (!btn) return;
    const segIdx = Number(btn.dataset.seg);
    const axis = String(btn.dataset.axis || '').toUpperCase();
    if ((segIdx === 0 || segIdx === 1) && ['X', 'Y', 'Z'].includes(axis)) {
      state.flipAssign[segIdx] = axis;
      renderFlipBar();
    }
  });
  dom.btnFlipApply.addEventListener('click', handleApplyFlip);
  dom.btnFlipResetPose.addEventListener('click', () => {
    viewer.resetPose();
    state.hasCustomPose = false;
    state.flipAssignSegKey = '';
    state.flipStatusMessage = null;
    viewer.fitAll();
    renderFlipBar();
    showToast('已恢复原始空间姿态', 'info');
  });
  dom.btnFlipClear.addEventListener('click', () => {
    state.flipStatusMessage = null;
    viewer.clearBendingSelection();
  });
  dom.btnFlipExit.addEventListener('click', () => toggleFlipMode(false));

  // 项目管理弹窗内按钮（与面板项目区共用同一套处理逻辑）
  dom.btnModalNewProject.addEventListener('click', () => createNewBlankProject());
  dom.btnModalSaveAs.addEventListener('click', () => openProjectNameModal('save-as'));
  dom.btnModalImport.addEventListener('click', openImportModal);
  dom.btnModalExport.addEventListener('click', () => openExportModal());
  dom.btnModalRestoreDemo.addEventListener('click', restoreDemoProject);

  dom.projectManagerList.addEventListener('click', (e) =>
    handleProjectListAction(e, { closeProjectsModal: true })
  );

  dom.formProjectName.addEventListener('submit', handleProjectNameSubmit);
  dom.btnCopyJson.addEventListener('click', copyExportJSON);
  dom.btnDownloadJson.addEventListener('click', downloadExportJSON);
  dom.btnConfirmImport.addEventListener('click', confirmImportJSON);

  dom.importFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    dom.importFileName.textContent = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      dom.importJsonTextarea.value = String(reader.result || '');
      dom.importErrorMsg.classList.add('hidden');
    };
    reader.readAsText(file, 'utf-8');
  });

  // 设置面板：点击「设置」展开/收起，点击面板外或按 Esc 收起
  dom.btnHelp.addEventListener('click', () => openModal('modal-help'));
  dom.btnSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = dom.settingsPanel.classList.contains('hidden');
    dom.settingsPanel.classList.toggle('hidden', !willOpen);
    dom.btnSettings.setAttribute('aria-expanded', String(willOpen));
    dom.btnSettings.classList.toggle('active', willOpen);
  });
  dom.settingsPanel.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => {
    if (!dom.settingsPanel.classList.contains('hidden') && !dom.settingsPanel.contains(e.target)) {
      dom.settingsPanel.classList.add('hidden');
      dom.btnSettings.setAttribute('aria-expanded', 'false');
      dom.btnSettings.classList.remove('active');
    }
  });

  // 通用弹窗关闭
  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.closeModal));
  });

  // 全局快捷键：Ctrl+S / Ctrl+Z / Ctrl+Y / Escape
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentProject();
      return;
    }

    const isTyping =
      document.activeElement &&
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);

    if (e.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      return;
    }

    if (!isTyping && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (!isTyping && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    }
  });
}

// ==================== 工具函数 ====================
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

function formatTimeHMS(iso) {
  if (!iso) return '--:--:--';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return '--:--:--';
  }
}

function formatDateTime(iso) {
  if (!iso) return '-';
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '-';
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

init();
