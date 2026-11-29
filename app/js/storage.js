/**
 * 管道 3D 模拟器 — 项目管理、独立 localStorage 持久化、草稿防丢、旧版数据迁移、内置示例、JSON 导入/导出
 *
 * 存储结构（v1.2.2）：
 * - 索引键：pipe3d.projects.index -> [{ id, name, updatedAt }]
 * - 单项目键：pipe3d.project.<id> -> 完整项目 JSON（仅保存当前项目时写入，绝不重写其他项目）
 * - 当前选中键：pipe3d.currentId -> <id>
 * - 编辑草稿键：pipe3d.draft.<id> -> 编辑中草稿 JSON（与正式记录分离，保存转正后清除）
 *
 * 兼容旧版整包键（启动自动无损迁移，校验通过后才删除旧键）：
 * - pipe3d_simulator_projects_v1
 * - pipe3d_simulator_active_project_v1
 */

import { MAIN_PIPE_COLOR, normalizePipeColor, normalizePoints } from './geometry.js';

export const LEGACY_STORAGE_KEY = 'pipe3d_simulator_projects_v1';
export const LEGACY_ACTIVE_ID_KEY = 'pipe3d_simulator_active_project_v1';

export const PROJECTS_INDEX_KEY = 'pipe3d.projects.index';
export const CURRENT_ID_KEY = 'pipe3d.currentId';
export const PROJECT_KEY_PREFIX = 'pipe3d.project.';
export const DRAFT_KEY_PREFIX = 'pipe3d.draft.';
export const PIPE_COLOR_SETTING_KEY = 'pipe3d.settings.pipeColor';

/**
 * 读取主管道显示颜色设置（独立显示设置键，不进入项目 JSON）
 */
export function loadPipeColorSetting(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(PIPE_COLOR_SETTING_KEY);
    return normalizePipeColor(raw, MAIN_PIPE_COLOR);
  } catch {
    return MAIN_PIPE_COLOR;
  }
}

/**
 * 保存主管道显示颜色设置至 localStorage（pipe3d.settings.pipeColor）
 */
export function savePipeColorSetting(color, storage = globalThis.localStorage) {
  const normalized = normalizePipeColor(color, MAIN_PIPE_COLOR);
  try {
    storage?.setItem(PIPE_COLOR_SETTING_KEY, normalized);
  } catch (err) {
    console.warn('保存管道颜色设置失败:', err);
  }
  return normalized;
}

export function getProjectStorageKey(projectId) {
  return `${PROJECT_KEY_PREFIX}${projectId}`;
}

export function getDraftStorageKey(projectId) {
  return `${DRAFT_KEY_PREFIX}${projectId}`;
}

