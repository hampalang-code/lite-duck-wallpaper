/* ------------------------------------------------------------------
   小鸭子的黄昏骑行 — 纯逻辑
   与渲染无关的数学与随机工具。浏览器挂到 window.DuckLogic，
   Node（测试）通过 module.exports 导出同一个对象。
------------------------------------------------------------------- */
(function (root, factory) {
  "use strict";

  var api = factory();
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  } else {
    root.DuckLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /**
   * mulberry32：小而快、可复现的 32 位 PRNG。
   * 返回值落在 [0, 1)。
   */
  function createRng(seed) {
    var state = seed >>> 0;

    return function rng() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 把帧间隔裁剪到可接受的模拟步长，异常值按 0 处理。 */
  function clampDt(dt, maxDt) {
    var limit = typeof maxDt === "number" && isFinite(maxDt) && maxDt > 0
      ? maxDt
      : 0.05;
    if (typeof dt !== "number" || !isFinite(dt) || dt < 0) return 0;
    return Math.min(dt, limit);
  }

  /** 距离推进：distance + speed * dt。 */
  function advanceDistance(distance, speed, dt) {
    if (!isFinite(distance) || !isFinite(speed) || !isFinite(dt)) {
      return distance;
    }
    return distance + speed * dt;
  }

  /** 是否已越过镜头后方，需要回收到远处。 */
  function shouldRecycle(z, behindZ) {
    var limit = typeof behindZ === "number" && isFinite(behindZ) ? behindZ : 12;
    if (!isFinite(z)) return false;
    return z > limit;
  }

  /** 在给定区间内取一个回收用的 z 坐标。 */
  function recycleTargetZ(rng, min, max) {
    var lo = typeof min === "number" && isFinite(min) ? min : -100;
    var hi = typeof max === "number" && isFinite(max) ? max : -70;

    // 区间颠倒或为空时退化为 min，避免产生非法坐标。
    if (!(hi > lo)) return lo;

    var value = rng();
    if (!isFinite(value)) value = 0;
    if (value < 0) value = 0;
    if (value >= 1) value = 1 - Number.EPSILON;
    return lo + value * (hi - lo);
  }

  /** 在道路外侧的车道带内取一个带符号的横向偏移。 */
  function laneOffset(rng, side, bounds) {
    var config = bounds || {};
    var roadHalf =
      typeof config.roadHalf === "number" && isFinite(config.roadHalf)
        ? config.roadHalf
        : 2.2;
    var min =
      typeof config.min === "number" && isFinite(config.min)
        ? config.min
        : 2.6;
    var max =
      typeof config.max === "number" && isFinite(config.max)
        ? config.max
        : 6.5;

    // bounds 必须包含一个位于道路之外的非空区间，否则使用默认值。
    var valid = max > min && min >= 0 && roadHalf >= 0 && min >= roadHalf;
    if (!valid) {
      roadHalf = 2.2;
      min = 2.6;
      max = 6.5;
    }

    var value = rng();
    if (!isFinite(value)) value = 0;
    if (value < 0) value = 0;
    if (value >= 1) value = 1 - Number.EPSILON;

    var magnitude = min + value * (max - min);
    // roadHalf 参与校验，保证返回值不会落入路面或路肩。
    if (magnitude < roadHalf) magnitude = roadHalf;
    return side < 0 ? -magnitude : magnitude;
  }

  /** 车轮转角：走过的距离除以车轮半径；非法输入回退到安全值。 */
  function wheelAngle(distance, radius) {
    if (typeof distance !== "number" || !isFinite(distance)) return 0;
    var safeRadius =
      typeof radius === "number" && isFinite(radius) && radius > 0
        ? radius
        : 0.33;
    return distance / safeRadius;
  }

  /** 曲柄转角：车轮转角乘以齿轮比；非法输入回退到安全值。 */
  function pedalAngle(wheelAngleValue, gearRatio) {
    if (typeof wheelAngleValue !== "number" || !isFinite(wheelAngleValue)) {
      return 0;
    }
    var safeGear =
      typeof gearRatio === "number" && isFinite(gearRatio) && gearRatio > 0
        ? gearRatio
        : 1.6;
    return wheelAngleValue * safeGear;
  }

  /** 读取有限数字；非法值回退到 fallback。 */
  function finiteOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  /** 把偏航角归一化到 [-π, π)；非法值返回 0。 */
  function normalizeYaw(angle) {
    if (typeof angle !== "number" || !isFinite(angle)) return 0;
    var twoPi = Math.PI * 2;
    return angle - Math.floor((angle + Math.PI) / twoPi) * twoPi;
  }

  /** 相机姿态的安全默认值与限位。 */
  var CAMERA_DEFAULTS = {
    yaw: 0,
    pitch: 0.22,
    distance: 5.2,
  };

  var CAMERA_LIMITS = {
    minPitch: 0.08,
    maxPitch: 0.9,
    minDistance: 2.8,
    maxDistance: 8.5,
  };

  var CAMERA_PRESETS = {
    follow: { yaw: 0.38, pitch: 0.22, distance: 5.2 },
    side: { yaw: Math.PI / 2, pitch: 0.16, distance: 5 },
    front: { yaw: Math.PI, pitch: 0.12, distance: 4.6 },
  };

  /** 返回指定视角预设的新姿态对象；未知名称回退到 follow。 */
  function presetPose(name) {
    var preset =
      typeof name === "string" &&
      Object.prototype.hasOwnProperty.call(CAMERA_PRESETS, name)
        ? CAMERA_PRESETS[name]
        : CAMERA_PRESETS.follow;
    return {
      yaw: preset.yaw,
      pitch: preset.pitch,
      distance: preset.distance,
    };
  }

  /** 返回把 from 转到 to 的最短角度差，范围 [-π, π]。 */
  function shortestAngleDelta(from, to) {
    if (
      typeof from !== "number" ||
      !isFinite(from) ||
      typeof to !== "number" ||
      !isFinite(to)
    ) {
      return 0;
    }
    return normalizeYaw(to - from);
  }

  /** 按球坐标计算相机位置；yaw 0 位于目标正后方 +Z。 */
  function pointOnOrbit(pose, target) {
    var source = pose || {};
    var point = Array.isArray(target) ? target : [0, 0.75, 0];

    var yaw = normalizeYaw(source.yaw);
    var pitch = finiteOr(source.pitch, CAMERA_DEFAULTS.pitch);
    var distance = finiteOr(source.distance, CAMERA_DEFAULTS.distance);
    var targetX = finiteOr(point[0], 0);
    var targetY = finiteOr(point[1], 0.75);
    var targetZ = finiteOr(point[2], 0);
    var horizontal = Math.cos(pitch) * distance;

    return [
      targetX + Math.sin(yaw) * horizontal,
      targetY + Math.sin(pitch) * distance,
      targetZ + Math.cos(yaw) * horizontal,
    ];
  }

  /** 指数平滑：current 向 target 趋近；dt 非正时保持不变。 */
  function approach(current, target, lambda, dt) {
    var value = finiteOr(current, 0);
    if (typeof target !== "number" || !isFinite(target)) return value;
    if (typeof dt !== "number" || !isFinite(dt) || dt <= 0) return value;

    var rate = finiteOr(lambda, 1);
    if (!(rate > 0)) rate = 1;

    return value + (target - value) * (1 - Math.exp(-rate * dt));
  }

  /** 把相机姿态夹紧到合法范围；非法值回退到跟随预设的安全值。 */
  function clampCameraPose(pose, limits) {
    var source = pose || {};
    var config = limits || {};

    var minPitch = finiteOr(config.minPitch, CAMERA_LIMITS.minPitch);
    var maxPitch = finiteOr(config.maxPitch, CAMERA_LIMITS.maxPitch);
    if (minPitch > maxPitch) {
      minPitch = CAMERA_LIMITS.minPitch;
      maxPitch = CAMERA_LIMITS.maxPitch;
    }

    var pitch = finiteOr(source.pitch, CAMERA_DEFAULTS.pitch);
    pitch = Math.min(Math.max(pitch, minPitch), maxPitch);

    var minDistance = finiteOr(config.minDistance, CAMERA_LIMITS.minDistance);
    var maxDistance = finiteOr(config.maxDistance, CAMERA_LIMITS.maxDistance);
    if (minDistance > maxDistance) {
      minDistance = CAMERA_LIMITS.minDistance;
      maxDistance = CAMERA_LIMITS.maxDistance;
    }

    var distance = finiteOr(source.distance, CAMERA_DEFAULTS.distance);
    distance = Math.min(Math.max(distance, minDistance), maxDistance);

    return {
      yaw: normalizeYaw(source.yaw),
      pitch: pitch,
      distance: distance,
    };
  }

  /**
   * 二骨 IK（纯数组运算，不依赖 THREE）。
   * hip / foot 为 [x, y, z]，upper / lower 为两段骨长。
   * 膝盖朝前（-Z）：把前向向量投影到垂直于 hip→foot 的平面作为弯曲方向。
   * 返回 { knee, foot, angles, reachable }；angles 为两段在 YZ 平面内
   * 绕 +X 轴相对“正下方”的转角，正方向指向 -Z（前方）。
   */
  function solveLeg(options) {
    var config = options || {};
    var hipSource = config.hip || [0, 0, 0];
    var footTargetSource = config.foot || [0, 0, 0];
    var hip = [
      finiteOr(hipSource[0], 0),
      finiteOr(hipSource[1], 0),
      finiteOr(hipSource[2], 0),
    ];
    var footTarget = [
      finiteOr(footTargetSource[0], 0),
      finiteOr(footTargetSource[1], 0),
      finiteOr(footTargetSource[2], 0),
    ];
    // 骨长必须为正；非法值回退到 0.3，避免除零与 NaN。
    var upper = finiteOr(config.upper, 0);
    var lower = finiteOr(config.lower, 0);
    if (!(upper > 0)) upper = 0.3;
    if (!(lower > 0)) lower = 0.3;

    var dx = footTarget[0] - hip[0];
    var dy = footTarget[1] - hip[1];
    var dz = footTarget[2] - hip[2];
    var rawDist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    var dirX = rawDist > 0 ? dx / rawDist : 0;
    var dirY = rawDist > 0 ? dy / rawDist : -1;
    var dirZ = rawDist > 0 ? dz / rawDist : 0;

    // 目标超出骨链可达范围时沿方向夹紧，并标记 reachable=false。
    var minReach = Math.abs(upper - lower) + 1e-6;
    var maxReach = upper + lower - 1e-6;
    var reachable = rawDist >= minReach && rawDist <= maxReach;
    var dist = Math.min(Math.max(rawDist, minReach), maxReach);
    var foot = [
      hip[0] + dirX * dist,
      hip[1] + dirY * dist,
      hip[2] + dirZ * dist,
    ];

    var along = (upper * upper - lower * lower + dist * dist) / (2 * dist);
    var h = Math.sqrt(Math.max(0, upper * upper - along * along));

    // 前向 [0, 0, -1] 去掉沿骨链方向的分量，得到膝盖弯曲的极向量。
    var dot = -dirZ;
    var poleX = -dirX * dot;
    var poleY = -dirY * dot;
    var poleZ = -1 - dirZ * dot;
    var poleLength = Math.sqrt(
      poleX * poleX + poleY * poleY + poleZ * poleZ,
    );

    // 前向与骨链平行时投影退化，改用 [0, 1, 0] 投影兜底。
    if (!(poleLength > 1e-9)) {
      dot = dirY;
      poleX = -dirX * dot;
      poleY = 1 - dirY * dot;
      poleZ = -dirZ * dot;
      poleLength = Math.sqrt(
        poleX * poleX + poleY * poleY + poleZ * poleZ,
      );
    }
    if (!(poleLength > 1e-9)) {
      poleX = 1;
      poleY = 0;
      poleZ = 0;
      poleLength = 1;
    }

    poleX /= poleLength;
    poleY /= poleLength;
    poleZ /= poleLength;

    var knee = [
      hip[0] + dirX * along + poleX * h,
      hip[1] + dirY * along + poleY * h,
      hip[2] + dirZ * along + poleZ * h,
    ];

    // YZ 平面角度：以正下方为 0，绕 +X 旋转，正方向指向 -Z（前方）。
    var upperAngle = Math.atan2(
      -(knee[2] - hip[2]),
      -(knee[1] - hip[1]),
    );
    var lowerAngle = Math.atan2(
      -(foot[2] - knee[2]),
      -(foot[1] - knee[1]),
    );

    return {
      knee: knee,
      foot: foot,
      angles: { upper: upperAngle, lower: lowerAngle },
      reachable: reachable,
    };
  }

  /** 按权重从 [{ value, weight }] 中选一个 value。 */
  function pickWeighted(rng, entries) {
    if (!Array.isArray(entries) || entries.length === 0) return undefined;

    var total = 0;
    var i;
    for (i = 0; i < entries.length; i += 1) {
      var weight = entries[i].weight;
      if (typeof weight === "number" && isFinite(weight) && weight > 0) {
        total += weight;
      }
    }

    // 全零权重时退化到第一项，保证调用方总能拿到值。
    if (!(total > 0)) return entries[0].value;

    var value = rng();
    if (!isFinite(value)) value = 0;
    if (value < 0) value = 0;
    if (value >= 1) value = 1 - Number.EPSILON;

    var target = value * total;
    var cursor = 0;
    for (i = 0; i < entries.length; i += 1) {
      var w = entries[i].weight;
      if (typeof w !== "number" || !isFinite(w) || w <= 0) continue;
      cursor += w;
      if (target < cursor) return entries[i].value;
    }

    return entries[entries.length - 1].value;
  }

  /**
   * 解析运行相位：失败 > 页面隐藏 > 用户暂停 > 运行中。
   * 入参只读，缺省或非法输入一律视为 false。
   */
  function resolvePhase(options) {
    var state = options || {};
    if (state.failed) return "failed";
    if (state.hidden) return "hidden";
    if (state.pausedByUser) return "paused";
    return "running";
  }

  /**
   * 画质自适应：帧率低于阈值并持续一段时间后降一档；只降不升。
   * 返回新的状态对象，不修改入参。
   */
  function nextQuality(state, avgFps, dt) {
    var source = state || {};
    var level = Math.round(finiteOr(source.level, 0));
    // 画质档位只有 0–2；非法或越界输入一律夹紧。
    if (level < 0) level = 0;
    else if (level > 2) level = 2;

    var secondsBelow = finiteOr(source.secondsBelow, 0);
    if (secondsBelow < 0) secondsBelow = 0;

    if (typeof avgFps !== "number" || !isFinite(avgFps)) {
      // 无法判断帧率时不累计、不降级，保持既有状态。
      return { level: level, secondsBelow: secondsBelow };
    }

    var step = typeof dt === "number" && isFinite(dt) && dt > 0 ? dt : 0;
    secondsBelow += step;

    var lowFps = avgFps < 45;
    var highFps = avgFps >= 45;

    if (highFps) {
      // 帧率恢复只清除低帧计时，不回升高画质档位。
      return { level: level, secondsBelow: 0 };
    }

    if (lowFps && secondsBelow >= 5) {
      if (level >= 2) {
        // 已是最低画质：保持 2 档，计时归零，避免长时间低帧后无意义累积。
        return { level: 2, secondsBelow: 0 };
      }
      return { level: level + 1, secondsBelow: 0 };
    }

    return { level: level, secondsBelow: secondsBelow };
  }

  return {
    createRng: createRng,
    resolvePhase: resolvePhase,
    clampDt: clampDt,
    advanceDistance: advanceDistance,
    wheelAngle: wheelAngle,
    pedalAngle: pedalAngle,
    solveLeg: solveLeg,
    shouldRecycle: shouldRecycle,
    recycleTargetZ: recycleTargetZ,
    laneOffset: laneOffset,
    pickWeighted: pickWeighted,
    normalizeYaw: normalizeYaw,
    clampCameraPose: clampCameraPose,
    presetPose: presetPose,
    pointOnOrbit: pointOnOrbit,
    shortestAngleDelta: shortestAngleDelta,
    approach: approach,
    nextQuality: nextQuality,
  };
});
