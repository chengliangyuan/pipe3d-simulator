/**
 * 管道 3D 模拟器 — 几何与空间计算核心模块（纯函数，无 DOM / Three.js 依赖）
 * 坐标系约定：工程右手 Z-up 坐标系（XY 为水平面，Z 为垂直高程）
 */

export const EPS = 1e-5;

export const DEFAULT_PIPE_DIAMETER = 10;

export const MAIN_PIPE_COLOR = '#38bdf8';

export const PIPE_COLOR_PRESETS = [
  { hex: '#38bdf8', name: '天蓝' },
  { hex: '#fb923c', name: '橙' },
  { hex: '#4ade80', name: '绿' },
  { hex: '#c084fc', name: '紫' },
  { hex: '#f87171', name: '红' },
];

export const BRANCH_COLORS = [
  '#f59e0b', // 分支 1：琥珀橙
  '#a855f7', // 分支 2：紫罗兰
  '#14b8a6', // 分支 3：青碧绿
  '#f43f5e', // 分支 4：玫瑰红
  '#eab308', // 分支 5：明黄
  '#ec4899', // 分支 6：洋红
  '#06b6d4', // 分支 7：天青
  '#84cc16', // 分支 8：草绿
];

export const GUIDE_COLORS = {
  x: '#ef4444',  // 红色虚线：X 分量
  y: '#22c55e',  // 绿色虚线：Y 分量
  xy: '#f97316', // 橙色虚线：XY 闭合边 / 水平投影长度
  z: '#3b82f6',  // 蓝色虚线：Z（垂直）分量
};

export function normalizePipeColor(color, fallback = MAIN_PIPE_COLOR) {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return fallback;
}

export function getPipeColor(branchId, mainPipeColor = MAIN_PIPE_COLOR) {
  if (!branchId || branchId <= 0) return normalizePipeColor(mainPipeColor, MAIN_PIPE_COLOR);
  return BRANCH_COLORS[(branchId - 1) % BRANCH_COLORS.length];
}

export function roundNum(v, decimals = 4) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function formatNum(v, decimals = 2) {
  const n = roundNum(v, decimals);
  return n.toFixed(decimals);
}

/**
 * 格式化毫米数值：接近整数时取整，否则保留 1 位小数，避免冗长小数
 */
export function formatMmValue(v) {
  const r = roundNum(v, 1);
  if (Math.abs(r - Math.round(r)) < 1e-6) {
    return String(Math.round(r));
  }
  return r.toFixed(1);
}

/**
 * 格式化毫米长度标注（数值 + " mm"）
 */
export function formatMm(v) {
  return `${formatMmValue(v)} mm`;
}

// ==================== 向量运算 ====================
export function vecSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vecAdd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vecScale(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vecDot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecCross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vecLen(v) {
  return Math.hypot(v.x, v.y, v.z);
}

export function vecDist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function vecMid(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
  };
}