export function generateProjectId() {
  return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 克隆单个点对象（用于旧版迁移时逐字保留坐标与分支字段）
 */
function clonePointVerbatim(pt) {
  const out = {
    x: Number(pt.x),
    y: Number(pt.y),
    z: Number(pt.z),
  };
  if (pt.branchId !== undefined && pt.branchId !== null) {
    out.branchId = Number(pt.branchId);
  }
  if (pt.parentIndex !== undefined && pt.parentIndex !== null) {
    out.parentIndex = Number(pt.parentIndex);
  }
  return out;
}

function isValidRawPoint(pt) {
  return (
    pt &&
    typeof pt === 'object' &&
    Number.isFinite(Number(pt.x)) &&
    Number.isFinite(Number(pt.y)) &&
    Number.isFinite(Number(pt.z))
  );
}

/**
 * 内置示例项目（mm 毫米尺度）：涵盖水平直管、XY水平斜管、Z爬坡斜管、空间转弯、竖直立管（主管道总长约 9145 mm，适合弯制模式三段成面测试）以及 2 条不同颜色三通分支
 */
export function createDemoProject() {
  const now = new Date().toISOString();
  return {
    id: 'demo_pipe3d_v1_mm',
    name: '示例管路（含斜管·爬坡·立管·三通分支）',
    points: [
      // 主管道（6点5段，单位 mm，总长约 9145 mm）
      { x: 0, y: 0, z: 0 },          // #0 起点
      { x: 2000, y: 0, z: 0 },       // #1 沿 X 水平直段（长 2000 mm）
      { x: 3500, y: 1500, z: 0 },    // #2 XY 水平斜管（触发红X/绿Y/橙闭合辅助线）
      { x: 3500, y: 3000, z: 1200 }, // #3 YZ 爬坡段（触发橙水平投影/蓝Z辅助线与坡度角）
      { x: 2000, y: 4000, z: 1200 }, // #4 空间折弯段（与段2-3-4构成非共面三段，弯制模式可直接建平面测二面角）
      { x: 2000, y: 4000, z: 2500 }, // #5 竖直立管段（长 1300 mm）
      // 分支 1：从主管道 #1 (2000, 0, 0) 分出三通
      { x: 2000, y: -1500, z: 0, branchId: 1, parentIndex: 1 },
      { x: 3000, y: -2500, z: 800, branchId: 1, parentIndex: 1 },
      // 分支 2：从主管道 #3 (3500, 3000, 1200) 分出三通
      { x: 5000, y: 3000, z: 1200, branchId: 2, parentIndex: 3 },
      { x: 5000, y: 4000, z: 2000, branchId: 2, parentIndex: 3 },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

export function createEmptyProject(name) {
  const now = new Date().toISOString();
  return {
    id: generateProjectId(),
    name: (name || '未命名管道项目').trim(),
    points: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 为新建空白项目生成不重名的默认名称
 */
export function generateNextProjectName(existingProjects = [], baseName = '新建项目') {
  const used = new Set(
    (Array.isArray(existingProjects) ? existingProjects : [])
      .map((p) => (p && typeof p.name === 'string' ? p.name.trim() : ''))
      .filter(Boolean)
  );
  let seq = Math.max(1, used.size + 1);
  while (used.has(`${baseName} ${seq}`)) {
    seq += 1;
  }
  return `${baseName} ${seq}`;
}

/**
 * 新建空白项目并落盘为独立记录，同时切为当前项目：
 * 若当前项目有未保存修改，先存草稿防丢（不弹确认框、不覆盖正式记录）
 */
export function createAndSaveEmptyProject(options = {}, storage = globalThis.localStorage) {
  const {
    name = '',
    existingProjects = null,
    activeProject = null,
    isActiveDirty = false,
  } = options;

  let savedDraftForPrevious = false;
  if (activeProject && isActiveDirty) {
    saveProjectDraft(activeProject, storage);
    savedDraftForPrevious = true;
  }

  const refList = Array.isArray(existingProjects) ? existingProjects : loadProjectsIndex(storage);
  const resolvedName =
    typeof name === 'string' && name.trim()
      ? name.trim()
      : generateNextProjectName(refList);

  const emptyProj = createEmptyProject(resolvedName);
  const saved = saveProject(emptyProj, storage, { clearDraft: true, prependToIndex: true });
  saveCurrentProjectId(saved.id, storage);

  return {
    project: saved,
    savedDraftForPrevious,
  };
}

/**
 * 将已有项目另存为独立新项目（深拷贝坐标点，不改动原项目）
 */
export function duplicateProject(sourceProject, name) {
  const now = new Date().toISOString();
  const baseName = (sourceProject?.name || '未命名管道项目').trim();
  const targetName = (name || `${baseName} 副本`).trim() || `${baseName} 副本`;
  const clonedPoints = normalizePoints(sourceProject?.points || []).map((p) => ({ ...p }));
  return {
    id: generateProjectId(),
    name: targetName,
    points: clonedPoints,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 校验并规范化外部导入的项目 JSON
 */
export function parseImportedProjectJSON(jsonText) {
  if (!jsonText || !jsonText.trim()) {
    return { ok: false, error: '请输入 JSON 内容' };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return { ok: false, error: `JSON 语法解析失败：${err.message}` };
  }

  // 支持单项目对象，也兼容直接粘贴 points 数组
  let obj = parsed;
  if (Array.isArray(parsed)) {
    obj = { name: '导入的管道项目', points: parsed };
  }

  if (!obj || typeof obj !== 'object') {
    return { ok: false, error: 'JSON 根节点必须是项目对象' };
  }

  if (!Array.isArray(obj.points)) {
    return { ok: false, error: '缺少有效的 points 数组字段' };
  }

  // 检查每个点是否包含合法数值 x, y, z
  for (let i = 0; i < obj.points.length; i++) {
    const p = obj.points[i];
    if (!p || typeof p !== 'object') {
      return { ok: false, error: `第 ${i + 1} 个坐标点格式无效` };
    }
    if (!Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y)) || !Number.isFinite(Number(p.z))) {
      return { ok: false, error: `第 ${i + 1} 个坐标点缺少有效数值 x / y / z` };
    }
  }

  const now = new Date().toISOString();
  const normalized = normalizePoints(obj.points);

  const project = {
    id: generateProjectId(),
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '导入的管道项目',
    points: normalized,
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
    updatedAt: now,
  };

  return { ok: true, project };
}

/**
 * 导出严格符合规格的项目 JSON 字符串（所见即所得，使用当前传入项目点列）
 */
export function serializeProjectToJSON(project) {
  const payload = {
    id: project.id,
    name: project.name,
    points: normalizePoints(project.points).map((p) => {
      if (p.branchId && p.branchId >= 1) {
        return {
          x: p.x,
          y: p.y,
          z: p.z,
          branchId: p.branchId,
          parentIndex: p.parentIndex,
        };
      }
      return { x: p.x, y: p.y, z: p.z };
    }),
    createdAt: project.createdAt || new Date().toISOString(),
    updatedAt: project.updatedAt || new Date().toISOString(),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 导出指定项目 ID 的 JSON（严格导出目标项目自己的点列，而非当前打开项目）
 */
export function exportProjectToJSONById(
  projectId,
  projectsList = null,
  storage = globalThis.localStorage
) {
  if (!projectId) {
    return { ok: false, error: '缺少项目 ID' };
  }

  let target = null;
  if (Array.isArray(projectsList)) {
    target = projectsList.find((p) => p && p.id === projectId) || null;
  }
  if (!target && storage) {
    const loaded = loadProjectWithDraft(projectId, storage);
    target = loaded?.project || null;
  }

  if (!target) {
    return { ok: false, error: '未找到指定项目' };
  }

  return {
    ok: true,
    project: target,
    json: serializeProjectToJSON(target),
  };
}

/**
 * 解析并导入 JSON 成为一条新的已保存项目（沿用既有解析与校验逻辑，不改格式）
 */
export function importAndSaveProjectJSON(
  jsonText,
  storage = globalThis.localStorage,
  options = {}
) {
  const res = parseImportedProjectJSON(jsonText);
  if (!res.ok) {
    return res;
  }

  const { activeProject = null, isActiveDirty = false } = options;
  if (activeProject && isActiveDirty) {
    saveProjectDraft(activeProject, storage);
  }

  const saved = saveProject(res.project, storage, {
    clearDraft: true,
    prependToIndex: true,
  });
  saveCurrentProjectId(saved.id, storage);

  return {
    ok: true,
    project: saved,
  };
}

// ==================== 独立分项存储 API ====================

/**
 * 读取项目索引：pipe3d.projects.index -> [{ id, name, updatedAt }]
 */
export function loadProjectsIndex(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(PROJECTS_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && item.id)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name || '未命名管道项目'),
        updatedAt: String(item.updatedAt || ''),
      }));
  } catch {
    return [];
  }
}

/**
 * 写入项目索引：pipe3d.projects.index
 */
export function writeProjectsIndex(index, storage = globalThis.localStorage) {
  const clean = (Array.isArray(index) ? index : [])
    .filter((item) => item && item.id)
    .map((item) => ({
      id: String(item.id),
      name: String(item.name || '未命名管道项目'),
      updatedAt: String(item.updatedAt || ''),
    }));
  storage?.setItem(PROJECTS_INDEX_KEY, JSON.stringify(clean));
  return clean;
}

/**
 * 读取当前选中项目 ID：pipe3d.currentId
 */
export function loadCurrentProjectId(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(CURRENT_ID_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * 保存当前选中项目 ID：仅写 pipe3d.currentId
 */
export function saveCurrentProjectId(projectId, storage = globalThis.localStorage) {
  try {
    if (projectId) {
      storage?.setItem(CURRENT_ID_KEY, String(projectId));
    }
  } catch (err) {
    console.warn('保存当前项目 ID 失败:', err);
  }
}

/**
 * 读取单个项目的正式记录：pipe3d.project.<id>
 */
export function loadProject(projectId, storage = globalThis.localStorage) {
  if (!projectId) return null;
  try {
    const raw = storage?.getItem(getProjectStorageKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.points)) {
      return null;
    }
    const now = new Date().toISOString();
    return {
      id: String(parsed.id || projectId),
      name: String(parsed.name || '未命名管道项目'),
      points: normalizePoints(parsed.points),
      createdAt: String(parsed.createdAt || now),
      updatedAt: String(parsed.updatedAt || now),
    };
  } catch {
    return null;
  }
}

/**
 * 单独保存一个项目到正式记录：
 * - 只写 pipe3d.project.<id> 与更新索引 pipe3d.projects.index
 * - 绝不读写其他项目的 pipe3d.project.<otherId>
 * - 默认清除该项目的编辑草稿 pipe3d.draft.<id>
 */
export function saveProject(project, storage = globalThis.localStorage, options = {}) {
  const { clearDraft = true, prependToIndex = false } = options;
  if (!project || !project.id) {
    throw new Error('saveProject 需要有效的 project.id');
  }

  const now = project.updatedAt || new Date().toISOString();
  const record = {
    id: String(project.id),
    name: String(project.name || '未命名管道项目').trim() || '未命名管道项目',
    points: normalizePoints(project.points || []),
    createdAt: String(project.createdAt || now),
    updatedAt: String(now),
  };

  // 1. 仅写入当前项目这一条记录
  storage?.setItem(getProjectStorageKey(record.id), JSON.stringify(record));

  // 2. 更新索引中对应条目，不触碰其他项目记录
  const index = loadProjectsIndex(storage);
  const entry = {
    id: record.id,
    name: record.name,
    updatedAt: record.updatedAt,
  };
  const existingIdx = index.findIndex((item) => item.id === record.id);
  if (existingIdx >= 0) {
    index[existingIdx] = entry;
  } else if (prependToIndex) {
    index.unshift(entry);
  } else {
    index.push(entry);
  }
  writeProjectsIndex(index, storage);

  // 3. 保存转正后清掉该项目草稿
  if (clearDraft) {
    clearProjectDraft(record.id, storage);
  }

  return record;
}

/**
 * 删除单个项目记录与草稿，并从索引移除（绝不重写其他项目记录）
 */
export function deleteProjectRecord(projectId, storage = globalThis.localStorage) {
  if (!projectId) return;
  try {
    storage?.removeItem(getProjectStorageKey(projectId));
    storage?.removeItem(getDraftStorageKey(projectId));
    const nextIndex = loadProjectsIndex(storage).filter((item) => item.id !== projectId);
    writeProjectsIndex(nextIndex, storage);
  } catch (err) {
    console.warn('删除项目存储记录失败:', err);
  }
}

// ==================== 草稿防丢 API ====================

/**
 * 自动保存编辑中草稿到 pipe3d.draft.<id>（与正式记录完全分离）
 * 保证草稿时间戳严格晚于正式记录的 updatedAt，避免同毫秒冲突
 */
export function saveProjectDraft(project, storage = globalThis.localStorage) {
  if (!project || !project.id) return null;

  let officialMs = 0;
  try {
    const officialRaw = storage?.getItem(getProjectStorageKey(project.id));
    if (officialRaw) {
      const officialParsed = JSON.parse(officialRaw);
      const parsedMs = Date.parse(officialParsed?.updatedAt);
      if (Number.isFinite(parsedMs)) {
        officialMs = parsedMs;
      }
    }
  } catch {
    // 忽略解析异常
  }

  const draftMs = Math.max(Date.now(), officialMs + 1);
  const draftUpdatedAt = new Date(draftMs).toISOString();

  const draft = {
    id: String(project.id),
    name: String(project.name || '未命名管道项目').trim() || '未命名管道项目',
    points: normalizePoints(project.points || []),
    createdAt: String(project.createdAt || draftUpdatedAt),
    updatedAt: draftUpdatedAt,
  };

  try {
    storage?.setItem(getDraftStorageKey(project.id), JSON.stringify(draft));
  } catch (err) {
    console.warn('保存草稿失败:', err);
  }
  return draft;
}

/**
 * 读取指定项目的草稿：pipe3d.draft.<id>
 */
export function loadProjectDraft(projectId, storage = globalThis.localStorage) {
  if (!projectId) return null;
  try {
    const raw = storage?.getItem(getDraftStorageKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.points)) {
      return null;
    }
    return {
      id: String(parsed.id || projectId),
      name: String(parsed.name || '未命名管道项目'),
      points: normalizePoints(parsed.points),
      createdAt: String(parsed.createdAt || ''),
      updatedAt: String(parsed.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

/**
 * 清除指定项目的草稿：pipe3d.draft.<id>
 */
export function clearProjectDraft(projectId, storage = globalThis.localStorage) {
  if (!projectId) return;
  try {
    storage?.removeItem(getDraftStorageKey(projectId));
  } catch (err) {
    console.warn('清除草稿失败:', err);
  }
}

/**
 * 判断草稿是否严格比正式记录更新
 */
export function isDraftNewerThanOfficial(draft, official) {
  if (!draft) return false;
  if (!official) return true;
  const draftMs = Date.parse(draft.updatedAt);
  const officialMs = Date.parse(official.updatedAt);
  if (Number.isFinite(draftMs) && Number.isFinite(officialMs)) {
    return draftMs > officialMs;
  }
  if (Number.isFinite(draftMs) && !Number.isFinite(officialMs)) {
    return true;
  }
  return false;
}

/**
 * 加载项目并自动检查草稿：
 * 若草稿比正式记录新，返回草稿数据并标记 hasUnsavedDraft = true（不弹框、不自动转正）
 */
export function loadProjectWithDraft(projectId, storage = globalThis.localStorage) {
  const official = loadProject(projectId, storage);
  const draft = loadProjectDraft(projectId, storage);

  if (!official && !draft) {
    return null;
  }

  if (isDraftNewerThanOfficial(draft, official)) {
    return {
      project: {
        id: official?.id || draft.id,
        name: draft.name || official?.name || '未命名管道项目',
        points: draft.points,
        createdAt: official?.createdAt || draft.createdAt || draft.updatedAt,
        updatedAt: draft.updatedAt,
      },
      officialProject: official,
      hasUnsavedDraft: true,
    };
  }

  return {
    project: official,
    officialProject: official,
    hasUnsavedDraft: false,
  };
}

// ==================== 旧版整包数据迁移（最高优先级） ====================

/**
 * 将旧版整包存储（pipe3d_simulator_projects_v1 + pipe3d_simulator_active_project_v1）
 * 无损迁移为分项独立存储（pipe3d.projects.index + pipe3d.project.<id> + pipe3d.currentId）。
 *
 * 铁律：
 * 1. 所有项目、当前选中、名称、点列逐字保留；
 * 2. 全部写入并回读校验一致后，才删除旧键；若任何一步异常或校验不通过，绝不删旧键。
 */
export function migrateLegacyStorage(storage = globalThis.localStorage) {
  if (!storage) {
    return { migrated: false, reason: 'no_storage' };
  }

  const rawLegacy = storage.getItem(LEGACY_STORAGE_KEY);
  if (rawLegacy === null || rawLegacy === undefined) {
    return { migrated: false, reason: 'no_legacy_data' };
  }

  let parsedLegacy;
  try {
    parsedLegacy = JSON.parse(rawLegacy);
  } catch (err) {
    console.warn('旧版数据 JSON 解析失败，保留旧键不做删除:', err);
    return { migrated: false, error: `legacy_json_parse_failed: ${err.message}` };
  }

  if (!Array.isArray(parsedLegacy)) {
    console.warn('旧版数据格式不是数组，保留旧键不做删除');
    return { migrated: false, error: 'legacy_not_array' };
  }

  const now = new Date().toISOString();
  const legacyProjects = parsedLegacy
    .filter((p) => p && typeof p === 'object' && Array.isArray(p.points))
    .map((p) => ({
      id: String(p.id || generateProjectId()),
      name: String(p.name !== undefined && p.name !== null ? p.name : '未命名项目'),
      points: p.points.filter(isValidRawPoint).map(clonePointVerbatim),
      createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : now,
      updatedAt: typeof p.updatedAt === 'string' && p.updatedAt ? p.updatedAt : now,
    }));

  if (legacyProjects.length === 0) {
    // 旧键为空数组时直接清理旧键（若已有新数据则保留新数据）
    try {
      storage.removeItem(LEGACY_STORAGE_KEY);
      storage.removeItem(LEGACY_ACTIVE_ID_KEY);
    } catch {
      // 忽略
    }
    return { migrated: true, count: 0, currentId: loadCurrentProjectId(storage) };
  }

  const legacyActiveId = storage.getItem(LEGACY_ACTIVE_ID_KEY) || null;

  try {
    const existingIndex = loadProjectsIndex(storage);
    const mergedIndex = [...existingIndex];
    const newlyWrittenIds = new Set();

    // 1. 逐项写入新格式单项目记录（若新键已存在则保留已有记录，避免覆盖增量修改）
    for (const proj of legacyProjects) {
      const projKey = getProjectStorageKey(proj.id);
      const alreadyExists = storage.getItem(projKey) !== null;
      if (!alreadyExists) {
        storage.setItem(projKey, JSON.stringify(proj));
        newlyWrittenIds.add(proj.id);
      }

      if (!mergedIndex.some((entry) => entry.id === proj.id)) {
        mergedIndex.push({
          id: proj.id,
          name: proj.name,
          updatedAt: proj.updatedAt,
        });
      }
    }

    // 2. 写入索引键
    writeProjectsIndex(mergedIndex, storage);

    // 3. 写入当前选中键
    let targetCurrentId = storage.getItem(CURRENT_ID_KEY) || null;
    if (!targetCurrentId || !mergedIndex.some((item) => item.id === targetCurrentId)) {
      if (legacyActiveId && mergedIndex.some((item) => item.id === legacyActiveId)) {
        targetCurrentId = legacyActiveId;
      } else {
        targetCurrentId = mergedIndex[0].id;
      }
      storage.setItem(CURRENT_ID_KEY, targetCurrentId);
    }

    // 4. 回读强校验：确认索引、每个项目的名称与点列、当前选中 ID 全部完整落盘后才删旧键
    const verifiedIndexRaw = storage.getItem(PROJECTS_INDEX_KEY);
    const verifiedIndex = JSON.parse(verifiedIndexRaw || 'null');
    if (!Array.isArray(verifiedIndex)) {
      throw new Error('verify_index_failed');
    }

    for (const proj of legacyProjects) {
      if (!verifiedIndex.some((item) => item.id === proj.id)) {
        throw new Error(`verify_index_missing_${proj.id}`);
      }
      const verifiedProjRaw = storage.getItem(getProjectStorageKey(proj.id));
      if (!verifiedProjRaw) {
        throw new Error(`verify_project_missing_${proj.id}`);
      }
      const verifiedProj = JSON.parse(verifiedProjRaw);
      if (newlyWrittenIds.has(proj.id)) {
        if (
          verifiedProj.id !== proj.id ||
          verifiedProj.name !== proj.name ||
          JSON.stringify(verifiedProj.points) !== JSON.stringify(proj.points)
        ) {
          throw new Error(`verify_project_mismatch_${proj.id}`);
        }
      }
    }

    const verifiedCurrentId = storage.getItem(CURRENT_ID_KEY);
    if (!verifiedCurrentId || !verifiedIndex.some((item) => item.id === verifiedCurrentId)) {
      throw new Error('verify_current_id_failed');
    }

    // 5. 校验全部通过，安全删除旧键
    storage.removeItem(LEGACY_STORAGE_KEY);
    storage.removeItem(LEGACY_ACTIVE_ID_KEY);

    return {
      migrated: true,
      count: legacyProjects.length,
      currentId: verifiedCurrentId,
    };
  } catch (err) {
    console.warn('旧版存储迁移未完成，已保留旧键防止数据丢失:', err);
    return {
      migrated: false,
      error: err?.message || 'migration_failed',
    };
  }
}

/**
 * 启动加载全部项目状态：
 * 1. 先检查并执行旧版整包数据迁移（迁移校验成功才删旧键）
 * 2. 按 pipe3d.projects.index 逐个读取 pipe3d.project.<id> 与 pipe3d.draft.<id>
 * 3. 若某项目存在比正式记录更新的草稿，加载草稿并在 dirtyIds 中标记为「未保存」
 * 4. 若无任何项目，则初始化内置示例项目并保存为正式记录
 */
export function loadProjectsState(storage = globalThis.localStorage) {
  const migration = migrateLegacyStorage(storage);

  const index = loadProjectsIndex(storage);
  const projects = [];
  const dirtyIds = [];
  const savedAtMap = {};
  const validIndex = [];
  let indexNeedsRepair = false;

  for (const entry of index) {
    const loaded = loadProjectWithDraft(entry.id, storage);
    if (!loaded || !loaded.project) {
      indexNeedsRepair = true;
      continue;
    }
    projects.push(loaded.project);
    validIndex.push({
      id: loaded.project.id,
      name: loaded.officialProject?.name || loaded.project.name,
      updatedAt: loaded.officialProject?.updatedAt || loaded.project.updatedAt,
    });
    savedAtMap[loaded.project.id] =
      loaded.officialProject?.updatedAt || loaded.project.updatedAt;
    if (loaded.hasUnsavedDraft) {
      dirtyIds.push(loaded.project.id);
    }
  }

  if (indexNeedsRepair && validIndex.length > 0) {
    try {
      writeProjectsIndex(validIndex, storage);
    } catch {
      // 忽略索引修复写入异常
    }
  }

  let activeId = loadCurrentProjectId(storage);

  if (projects.length === 0) {
    const demo = createDemoProject();
    saveProject(demo, storage, { clearDraft: true, prependToIndex: true });
    saveCurrentProjectId(demo.id, storage);
    projects.push(demo);
    savedAtMap[demo.id] = demo.updatedAt;
    activeId = demo.id;
  }

  if (!projects.some((p) => p.id === activeId)) {
    activeId = projects[0].id;
    saveCurrentProjectId(activeId, storage);
  }

  return {
    projects,
    activeId,
    dirtyIds,
    savedAtMap,
    migration,
  };
}