export function vecNorm(v) {
  const l = vecLen(v);
  if (l < EPS) return { x: 0, y: 0, z: 0 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function radToDeg(rad) {
  return (rad * 180) / Math.PI;
}

/**
 * 规范化点列表：主管道点在前，分支点按 branchId 排序在后
 * 保证主管道点的数组索引 === 主管道序号，与原版规格完全兼容
 */
export function normalizePoints(rawPoints) {
  if (!Array.isArray(rawPoints)) return [];

  // 先建立原始索引 -> 主管道序号映射，兼容混合顺序导入
  const mainItems = [];
  const rawIndexToMainIndex = new Map();

  rawPoints.forEach((p, rawIdx) => {
    if (!p || typeof p !== 'object') return;
    const x = Number(p.x);
    const y = Number(p.y);
    const z = Number(p.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;

    const branchId = p.branchId != null ? Math.floor(Number(p.branchId)) : 0;
    if (!branchId || branchId < 1) {
      const mIdx = mainItems.length;
      rawIndexToMainIndex.set(rawIdx, mIdx);
      mainItems.push({ x: roundNum(x), y: roundNum(y), z: roundNum(z) });
    }
  });

  const branchGroups = new Map();
  rawPoints.forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const x = Number(p.x);
    const y = Number(p.y);
    const z = Number(p.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;

    const branchId = p.branchId != null ? Math.floor(Number(p.branchId)) : 0;
    if (branchId >= 1) {
      let parentIndex = Number.isFinite(Number(p.parentIndex)) ? Math.floor(Number(p.parentIndex)) : 0;
      if (rawIndexToMainIndex.has(parentIndex)) {
        parentIndex = rawIndexToMainIndex.get(parentIndex);
      }
      if (mainItems.length > 0) {
        parentIndex = clamp(parentIndex, 0, mainItems.length - 1);
      } else {
        parentIndex = 0;
      }

      if (!branchGroups.has(branchId)) {
        branchGroups.set(branchId, []);
      }
      branchGroups.get(branchId).push({
        x: roundNum(x),
        y: roundNum(y),
        z: roundNum(z),
        branchId,
        parentIndex,
      });
    }
  });

  const result = [...mainItems];
  const sortedBranchIds = Array.from(branchGroups.keys()).sort((a, b) => a - b);
  for (const bid of sortedBranchIds) {
    result.push(...branchGroups.get(bid));
  }
  return result;
}

/**
 * 为单段管道计算辅助线（虚线三角形）、辅助线长度、辅助线角度
 * 规则：
 * - XY 平面（水平斜管）：红色虚线 = X 分量，绿色虚线 = Y 分量，橙色虚线 = 闭合边
 * - Z 方向（有坡度）：橙色虚线 = 水平投影长度，蓝色虚线 = Z（垂直）分量
 * - 纯轴向直段（纯 X / Y / Z）：生成一条平行偏移虚线辅助线（偏移约 max(管径, 段长*0.02)）与对应分量长度标注，无角度标注
 */
export function computeSegmentGuides(start, end, options = {}) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const absZ = Math.abs(dz);
  const xyLen = Math.hypot(dx, dy);
  const totalLen = Math.hypot(dx, dy, dz);
  const pipeDiameter = Number.isFinite(Number(options.pipeDiameter))
    ? Math.max(0.5, Number(options.pipeDiameter))
    : DEFAULT_PIPE_DIAMETER;

  const lines = [];
  const angles = [];

  if (totalLen < EPS) {
    return { lines, angles };
  }

  const hasX = absX > 1e-3;
  const hasY = absY > 1e-3;
  const hasZ = absZ > 1e-3;
  const isDiagonalXY = hasX && hasY;
  const hasSlopeZ = hasZ && xyLen > 1e-3;

  const pA = { x: start.x, y: start.y, z: start.z };
  const pCx = { x: end.x, y: start.y, z: start.z };
  const pXY = { x: end.x, y: end.y, z: start.z };
  const pB = { x: end.x, y: end.y, z: end.z };

  // 0. 纯轴向直段（纯 X / 纯 Y / 纯 Z）：生成一条沿段平行偏移的虚线与分量长度标注（无角度）
  if (!isDiagonalXY && !hasSlopeZ) {
    let kind = null;
    let color = null;
    let label = '';
    let axisLen = 0;
    let offsetDir = null;

    if (hasX) {
      kind = 'x';
      color = GUIDE_COLORS.x;
      axisLen = absX;
      label = `X ${formatMm(absX)}`;
      offsetDir = { x: 0, y: -1, z: 0 };
    } else if (hasY) {
      kind = 'y';
      color = GUIDE_COLORS.y;
      axisLen = absY;
      label = `Y ${formatMm(absY)}`;
      offsetDir = { x: 1, y: 0, z: 0 };
    } else if (hasZ) {
      kind = 'z';
      color = GUIDE_COLORS.z;
      axisLen = absZ;
      label = `Z ${formatMm(absZ)}`;
      offsetDir = { x: 0, y: 1, z: 0 };
    }

    if (kind && offsetDir) {
      const axialOffset = Math.max(pipeDiameter, totalLen * 0.02);
      const offsetVec = vecScale(offsetDir, axialOffset);
      const gStart = vecAdd(pA, offsetVec);
      const gEnd = vecAdd(pB, offsetVec);
      lines.push({
        kind,
        color,
        start: gStart,
        end: gEnd,
        baseStart: pA,
        baseEnd: pB,
        offsetDir,
        isAxial: true,
        length: axisLen,
        label,
        midpoint: vecMid(gStart, gEnd),
      });
    }
    return { lines, angles };
  }


  // 1. XY 平面水平斜管（或空间斜管的水平投影三角形）
  if (isDiagonalXY) {
    // 红色虚线 = X 分量
    lines.push({
      kind: 'x',
      color: GUIDE_COLORS.x,
      start: pA,
      end: pCx,
      length: absX,
      label: `X ${formatMm(absX)}`,
      midpoint: vecMid(pA, pCx),
    });

    // 绿色虚线 = Y 分量
    lines.push({
      kind: 'y',
      color: GUIDE_COLORS.y,
      start: pCx,
      end: pXY,
      length: absY,
      label: `Y ${formatMm(absY)}`,
      midpoint: vecMid(pCx, pXY),
    });

    // 橙色虚线 = XY 闭合边（若无 Z 分量则略微下移避免重合；若有 Z 分量则同时作为水平投影边）
    const closingZOffset = hasSlopeZ ? 0 : -Math.max(0.002, Math.min(xyLen * 0.0015, 2));
    const pA2 = { x: pA.x, y: pA.y, z: pA.z + closingZOffset };
    const pXY2 = { x: pXY.x, y: pXY.y, z: pXY.z + closingZOffset };
    lines.push({
      kind: 'xy',
      color: GUIDE_COLORS.xy,
      start: pA2,
      end: pXY2,
      length: xyLen,
      label: hasSlopeZ ? `XY ${formatMm(xyLen)}` : `斜 ${formatMm(xyLen)}`,
      midpoint: vecMid(pA2, pXY2),
    });

    // XY 三角形两锐角（弧半径与文字偏移按管段尺度自适应，兼容 mm 与任意坐标尺度）
    const angleAtA = radToDeg(Math.atan2(absY, absX));
    const angleAtXY = 90 - angleAtA;

    const dirAX = vecNorm(vecSub(pCx, pA));
    const dirAXY = vecNorm(vecSub(pXY, pA));
    const bisectorA = vecNorm(vecAdd(dirAX, dirAXY));
    const minLegXY = Math.min(absX, absY, xyLen);
    const arcRadiusXY = minLegXY * 0.16;
    const offsetXY = minLegXY * 0.25;

    angles.push({
      kind: 'xy-a',
      color: GUIDE_COLORS.xy,
      degrees: angleAtA,
      label: `${formatNum(angleAtA, 1)}°`,
      vertex: pA,
      dir1: dirAX,
      dir2: dirAXY,
      position: vecAdd(pA, vecScale(bisectorA, offsetXY)),
      arcRadius: arcRadiusXY,
    });

    const dirXY_Y = vecNorm(vecSub(pCx, pXY));
    const dirXY_A = vecNorm(vecSub(pA, pXY));
    const bisectorXY = vecNorm(vecAdd(dirXY_Y, dirXY_A));
    angles.push({
      kind: 'xy-b',
      color: GUIDE_COLORS.xy,
      degrees: angleAtXY,
      label: `${formatNum(angleAtXY, 1)}°`,
      vertex: pXY,
      dir1: dirXY_Y,
      dir2: dirXY_A,
      position: vecAdd(pXY, vecScale(bisectorXY, offsetXY)),
      arcRadius: arcRadiusXY,
    });
  }

  // 2. Z 方向坡度三角形
  if (hasSlopeZ) {
    // 若不是 XY 对角线（即在 XZ 或 YZ 平面内斜管），添加橙色水平投影虚线
    if (!isDiagonalXY) {
      lines.push({
        kind: 'xy',
        color: GUIDE_COLORS.xy,
        start: pA,
        end: pXY,
        length: xyLen,
        label: `水平 ${formatMm(xyLen)}`,
        midpoint: vecMid(pA, pXY),
      });
    }

    // 蓝色虚线 = Z（垂直）分量
    lines.push({
      kind: 'z',
      color: GUIDE_COLORS.z,
      start: pXY,
      end: pB,
      length: absZ,
      label: `Z ${formatMm(absZ)}`,
      midpoint: vecMid(pXY, pB),
    });

    // 坡度角（仰角/俯角）与竖直角
    const slopeDeg = radToDeg(Math.atan2(absZ, xyLen));
    const vertDeg = 90 - slopeDeg;
    const minLegZ = Math.min(xyLen, absZ);
    const arcRadiusZ = minLegZ * 0.16;
    const offsetZ = minLegZ * 0.25;

    const dirAH = vecNorm(vecSub(pXY, pA));
    const dirAB = vecNorm(vecSub(pB, pA));
    const bisectorSlope = vecNorm(vecAdd(dirAH, dirAB));
    angles.push({
      kind: 'z-slope',
      color: GUIDE_COLORS.z,
      degrees: slopeDeg,
      label: `${formatNum(slopeDeg, 1)}°`,
      vertex: pA,
      dir1: dirAH,
      dir2: dirAB,
      position: vecAdd(pA, vecScale(bisectorSlope, offsetZ)),
      arcRadius: arcRadiusZ,
    });

    const dirBZ = vecNorm(vecSub(pXY, pB));
    const dirBA = vecNorm(vecSub(pA, pB));
    const bisectorTop = vecNorm(vecAdd(dirBZ, dirBA));
    angles.push({
      kind: 'z-top',
      color: GUIDE_COLORS.z,
      degrees: vertDeg,
      label: `${formatNum(vertDeg, 1)}°`,
      vertex: pB,
      dir1: dirBZ,
      dir2: dirBA,
      position: vecAdd(pB, vecScale(bisectorTop, offsetZ)),
      arcRadius: arcRadiusZ,
    });
  }

  return { lines, angles };
}

/**
 * 分析整个管网：分离主管道、各分支、所有管段、拐角、三通节点和包围盒
 */
export function analyzePipeNetwork(rawPoints, options = {}) {
  const points = normalizePoints(rawPoints);
  const mainPipeColor = normalizePipeColor(options?.mainPipeColor, MAIN_PIPE_COLOR);

  const mainPoints = [];
  const branchMap = new Map();

  points.forEach((pt, idx) => {
    if (!pt.branchId) {
      mainPoints.push({
        ...pt,
        mainIndex: mainPoints.length,
        rawIndex: idx,
        nodeKey: `main:${mainPoints.length}`,
      });
    } else {
      if (!branchMap.has(pt.branchId)) {
        branchMap.set(pt.branchId, {
          branchId: pt.branchId,
          parentIndex: pt.parentIndex,
          color: getPipeColor(pt.branchId),
          points: [],
        });
      }
      const b = branchMap.get(pt.branchId);
      const bLocalIdx = b.points.length;
      b.points.push({
        ...pt,
        branchLocalIndex: bLocalIdx,
        rawIndex: idx,
        nodeKey: `b${pt.branchId}:${bLocalIdx}`,
      });
    }
  });

  const branches = Array.from(branchMap.values()).sort((a, b) => a.branchId - b.branchId);
  const teeMainIndices = new Set();
  const segments = [];
  const corners = [];

  // 构造主管道段
  for (let i = 0; i < mainPoints.length - 1; i++) {
    const start = mainPoints[i];
    const end = mainPoints[i + 1];
    const length = vecDist(start, end);
    if (length < EPS) continue;

    segments.push({
      id: `main-${i}`,
      label: `主段 ${i + 1}`,
      shortLabel: `主#${i}→#${i + 1}`,
      branchId: 0,
      segmentIndex: i,
      color: mainPipeColor,
      start: { x: start.x, y: start.y, z: start.z },
      end: { x: end.x, y: end.y, z: end.z },
      startNodeKey: start.nodeKey,
      endNodeKey: end.nodeKey,
      dx: end.x - start.x,
      dy: end.y - start.y,
      dz: end.z - start.z,
      xyLength: Math.hypot(end.x - start.x, end.y - start.y),
      length,
      midpoint: vecMid(start, end),
      guides: computeSegmentGuides(start, end, options),
    });
  }

  // 主管道拐角
  for (let i = 1; i < mainPoints.length - 1; i++) {
    const corner = buildCorner(
      `corner-main-${i}`,
      mainPoints[i - 1],
      mainPoints[i],
      mainPoints[i + 1],
      0,
      mainPipeColor
    );
    if (corner) corners.push(corner);
  }

  // 构造各分支管段与拐角
  for (const branch of branches) {
    const parentPt = mainPoints[branch.parentIndex];
    if (!parentPt) continue;
    teeMainIndices.add(branch.parentIndex);

    // 链条：[主管道三通点, 分支点0, 分支点1, ...]
    const chain = [parentPt, ...branch.points];
    const validChain = [chain[0]];
    for (let i = 1; i < chain.length; i++) {
      // 跳过与上一点重合的零长点（兼容导入 JSON 把起点重复写入分支的情况）
      if (vecDist(validChain[validChain.length - 1], chain[i]) >= EPS) {
        validChain.push(chain[i]);
      }
    }

    for (let i = 0; i < validChain.length - 1; i++) {
      const start = validChain[i];
      const end = validChain[i + 1];
      const length = vecDist(start, end);
      const startTag = i === 0 ? `主#${branch.parentIndex}` : `B${branch.branchId}#${i - 1}`;
      const endTag = `B${branch.branchId}#${i}`;

      segments.push({
        id: `b${branch.branchId}-${i}`,
        label: `分支${branch.branchId}-段${i + 1}`,
        shortLabel: `${startTag}→${endTag}`,
        branchId: branch.branchId,
        segmentIndex: i,
        parentIndex: branch.parentIndex,
        color: branch.color,
        start: { x: start.x, y: start.y, z: start.z },
        end: { x: end.x, y: end.y, z: end.z },
        startNodeKey: start.nodeKey,
        endNodeKey: end.nodeKey,
        dx: end.x - start.x,
        dy: end.y - start.y,
        dz: end.z - start.z,
        xyLength: Math.hypot(end.x - start.x, end.y - start.y),
        length,
        midpoint: vecMid(start, end),
        guides: computeSegmentGuides(start, end, options),
      });
    }

    // 分支内部拐角
    for (let i = 1; i < validChain.length - 1; i++) {
      const corner = buildCorner(
        `corner-b${branch.branchId}-${i}`,
        validChain[i - 1],
        validChain[i],
        validChain[i + 1],
        branch.branchId,
        branch.color
      );
      if (corner) corners.push(corner);
    }

    // 三通处分支与主管道夹角标注
    if (validChain.length >= 2) {
      const refMainNeighbor =
        branch.parentIndex > 0
          ? mainPoints[branch.parentIndex - 1]
          : mainPoints[branch.parentIndex + 1];
      if (refMainNeighbor) {
        const teeCorner = buildCorner(
          `corner-tee-b${branch.branchId}`,
          refMainNeighbor,
          parentPt,
          validChain[1],
          branch.branchId,
          branch.color,
          true
        );
        if (teeCorner) corners.push(teeCorner);
      }
    }
  }

  // 计算统计信息与包围盒
  let totalLength = 0;
  for (const s of segments) totalLength += s.length;

  let bounds = null;
  if (points.length > 0) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
    const center = {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      z: (minZ + maxZ) / 2,
    };
    const size = {
      x: maxX - minX,
      y: maxY - minY,
      z: maxZ - minZ,
    };
    const radius = Math.max(Math.hypot(size.x, size.y, size.z) / 2, 1);
    bounds = { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ }, center, size, radius };
  }

  return {
    points,
    mainPoints,
    branches,
    teeMainIndices,
    segments,
    corners,
    totalLength,
    bounds,
    hasPipe: segments.length > 0,
  };
}

function buildCorner(id, prev, curr, next, branchId, color, isTee = false) {
  const u = vecSub(prev, curr);
  const v = vecSub(next, curr);
  const lu = vecLen(u);
  const lv = vecLen(v);
  if (lu < EPS || lv < EPS) return null;

  const uHat = vecScale(u, 1 / lu);
  const vHat = vecScale(v, 1 / lv);
  const cosTheta = clamp(vecDot(uHat, vHat), -1, 1);
  const degrees = radToDeg(Math.acos(cosTheta));

  // 共线直管（接近 180°）不标注转弯角
  if (Math.abs(180 - degrees) < 0.1 || degrees < 0.1) return null;

  let bisector = vecAdd(uHat, vHat);
  if (vecLen(bisector) < EPS) {
    bisector = { x: 0, y: 0, z: 1 };
  } else {
    bisector = vecNorm(bisector);
  }

  const minSeg = Math.min(lu, lv);
  const arcRadius = minSeg * 0.18;
  const labelDist = arcRadius * 1.45;

  return {
    id,
    vertex: { x: curr.x, y: curr.y, z: curr.z },
    uHat,
    vHat,
    bisector,
    degrees,
    bendDeflection: 180 - degrees,
    label: `${formatNum(degrees, 1)}°`,
    position: vecAdd(curr, vecScale(bisector, labelDist)),
    arcRadius,
    branchId,
    color,
    isTee,
  };
}

// ==================== 弯制模式空间算法 ====================

/**
 * 列主序 4x4 矩阵乘法：返回 a · b 的 16 元数组（先施加 b 再施加 a）
 */
export function multiplyMatrix4Elements(a, b) {
  const identity = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
  const ma = a && a.length >= 16 ? a : identity;
  const mb = b && b.length >= 16 ? b : identity;
  const out = new Array(16);

  for (let col = 0; col < 4; col++) {
    const b0 = mb[col * 4];
    const b1 = mb[col * 4 + 1];
    const b2 = mb[col * 4 + 2];
    const b3 = mb[col * 4 + 3];
    for (let row = 0; row < 4; row++) {
      const val =
        ma[row] * b0 +
        ma[4 + row] * b1 +
        ma[8 + row] * b2 +
        ma[12 + row] * b3;
      out[col * 4 + row] = val === 0 ? 0 : val;
    }
  }
  return out;
}

/**
 * 绕通过 hinge 点、方向为单位轴 axis（"X" | "Y" | "Z"）的直线旋转 π（180°）的列主序 4x4 矩阵
 * 旋转部分：X→diag(1,-1,-1)，Y→diag(-1,1,-1)，Z→diag(-1,-1,1)；平移 t = hinge - R · hinge
 */
export function makeAxisFlipMatrixElements(axis, hinge = { x: 0, y: 0, z: 0 }) {
  const ax = String(axis || 'X').trim().toUpperCase();
  let rx = 1;
  let ry = -1;
  let rz = -1;
  if (ax === 'Y') {
    rx = -1;
    ry = 1;
    rz = -1;
  } else if (ax === 'Z') {
    rx = -1;
    ry = -1;
    rz = 1;
  } else if (ax !== 'X') {
    throw new Error(`无效的翻转轴：${axis}（仅支持 X / Y / Z）`);
  }

  const hx = Number(hinge?.x) || 0;
  const hy = Number(hinge?.y) || 0;
  const hz = Number(hinge?.z) || 0;

  const tx = hx - rx * hx;
  const ty = hy - ry * hy;
  const tz = hz - rz * hz;
  const clean = (v) => (v === 0 ? 0 : v);

  return [
    rx, 0, 0, 0,
    0, ry, 0, 0,
    0, 0, rz, 0,
    clean(tx), clean(ty), clean(tz), 1,
  ];
}

/**
 * 绕过 segStart、方向为 u = (segEnd - segStart) / |segEnd - segStart| 的直线旋转 π（180°）的列主序 4x4 矩阵
 * 旋转部分：R = 2 * u * u^T - I（对称正交矩阵，det = +1）
 * 平移部分：t = segStart - R * segStart
 * 若段长 < 1e-9 或端点无效，返回 null
 */
export function makeSegmentAxisFlipMatrixElements(segStart, segEnd) {
  if (!segStart || !segEnd) return null;
  const sx = Number(segStart.x);
  const sy = Number(segStart.y);
  const sz = Number(segStart.z);
  const ex = Number(segEnd.x);
  const ey = Number(segEnd.y);
  const ez = Number(segEnd.z);
  if (
    !Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
    !Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez)
  ) {
    return null;
  }

  const dx = ex - sx;
  const dy = ey - sy;
  const dz = ez - sz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return null;

  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;

  // R = 2 * u * u^T - I（对称矩阵）
  const r00 = 2 * ux * ux - 1;
  const r01 = 2 * ux * uy;
  const r02 = 2 * ux * uz;
  const r11 = 2 * uy * uy - 1;
  const r12 = 2 * uy * uz;
  const r22 = 2 * uz * uz - 1;

  // t = segStart - R * segStart
  const tx = sx - (r00 * sx + r01 * sy + r02 * sz);
  const ty = sy - (r01 * sx + r11 * sy + r12 * sz);
  const tz = sz - (r02 * sx + r12 * sy + r22 * sz);

  const clean = (v) => (v === 0 ? 0 : v);

  // 列主序 16 元数组（兼容 Three.js Matrix4.fromArray）
  return [
    clean(r00), clean(r01), clean(r02), 0,
    clean(r01), clean(r11), clean(r12), 0,
    clean(r02), clean(r12), clean(r22), 0,
    clean(tx), clean(ty), clean(tz), 1,
  ];
}

function normalizeUnitVec3(v) {
  if (!v) return null;
  const x = Number(v.x);
  const y = Number(v.y);
  const z = Number(v.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const len = Math.hypot(x, y, z);
  if (len < 1e-9) return null;
  return { x: x / len, y: y / len, z: z / len };
}

function axisUnitVector(axis) {
  const ax = String(axis || '').trim().toUpperCase();
  if (ax === 'X') return { x: 1, y: 0, z: 0 };
  if (ax === 'Y') return { x: 0, y: 1, z: 0 };
  if (ax === 'Z') return { x: 0, y: 0, z: 1 };
  throw new Error(`无效的目标轴线：${axis}（仅支持 X / Y / Z）`);
}

function identityMat3() {
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
}

function mulMat3(a, b) {
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

function applyMat3ToVec3(m, v) {
  return {
    x: m[0][0] * v.x + m[0][1] * v.y + m[0][2] * v.z,
    y: m[1][0] * v.x + m[1][1] * v.y + m[1][2] * v.z,
    z: m[2][0] * v.x + m[2][1] * v.y + m[2][2] * v.z,
  };
}

function rodriguesMat3(axisUnit, angleRad) {
  const k = normalizeUnitVec3(axisUnit);
  if (!k || !Number.isFinite(angleRad) || Math.abs(angleRad) < 1e-12) {
    return identityMat3();
  }
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const t = 1 - c;
  const { x: kx, y: ky, z: kz } = k;

  return [
    [c + kx * kx * t,      kx * ky * t - kz * s, kx * kz * t + ky * s],
    [ky * kx * t + kz * s, c + ky * ky * t,      ky * kz * t - kx * s],
    [kz * kx * t - ky * s, kz * ky * t + kx * s, c + kz * kz * t],
  ];
}

function shortestArcMat3(fromUnit, toUnit) {
  const dotVal = clamp(vecDot(fromUnit, toUnit), -1, 1);
  const crossVec = vecCross(fromUnit, toUnit);
  const sinVal = vecLen(crossVec);

  if (sinVal < 1e-9) {
    if (dotVal >= 0) {
      return identityMat3();
    }
    // 兜底：若出现反平行，选任一正交轴旋转 π
    const fallback = Math.abs(fromUnit.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const orthoAxis = normalizeUnitVec3(vecCross(fromUnit, fallback));
    return rodriguesMat3(orthoAxis, Math.PI);
  }

  const axis = {
    x: crossVec.x / sinVal,
    y: crossVec.y / sinVal,
    z: crossVec.z / sinVal,
  };
  const angle = Math.atan2(sinVal, dotVal);
  return rodriguesMat3(axis, angle);
}

/**
 * 指定轴线对齐刚体姿态矩阵（列主序 4x4，纯函数）：
 * - 第 1 段方向 dirA 严丝合缝对齐到 axisA（符号取 dot(dirA, axisA) >= 0 一侧，点积为 0 取正向）
 * - 第 2 段方向 dirB 在绕第 1 段目标轴 tA 旋转的自由度内，转到离 axisB（同样取 dot(dirB, axisB) >= 0 一侧）最近的位置
 * - 绕旋转中心 center 做刚体旋转（t = center - R * center）
 * 返回 { elements, achievedDirB, targetDirB, diffDeg }
 */
export function computeAxisAssignmentPose(dirA, axisA, dirB, axisB, center = { x: 0, y: 0, z: 0 }) {
  const a = normalizeUnitVec3(dirA);
  const b = normalizeUnitVec3(dirB);
  if (!a || !b) {
    return null;
  }

  const baseAxisA = axisUnitVector(axisA);
  const baseAxisB = axisUnitVector(axisB);

  const dotA = vecDot(a, baseAxisA);
  const tA = dotA < -1e-12 ? vecScale(baseAxisA, -1) : baseAxisA;

  const R1 = shortestArcMat3(a, tA);
  const b1 = applyMat3ToVec3(R1, b);

  const dotB = vecDot(b, baseAxisB);
  const tB = dotB < -1e-12 ? vecScale(baseAxisB, -1) : baseAxisB;

  const pb = vecSub(b1, vecScale(tA, vecDot(b1, tA)));
  const pt = vecSub(tB, vecScale(tA, vecDot(tB, tA)));
  const pbLen = vecLen(pb);
  const ptLen = vecLen(pt);

  let R2 = identityMat3();
  if (pbLen > 1e-9 && ptLen > 1e-9) {
    const pbHat = vecScale(pb, 1 / pbLen);
    const ptHat = vecScale(pt, 1 / ptLen);
    const sinPhi = vecDot(vecCross(pbHat, ptHat), tA);
    const cosPhi = vecDot(pbHat, ptHat);
    const phi = Math.atan2(sinPhi, cosPhi);
    R2 = rodriguesMat3(tA, phi);
  }

  // R = R2 * R1（先施加 R1，再施加 R2）
  const R = mulMat3(R2, R1);

  const cx = Number(center?.x) || 0;
  const cy = Number(center?.y) || 0;
  const cz = Number(center?.z) || 0;
  const rc = applyMat3ToVec3(R, { x: cx, y: cy, z: cz });
  const tx = cx - rc.x;
  const ty = cy - rc.y;
  const tz = cz - rc.z;

  const clean = (v) => (Object.is(v, -0) || v === 0 ? 0 : v);
  const elements = [
    clean(R[0][0]), clean(R[1][0]), clean(R[2][0]), 0,
    clean(R[0][1]), clean(R[1][1]), clean(R[2][1]), 0,
    clean(R[0][2]), clean(R[1][2]), clean(R[2][2]), 0,
    clean(tx),      clean(ty),      clean(tz),      1,
  ];

  const achievedRaw = applyMat3ToVec3(R, b);
  const achievedNorm = normalizeUnitVec3(achievedRaw) || achievedRaw;
  const achievedDirB = {
    x: clean(achievedNorm.x),
    y: clean(achievedNorm.y),
    z: clean(achievedNorm.z),
  };
  const targetDirB = {
    x: clean(tB.x),
    y: clean(tB.y),
    z: clean(tB.z),
  };
  const diffCos = clamp(vecDot(achievedDirB, targetDirB), -1, 1);
  const diffDeg = clean(radToDeg(Math.acos(diffCos)));

  return {
    elements,
    achievedDirB,
    targetDirB,
    diffDeg,
  };
}

/**
 * 将列主序 4x4 矩阵（兼容 Three.js Matrix4.fromArray）作用于三维点
 */
export function applyMatrix4ToPoint(matrix4Elements, pt) {
  const m = matrix4Elements;
  return {
    x: m[0] * pt.x + m[4] * pt.y + m[8] * pt.z + m[12],
    y: m[1] * pt.x + m[5] * pt.y + m[9] * pt.z + m[13],
    z: m[2] * pt.x + m[6] * pt.y + m[10] * pt.z + m[14],
  };
}

/**
 * 将列主序 4x4 矩阵的 3x3 旋转部分作用于三维方向向量并归一化（忽略平移分量）
 */
export function applyMatrix4ToDirection(matrix4Elements, dir) {
  const m = matrix4Elements;
  return vecNorm({
    x: m[0] * dir.x + m[4] * dir.y + m[8] * dir.z,
    y: m[1] * dir.x + m[5] * dir.y + m[9] * dir.z,
    z: m[2] * dir.x + m[6] * dir.y + m[10] * dir.z,
  });
}

/**
 * 用列主序 4x4 姿态矩阵变换管网点集（保留 branchId / parentIndex 等拓扑字段）
 */
export function transformPointsWithMatrix4(points, matrix4Elements) {
  if (!Array.isArray(points)) return [];
  if (!matrix4Elements || matrix4Elements.length < 16) {
    return points.map((pt) => ({ ...pt }));
  }
  return points.map((pt) => {
    const transformed = applyMatrix4ToPoint(matrix4Elements, pt);
    return {
      ...pt,
      x: transformed.x,
      y: transformed.y,
      z: transformed.z,
    };
  });
}

/**
 * 对原始管网按姿态矩阵变换坐标点，并在工作台坐标系下重新运行 analyzePipeNetwork
 */
export function transformNetworkWithMatrix4(baseNetwork, matrix4Elements, options = {}) {
  if (!baseNetwork) return null;
  if (!matrix4Elements || matrix4Elements.length < 16) {
    return baseNetwork;
  }
  const transformedPoints = transformPointsWithMatrix4(baseNetwork.points, matrix4Elements);
  return analyzePipeNetwork(transformedPoints, options);
}

/**
 * 将弯制双平面数据结构按姿态矩阵变换到工作台坐标系：
 * - 点字段（p0/p1/p2/p3、hingeMid、plane1/2.center、orderedSegments[*].start/end/midpoint）用完整 4x4 矩阵变换
 * - 方向字段（hingeAxis、u1、u2、normal1、normal2、plane1/2.axisU/axisV/normal）只用 3x3 旋转部分并归一化
 * - 刚体不变量（sizeU/sizeV、rotationAngle、signedRotation、acuteDihedral、arcRadius 等）保持不变
 */
export function transformBendingPlanesData(planesData, matrix4Elements) {
  if (!planesData) return null;
  if (!matrix4Elements || matrix4Elements.length < 16) {
    return planesData;
  }

  const txPoint = (pt) => (pt ? applyMatrix4ToPoint(matrix4Elements, pt) : pt);
  const txDir = (dir) => (dir ? applyMatrix4ToDirection(matrix4Elements, dir) : dir);
  const txPlane = (plane) => {
    if (!plane) return plane;
    return {
      ...plane,
      center: txPoint(plane.center),
      axisU: txDir(plane.axisU),
      axisV: txDir(plane.axisV),
      normal: txDir(plane.normal),
    };
  };

  const orderedSegments = Array.isArray(planesData.orderedSegments)
    ? planesData.orderedSegments.map((seg) => {
        if (!seg) return seg;
        const start = txPoint(seg.start);
        const end = txPoint(seg.end);
        const dx = start && end ? end.x - start.x : seg.dx;
        const dy = start && end ? end.y - start.y : seg.dy;
        const dz = start && end ? end.z - start.z : seg.dz;
        return {
          ...seg,
          start,
          end,
          midpoint: start && end ? vecMid(start, end) : txPoint(seg.midpoint),
          dx,
          dy,
          dz,
          xyLength: start && end ? Math.hypot(dx, dy) : seg.xyLength,
        };
      })
    : planesData.orderedSegments;

  return {
    ...planesData,
    orderedSegments,
    p0: txPoint(planesData.p0),
    p1: txPoint(planesData.p1),
    p2: txPoint(planesData.p2),
    p3: txPoint(planesData.p3),
    hingeAxis: txDir(planesData.hingeAxis),
    hingeMid: txPoint(planesData.hingeMid),
    u1: txDir(planesData.u1),
    u2: txDir(planesData.u2),
    normal1: txDir(planesData.normal1),
    normal2: txDir(planesData.normal2),
    rotationAngle: planesData.rotationAngle,
    signedRotation: planesData.signedRotation,
    acuteDihedral: planesData.acuteDihedral,
    plane1: txPlane(planesData.plane1),
    plane2: txPlane(planesData.plane2),
  };
}

/**
 * 通用刚体水平对齐变换：
 * 将指定平面法向对齐至 +Z，将平面内基准方向对齐至 +Y（右手正交，det = +1），
 * 并将参考点 pivot 平移至原点，使目标平面完整落入水平面 Z = 0。
 */
export function computePlaneToHorizontalTransform(planeNormal, refDirInPlane, pivot = { x: 0, y: 0, z: 0 }) {
  const zAxis = vecNorm(planeNormal);
  if (vecLen(zAxis) < EPS) {
    return { ok: false, error: '平面法向退化，无法构建水平放置变换' };
  }

  // 将参考方向投影到目标平面内（去除法向分量）
  const refProj = refDirInPlane
    ? vecSub(refDirInPlane, vecScale(zAxis, vecDot(refDirInPlane, zAxis)))
    : { x: 0, y: 0, z: 0 };
  let yAxis = vecNorm(refProj);
  if (vecLen(yAxis) < EPS) {
    const fallback = Math.abs(zAxis.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    yAxis = vecNorm(vecCross(zAxis, fallback));
  }

  // 右手正交基：xAxis = yAxis × zAxis，再重正交化 zAxis 保证浮点精度与 det = +1
  const xAxis = vecNorm(vecCross(yAxis, zAxis));
  const zAxisOrtho = vecNorm(vecCross(xAxis, yAxis));

  const rotatedPivot = {
    x: vecDot(xAxis, pivot),
    y: vecDot(yAxis, pivot),
    z: vecDot(zAxisOrtho, pivot),
  };
  const translation = {
    x: -rotatedPivot.x,
    y: -rotatedPivot.y,
    z: -rotatedPivot.z,
  };

  // 4x4 列主序数组（直接兼容 Three.js Matrix4.fromArray）
  const matrix4Elements = [
    xAxis.x, yAxis.x, zAxisOrtho.x, 0,
    xAxis.y, yAxis.y, zAxisOrtho.y, 0,
    xAxis.z, yAxis.z, zAxisOrtho.z, 0,
    translation.x, translation.y, translation.z, 1,
  ];

  return {
    ok: true,
    xAxis,
    yAxis,
    zAxis: zAxisOrtho,
    translation,
    matrix4Elements,
  };
}

/**
 * 水平放置变换：选 2 段管道，并指定其中一段对齐到 +Y 轴
 * 返回 3x3 旋转矩阵与平移向量 t，
 * 满足 p' = R * p + t 使两段所在平面落入水平面 Z = 0，且目标段沿 +Y 方向
 */
export function computeHorizontalPlacement(segA, segB, alignSegId) {
  if (!segA || !segB) {
    return { ok: false, error: '请先选择 2 段管道' };
  }
  const alignSeg = alignSegId === segB.id ? segB : segA;
  const otherSeg = alignSeg.id === segA.id ? segB : segA;

  // 确定公共顶点（若有）与方向
  let pivot = alignSeg.start;
  let dirAlign = vecSub(alignSeg.end, alignSeg.start);
  let dirOther = vecSub(otherSeg.end, otherSeg.start);

  if (vecDist(alignSeg.end, otherSeg.start) < 1e-3 || vecDist(alignSeg.end, otherSeg.end) < 1e-3) {
    pivot = alignSeg.end;
    // 仍保持 alignSeg 从起点指向终点沿 +Y，便于直观阅读走向
  } else if (vecDist(alignSeg.start, otherSeg.start) < 1e-3 || vecDist(alignSeg.start, otherSeg.end) < 1e-3) {
    pivot = alignSeg.start;
  }

  const yAxis = vecNorm(dirAlign);
  if (vecLen(yAxis) < EPS) {
    return { ok: false, error: '所选管道段长度为 0，无法对齐' };
  }

  const otherHat = vecNorm(dirOther);
  let zAxis = vecCross(yAxis, otherHat);

  if (vecLen(zAxis) < 1e-4) {
    // 两段平行时：以世界 +Z 在垂直于 yAxis 方向上的投影为新 +Z
    const worldZ = Math.abs(yAxis.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    zAxis = vecCross(vecCross(yAxis, worldZ), yAxis);
    zAxis = vecNorm(zAxis);
  } else {
    zAxis = vecNorm(zAxis);
    // 尽量保持朝向接近原 +Z，减少上下翻转
    if (zAxis.z < -1e-4) {
      zAxis = vecScale(zAxis, -1);
    }
  }

  const tf = computePlaneToHorizontalTransform(zAxis, yAxis, pivot);
  if (!tf.ok) return tf;

  // 计算两段夹角供展示
  const cosAng = clamp(Math.abs(vecDot(yAxis, otherHat)), 0, 1);
  // 若两段相邻，按真实内角计算；否则按方向夹角
  let bendInteriorAngle = radToDeg(Math.acos(clamp(vecDot(yAxis, otherHat), -1, 1)));
  if (vecDist(alignSeg.end, otherSeg.start) < 1e-3) {
    bendInteriorAngle = radToDeg(Math.acos(clamp(vecDot(vecScale(yAxis, -1), otherHat), -1, 1)));
  } else if (vecDist(alignSeg.start, otherSeg.end) < 1e-3) {
    bendInteriorAngle = radToDeg(Math.acos(clamp(vecDot(yAxis, vecScale(otherHat, -1)), -1, 1)));
  } else if (vecDist(alignSeg.start, otherSeg.start) < 1e-3) {
    bendInteriorAngle = radToDeg(Math.acos(clamp(vecDot(yAxis, otherHat), -1, 1)));
  } else if (vecDist(alignSeg.end, otherSeg.end) < 1e-3) {
    bendInteriorAngle = radToDeg(Math.acos(clamp(vecDot(vecScale(yAxis, -1), vecScale(otherHat, -1)), -1, 1)));
  }

  return {
    ok: true,
    alignSeg,
    otherSeg,
    xAxis: tf.xAxis,
    yAxis: tf.yAxis,
    zAxis: tf.zAxis,
    translation: tf.translation,
    matrix4Elements: tf.matrix4Elements,
    bendInteriorAngle,
    acuteAngle: radToDeg(Math.acos(cosAng)),
  };
}

/**
 * 尝试将 3 段管道排成连续折线 P0 -> P1 -> P2 -> P3
 */
export function orderConsecutiveThreeSegments(segs) {
  if (!Array.isArray(segs) || segs.length !== 3) return null;

  const perms = [
    [0, 1, 2], [0, 2, 1],
    [1, 0, 2], [1, 2, 0],
    [2, 0, 1], [2, 1, 0],
  ];

  const samePt = (a, b) => vecDist(a, b) < 1e-3;

  for (const [i0, i1, i2] of perms) {
    const s0 = segs[i0];
    const s1 = segs[i1];
    const s2 = segs[i2];

    // 枚举每段正/反方向 (2^3 = 8)
    for (let f0 = 0; f0 < 2; f0++) {
      const p0 = f0 === 0 ? s0.start : s0.end;
      const p1a = f0 === 0 ? s0.end : s0.start;
      for (let f1 = 0; f1 < 2; f1++) {
        const p1b = f1 === 0 ? s1.start : s1.end;
        const p2a = f1 === 0 ? s1.end : s1.start;
        if (!samePt(p1a, p1b)) continue;
        for (let f2 = 0; f2 < 2; f2++) {
          const p2b = f2 === 0 ? s2.start : s2.end;
          const p3 = f2 === 0 ? s2.end : s2.start;
          if (!samePt(p2a, p2b)) continue;
          // 防止退化折返重合
          if (samePt(p0, p2a) || samePt(p1a, p3)) continue;
          return {
            orderedSegments: [s0, s1, s2],
            p0,
            p1: p1a,
            p2: p2a,
            p3,
          };
        }
      }
    }
  }
  return null;
}

/**
 * 创建平面（弯制模式）：选 3 段连续管道后，生成两个半透明平面（红、蓝），
 * 并计算两平面之间的空间夹角（二面角 / 空间弯管旋转角）
 */
export function computeBendingPlanes(selectedSegments) {
  if (!Array.isArray(selectedSegments) || selectedSegments.length !== 3) {
    return { ok: false, error: '请选择 3 段连续管道后再创建平面' };
  }

  const chain = orderConsecutiveThreeSegments(selectedSegments);
  if (!chain) {
    return { ok: false, error: '所选的 3 段管道不连续，请选择首尾相连的 3 段管道' };
  }

  const { p0, p1, p2, p3, orderedSegments } = chain;

  // 三段连续走向向量：A = P0->P1，B = P1->P2（公共段），C = P2->P3
  const dA = vecSub(p1, p0);
  const dB = vecSub(p2, p1);
  const dC = vecSub(p3, p2);

  // 铰链外展方向向量：v1 从 P1 指向 P0，v2 从 P1 指向 P2，v3 从 P2 指向 P3
  const v1 = vecSub(p0, p1);
  const v2 = dB;
  const v3 = dC;

  const l1 = vecLen(dA);
  const l2 = vecLen(dB);
  const l3 = vecLen(dC);
  if (l1 < EPS || l2 < EPS || l3 < EPS) {
    return { ok: false, error: '所选管道段存在零长度段，无法创建平面' };
  }
  const hingeAxis = vecScale(dB, 1 / l2);

  // 平面 1（红）：由 A 与 B 方向叉积 dA × dB 定义（与 (hingeAxis, u1) 构成严格右手正交基 det = +1）
  const n1Raw = vecCross(dA, dB);
  if (vecLen(n1Raw) / (l1 * l2) < 1e-4) {
    return { ok: false, error: '前两段管道共线，无法确定第一个平面（红色）' };
  }
  const normal1 = vecNorm(n1Raw);

  // 平面 2（蓝）：由 B 与 C 方向叉积 dB × dC 定义（与 (hingeAxis, u2) 构成严格右手正交基 det = +1）
  const n2Raw = vecCross(dB, dC);
  if (vecLen(n2Raw) / (l2 * l3) < 1e-4) {
    return { ok: false, error: '后两段管道共线，无法确定第二个平面（蓝色）' };
  }
  const normal2 = vecNorm(n2Raw);

  // 各自平面内垂直于公共轴 hingeAxis、指向对应管段一侧的单位向量
  const u1Raw = vecSub(v1, vecScale(hingeAxis, vecDot(v1, hingeAxis)));
  const u2Raw = vecSub(v3, vecScale(hingeAxis, vecDot(v3, hingeAxis)));
  const u1Len = vecLen(u1Raw);
  const u2Len = vecLen(u2Raw);
  if (u1Len < EPS || u2Len < EPS) {
    return { ok: false, error: '所选管道段几何退化，无法确定有效平面' };
  }
  const u1 = vecScale(u1Raw, 1 / u1Len);
  const u2 = vecScale(u2Raw, 1 / u2Len);

  // 空间旋转角（两半平面绕公共轴的二面角，0°=同侧共面U弯，90°=正交，180°=异侧共面Z弯）
  const cosRotation = clamp(vecDot(u1, u2), -1, 1);
  const rotationAngle = radToDeg(Math.acos(cosRotation));
  // 带符号旋转角（范围 (-180°, 180°]）：站在 P1 沿中段望向 P2，>0 为顺时针，<0 为逆时针
  const sinRotation = vecDot(vecCross(u1, u2), hingeAxis);
  let signedRotation = radToDeg(Math.atan2(sinRotation, cosRotation));
  if (signedRotation <= -180) signedRotation = 180;
  if (Object.is(signedRotation, -0)) signedRotation = 0;
  // 几何两平面锐角夹角（[0°, 90°]）
  const acuteDihedral = rotationAngle > 90 ? 180 - rotationAngle : rotationAngle;

  // 构造两个美观的半透明矩形平面，均以公共段 P1-P2 为铰链边（按实际坐标尺度自适应）
  const padAlongHinge = Math.max(0.45, l2 * 0.2);
  const projP0 = vecDot(vecSub(p0, p1), hingeAxis);
  const projP3 = vecDot(vecSub(p3, p1), hingeAxis);

  const minAlong1 = Math.min(0, projP0) - padAlongHinge;
  const maxAlong1 = Math.max(l2, projP0) + padAlongHinge;
  const width1 = Math.max(u1Len * 1.18, l2 * 0.35);

  const minAlong2 = Math.min(0, projP3) - padAlongHinge;
  const maxAlong2 = Math.max(l2, projP3) + padAlongHinge;
  const width2 = Math.max(u2Len * 1.18, l2 * 0.35);

  const makePlaneRect = (minA, maxA, width, uDir, normal, color, name) => {
    const alongLen = Math.max(maxA - minA, EPS * 10);
    const alongCenter = (minA + maxA) / 2;
    const center = vecAdd(
      vecAdd(p1, vecScale(hingeAxis, alongCenter)),
      vecScale(uDir, width / 2)
    );
    // 保证 (axisU, axisV, normal) 严格为右手正交基（det = +1），避免旋转矩阵转四元数退化
    const rightHandedNormal = vecNorm(vecCross(hingeAxis, uDir));
    const alignedNormal = vecDot(normal, rightHandedNormal) >= 0 ? normal : vecScale(normal, -1);
    return {
      name,
      color,
      center,
      axisU: hingeAxis, // 矩形宽方向（沿公共段）
      axisV: uDir,      // 矩形高方向（向对应管段展开）
      normal: alignedNormal,
      sizeU: alongLen,
      sizeV: width,
    };
  };

  const plane1 = makePlaneRect(minAlong1, maxAlong1, width1, u1, normal1, '#ef4444', '平面 1（红）');
  const plane2 = makePlaneRect(minAlong2, maxAlong2, width2, u2, normal2, '#3b82f6', '平面 2（蓝）');

  const hingeMid = vecMid(p1, p2);
  const arcRadius = Math.min(u1Len, u2Len, l2) * 0.32;

  return {
    ok: true,
    orderedSegments,
    p0, p1, p2, p3,
    hingeAxis,
    hingeMid,
    u1,
    u2,
    normal1: plane1.normal,
    normal2: plane2.normal,
    rotationAngle,
    signedRotation,
    acuteDihedral,
    plane1,
    plane2,
    arcRadius,
  };
}

/**
 * 弯制双平面水平切换：
 * - planeIndex = 1：将平面 1（A+B 前两段）刚体旋转至水平面 Z = 0（法向对齐 +Z，公共段 B 对齐 +Y）
 * - planeIndex = 2：将平面 2（B+C 后两段）刚体旋转至水平面 Z = 0（法向对齐 +Z，公共段 B 对齐 +Y）
 */
export function computeBendingPlaneHorizontalPlacement(planesData, planeIndex = 1) {
  if (!planesData || !planesData.ok || !planesData.plane1 || !planesData.plane2) {
    return { ok: false, error: '请先创建弯制平面' };
  }
  const idx = planeIndex === 2 ? 2 : 1;
  const targetPlane = idx === 1 ? planesData.plane1 : planesData.plane2;
  const targetSegments = idx === 1
    ? [planesData.orderedSegments[0], planesData.orderedSegments[1]]
    : [planesData.orderedSegments[1], planesData.orderedSegments[2]];

  const tf = computePlaneToHorizontalTransform(
    targetPlane.normal,
    planesData.hingeAxis,
    planesData.p1
  );
  if (!tf.ok) return tf;

  return {
    ...tf,
    planeIndex: idx,
    planeName: targetPlane.name,
    targetSegments,
  };
}
