import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const LOGIC_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "logic.js",
);
const logic = require(LOGIC_PATH);

test("createRng：同一 seed 产生完全相同的序列", () => {
  const a = logic.createRng(7);
  const b = logic.createRng(7);
  const sequenceA = Array.from({ length: 8 }, () => a());
  const sequenceB = Array.from({ length: 8 }, () => b());

  assert.deepEqual(sequenceA, sequenceB);
});

test("createRng：所有返回值都在 [0, 1) 内", () => {
  const rng = logic.createRng(2024);
  const outOfRange = Array.from({ length: 2000 }, () => rng()).filter(
    (value) => value < 0 || value >= 1,
  );

  assert.deepEqual(outOfRange, []);
});

test("clampDt：负值返回 0", () => {
  assert.equal(logic.clampDt(-0.5), 0);
});

test("clampDt：NaN 返回 0", () => {
  assert.equal(logic.clampDt(Number.NaN), 0);
});

test("clampDt：超过默认上限时截断为 0.05", () => {
  assert.equal(logic.clampDt(0.2), 0.05);
});

test("clampDt：自定义上限生效", () => {
  assert.equal(logic.clampDt(0.1, 0.08), 0.08);
});

test("advanceDistance：按速度与时间推进距离", () => {
  assert.equal(logic.advanceDistance(10, 1.5, 2), 13);
});

test("advanceDistance：非有限参数返回原距离", () => {
  assert.equal(logic.advanceDistance(10, Number.NaN, 2), 10);
});

test("shouldRecycle：z 大于阈值时回收", () => {
  assert.equal(logic.shouldRecycle(12.001), true);
});

test("shouldRecycle：恰好等于阈值时不回收", () => {
  assert.equal(logic.shouldRecycle(12), false);
});

test("recycleTargetZ：默认返回值落在 [-100, -70) 内", () => {
  const z = logic.recycleTargetZ(logic.createRng(42));

  assert.ok(z >= -100 && z < -70, `z=${z} 超出 [-100, -70)`);
});

test("recycleTargetZ：同一 seed 结果可复现", () => {
  const first = logic.recycleTargetZ(logic.createRng(9));
  const second = logic.recycleTargetZ(logic.createRng(9));

  assert.equal(first, second);
});

test("recycleTargetZ：区间颠倒时回退到 min", () => {
  assert.equal(logic.recycleTargetZ(() => 0.5, -70, -100), -70);
});

test("laneOffset：正值侧落在默认 [2.6, 6.5] 内", () => {
  const x = logic.laneOffset(logic.createRng(5), 1);

  assert.ok(x >= 2.6 && x <= 6.5, `x=${x} 超出 [2.6, 6.5]`);
});

test("laneOffset：负值侧返回负偏移且绝对值仍在范围内", () => {
  const x = logic.laneOffset(logic.createRng(5), -1);
  const magnitude = Math.abs(x);

  assert.ok(
    x < 0 && magnitude >= 2.6 && magnitude <= 6.5,
    `x=${x} 不符合负侧范围`,
  );
});

test("laneOffset：自定义 bounds 被采用", () => {
  const rng = logic.createRng(77);
  const bounds = { roadHalf: 1, min: 3, max: 4 };
  const values = Array.from({ length: 20 }, () =>
    Math.abs(logic.laneOffset(rng, 1, bounds)),
  );
  const outside = values.filter((value) => value < 3 || value > 4);

  assert.deepEqual(outside, []);
});

test("laneOffset：非法 bounds 回退到默认范围", () => {
  const rng = logic.createRng(123);
  const bounds = { roadHalf: 5, min: 1, max: 2 };
  const values = Array.from({ length: 20 }, () =>
    Math.abs(logic.laneOffset(rng, 1, bounds)),
  );
  const outside = values.filter((value) => value < 2.6 || value > 6.5);

  assert.deepEqual(outside, []);
});

test("pickWeighted：空数组返回 undefined", () => {
  assert.equal(logic.pickWeighted(logic.createRng(1), []), undefined);
});

test("pickWeighted：按权重落在对应区间", () => {
  const entries = [
    { value: "a", weight: 1 },
    { value: "b", weight: 19 },
  ];

  assert.equal(logic.pickWeighted(() => 0.9, entries), "b");
});

test("pickWeighted：零权重项永远不会被选中", () => {
  const entries = [
    { value: "never", weight: 0 },
    { value: "only", weight: 1 },
    { value: "never-either", weight: 0 },
  ];

  assert.equal(logic.pickWeighted(() => 0.5, entries), "only");
});

test("pickWeighted：权重总和为 0 时返回第一项", () => {
  const entries = [
    { value: "first", weight: 0 },
    { value: "second", weight: 0 },
  ];

  assert.equal(logic.pickWeighted(() => 0.7, entries), "first");
});

test("wheelAngle：按距离与半径换算车轮转角", () => {
  assert.ok(Math.abs(logic.wheelAngle(3.3, 0.33) - 10) < 1e-9);
});

test("wheelAngle：半径非法时回退到 0.33", () => {
  assert.ok(Math.abs(logic.wheelAngle(3.3, 0) - 3.3 / 0.33) < 1e-12);
});

test("wheelAngle：距离非法时返回 0", () => {
  assert.equal(logic.wheelAngle(Number.NaN, 0.33), 0);
});

test("pedalAngle：按齿轮比换算曲柄转角", () => {
  assert.equal(logic.pedalAngle(10, 1.6), 16);
});

test("pedalAngle：齿轮比非法时回退到 1.6", () => {
  assert.equal(logic.pedalAngle(10, Number.NaN), 16);
});

test("pedalAngle：车轮转角非法时返回 0", () => {
  assert.equal(logic.pedalAngle(Number.NaN, 1.6), 0);
});

test("solveLeg：对称骨长时膝盖向前弯曲且两段长度正确", () => {
  const result = logic.solveLeg({
    hip: [0, 1, 0],
    foot: [0, 0.4, 0],
    upper: 0.4,
    lower: 0.4,
  });
  const upperLength = Math.hypot(
    result.knee[0] - 0,
    result.knee[1] - 1,
    result.knee[2] - 0,
  );
  const lowerLength = Math.hypot(
    result.foot[0] - result.knee[0],
    result.foot[1] - result.knee[1],
    result.foot[2] - result.knee[2],
  );

  assert.ok(
    Math.abs(upperLength - 0.4) < 1e-9 &&
      Math.abs(lowerLength - 0.4) < 1e-9 &&
      result.knee[2] < 0 &&
      result.reachable === true,
  );
});

test("solveLeg：完全伸直时膝盖在中点并标记为不可达", () => {
  const result = logic.solveLeg({
    hip: [0, 1, 0],
    foot: [0, 0.2, 0],
    upper: 0.4,
    lower: 0.4,
  });

  assert.ok(
    Math.abs(result.knee[0]) < 1e-6 &&
      Math.abs(result.knee[1] - 0.6) < 2e-3 &&
      Math.abs(result.knee[2]) < 2e-3 &&
      result.reachable === false,
  );
});

test("solveLeg：不可达目标被夹紧且角度保持有限", () => {
  const result = logic.solveLeg({
    hip: [0, 1, 0],
    foot: [0, -1, 0],
    upper: 0.4,
    lower: 0.4,
  });
  const upperLength = Math.hypot(
    result.knee[0] - 0,
    result.knee[1] - 1,
    result.knee[2] - 0,
  );
  const lowerLength = Math.hypot(
    result.foot[0] - result.knee[0],
    result.foot[1] - result.knee[1],
    result.foot[2] - result.knee[2],
  );

  assert.ok(
    Math.abs(result.foot[1] - 0.200001) < 1e-5 &&
      result.reachable === false &&
      Math.abs(upperLength - 0.4) < 1e-6 &&
      Math.abs(lowerLength - 0.4) < 1e-6 &&
      Number.isFinite(result.angles.upper) &&
      Number.isFinite(result.angles.lower),
  );
});

test("solveLeg：前向极向量退化时膝盖仍有限且向上弯曲", () => {
  const result = logic.solveLeg({
    hip: [0, 1, 0],
    foot: [0, 1, -0.4],
    upper: 0.4,
    lower: 0.4,
  });

  assert.ok(
    Number.isFinite(result.knee[0]) &&
      Number.isFinite(result.knee[1]) &&
      Number.isFinite(result.knee[2]) &&
      result.knee[1] > 1 &&
      result.reachable === true,
  );
});

test("solveLeg：非法骨长回退为安全正值且结果全部有限", () => {
  const result = logic.solveLeg({
    hip: [0, 1, 0],
    foot: [0, 0.4, 0],
    upper: 0,
    lower: Number.NaN,
  });
  const values = [
    ...result.knee,
    ...result.foot,
    result.angles.upper,
    result.angles.lower,
  ];

  assert.ok(values.every((value) => Number.isFinite(value)));
});

test("normalizeYaw：超过 π 的角度折回负侧", () => {
  assert.ok(Math.abs(logic.normalizeYaw((Math.PI * 3) / 2) + Math.PI / 2) < 1e-12);
});

test("normalizeYaw：低于 -π 的角度折回正侧", () => {
  assert.ok(Math.abs(logic.normalizeYaw((-Math.PI * 3) / 2) - Math.PI / 2) < 1e-12);
});

test("normalizeYaw：非法值返回 0", () => {
  assert.equal(logic.normalizeYaw(Number.NaN), 0);
});

test("clampCameraPose：yaw 被归一化到 [-π, π)", () => {
  const pose = logic.clampCameraPose({
    yaw: Math.PI * 2 + 0.5,
    pitch: 0.4,
    distance: 5,
  });

  assert.ok(Math.abs(pose.yaw - 0.5) < 1e-12);
});

test("clampCameraPose：pitch 低于下限时夹紧", () => {
  const pose = logic.clampCameraPose({ yaw: 0, pitch: 0.01, distance: 5 });

  assert.equal(pose.pitch, 0.08);
});

test("clampCameraPose：pitch 高于上限时夹紧", () => {
  const pose = logic.clampCameraPose({ yaw: 0, pitch: 1.4, distance: 5 });

  assert.equal(pose.pitch, 0.9);
});

test("clampCameraPose：distance 低于下限时夹紧", () => {
  const pose = logic.clampCameraPose({ yaw: 0, pitch: 0.3, distance: 1 });

  assert.equal(pose.distance, 2.8);
});

test("clampCameraPose：distance 高于上限时夹紧", () => {
  const pose = logic.clampCameraPose({ yaw: 0, pitch: 0.3, distance: 20 });

  assert.equal(pose.distance, 8.5);
});

test("clampCameraPose：非法 pitch 与 distance 回退到跟随默认值", () => {
  const pose = logic.clampCameraPose({
    yaw: Number.NaN,
    pitch: Number.NaN,
    distance: Number.NaN,
  });

  assert.deepEqual(pose, { yaw: 0, pitch: 0.22, distance: 5.2 });
});

test("clampCameraPose：自定义限位生效", () => {
  const pose = logic.clampCameraPose(
    { yaw: 0, pitch: 0.5, distance: 9 },
    { minPitch: 0.2, maxPitch: 0.4, minDistance: 3, maxDistance: 6 },
  );

  assert.deepEqual(pose, { yaw: 0, pitch: 0.4, distance: 6 });
});

test("presetPose：follow 使用侧后方构图", () => {
  assert.deepEqual(logic.presetPose("follow"), {
    yaw: 0.38,
    pitch: 0.22,
    distance: 5.2,
  });
});

test("presetPose：side 看向鸭子侧面", () => {
  assert.deepEqual(logic.presetPose("side"), {
    yaw: Math.PI / 2,
    pitch: 0.16,
    distance: 5,
  });
});

test("presetPose：front 看向鸭子正面", () => {
  assert.deepEqual(logic.presetPose("front"), {
    yaw: Math.PI,
    pitch: 0.12,
    distance: 4.6,
  });
});

test("presetPose：未知名称回退到 follow", () => {
  assert.deepEqual(logic.presetPose("mystery"), {
    yaw: 0.38,
    pitch: 0.22,
    distance: 5.2,
  });
});

test("presetPose：原型链上的名称也回退到 follow", () => {
  assert.deepEqual(logic.presetPose("__proto__"), {
    yaw: 0.38,
    pitch: 0.22,
    distance: 5.2,
  });
});

test("presetPose：每次返回新对象，避免共享引用", () => {
  const first = logic.presetPose("follow");
  first.yaw = 999;

  assert.equal(logic.presetPose("follow").yaw, 0.38);
});

test("pointOnOrbit：yaw 0 位于目标的 +Z 正后方", () => {
  const point = logic.pointOnOrbit(
    { yaw: 0, pitch: 0, distance: 5 },
    [0, 0, 0],
  );

  assert.deepEqual(point, [0, 0, 5]);
});

test("pointOnOrbit：yaw π/2 环绕到目标 +X 侧", () => {
  const point = logic.pointOnOrbit(
    { yaw: Math.PI / 2, pitch: 0, distance: 5 },
    [0, 0, 0],
  );

  assert.ok(
    Math.abs(point[0] - 5) < 1e-12 &&
      Math.abs(point[1]) < 1e-12 &&
      Math.abs(point[2]) < 1e-12,
  );
});

test("pointOnOrbit：yaw π 环绕到目标正前方 -Z", () => {
  const point = logic.pointOnOrbit(
    { yaw: Math.PI, pitch: 0, distance: 5 },
    [0, 0, 0],
  );

  assert.ok(
    Math.abs(point[0]) < 1e-12 &&
      Math.abs(point[1]) < 1e-12 &&
      Math.abs(point[2] + 5) < 1e-12,
  );
});

test("pointOnOrbit：pitch 抬高相机并保留目标高度", () => {
  const point = logic.pointOnOrbit(
    { yaw: 0, pitch: Math.PI / 2, distance: 2 },
    [0, 1, 0],
  );

  assert.ok(
    Math.abs(point[0]) < 1e-12 &&
      Math.abs(point[1] - 3) < 1e-12 &&
      Math.abs(point[2]) < 1e-12,
  );
});

test("pointOnOrbit：默认目标为 [0, 0.75, 0]", () => {
  const point = logic.pointOnOrbit({ yaw: 0, pitch: 0, distance: 1 });

  assert.deepEqual(point, [0, 0.75, 1]);
});

test("shortestAngleDelta：从 0 转到 3π/2 走负向短弧", () => {
  assert.ok(
    Math.abs(
      logic.shortestAngleDelta(0, (Math.PI * 3) / 2) + Math.PI / 2,
    ) < 1e-12,
  );
});

test("shortestAngleDelta：跨越 ±π 时选择短弧", () => {
  const delta = logic.shortestAngleDelta(-3, 3);

  assert.ok(Math.abs(delta - (6 - 2 * Math.PI)) < 1e-12);
});

test("shortestAngleDelta：相同角度返回 0", () => {
  assert.equal(logic.shortestAngleDelta(Math.PI / 4, Math.PI / 4), 0);
});

test("approach：dt 为 0 时保持 current", () => {
  assert.equal(logic.approach(3, 10, 1, 0), 3);
});

test("approach：按指数平滑手算值收敛", () => {
  const value = logic.approach(0, 10, 1, 1);

  assert.ok(Math.abs(value - 10 * (1 - Math.exp(-1))) < 1e-6);
});

test("approach：dt 为负时保持 current", () => {
  assert.equal(logic.approach(3, 10, 1, -0.5), 3);
});

test("approach：lambda 非法时回退为 1", () => {
  const value = logic.approach(0, 10, Number.NaN, 1);

  assert.ok(Math.abs(value - 10 * (1 - Math.exp(-1))) < 1e-9);
});

test("approach：target 非法时保持 current", () => {
  assert.equal(logic.approach(3, Number.NaN, 1, 1), 3);
});

test("resolvePhase：failed 优先于 hidden 与 pausedByUser", () => {
  assert.equal(
    logic.resolvePhase({ failed: true, hidden: true, pausedByUser: true }),
    "failed",
  );
});

test("resolvePhase：hidden 优先于 pausedByUser", () => {
  assert.equal(
    logic.resolvePhase({ hidden: true, pausedByUser: true }),
    "hidden",
  );
});

test("resolvePhase：仅 pausedByUser 为 true 时返回 paused", () => {
  assert.equal(logic.resolvePhase({ pausedByUser: true }), "paused");
});

test("resolvePhase：三个标志全为 false 时返回 running", () => {
  assert.equal(
    logic.resolvePhase({ failed: false, hidden: false, pausedByUser: false }),
    "running",
  );
});

test("resolvePhase：空对象与 undefined 都返回 running", () => {
  assert.deepEqual(
    [logic.resolvePhase({}), logic.resolvePhase(undefined)],
    ["running", "running"],
  );
});

test("nextQuality：40fps 累计 2 秒仍保持 0 档", () => {
  const next = logic.nextQuality({ level: 0, secondsBelow: 0 }, 40, 2);

  assert.deepEqual(next, { level: 0, secondsBelow: 2 });
});

test("nextQuality：累计 5 秒低帧后降一档并清零计时", () => {
  const next = logic.nextQuality({ level: 0, secondsBelow: 2 }, 40, 3);

  assert.deepEqual(next, { level: 1, secondsBelow: 0 });
});

test("nextQuality：60fps 清零计时但不回升", () => {
  const next = logic.nextQuality({ level: 1, secondsBelow: 3 }, 60, 1);

  assert.deepEqual(next, { level: 1, secondsBelow: 0 });
});

test("nextQuality：已是 2 档时低帧不再降", () => {
  const next = logic.nextQuality({ level: 2, secondsBelow: 4 }, 30, 3);

  assert.equal(next.level, 2);
});

test("nextQuality：非法 avgFps 与 dt 安全且不改变状态", () => {
  const results = [
    logic.nextQuality({ level: 1, secondsBelow: 3 }, Number.NaN, 2),
    logic.nextQuality({ level: 1, secondsBelow: 3 }, 30, Number.NaN),
    logic.nextQuality({ level: 1, secondsBelow: 3 }, 30, -5),
    logic.nextQuality(undefined, Number.POSITIVE_INFINITY, 1),
  ];

  assert.deepEqual(results, [
    { level: 1, secondsBelow: 3 },
    { level: 1, secondsBelow: 3 },
    { level: 1, secondsBelow: 3 },
    { level: 0, secondsBelow: 0 },
  ]);
});

test("nextQuality：恰好累计 5 秒时降一档", () => {
  const next = logic.nextQuality({ level: 0, secondsBelow: 0 }, 40, 5);

  assert.deepEqual(next, { level: 1, secondsBelow: 0 });
});

test("nextQuality：越界 level 被夹紧到 0–2", () => {
  const results = [
    logic.nextQuality({ level: 9, secondsBelow: 0 }, 60, 1),
    logic.nextQuality({ level: -4, secondsBelow: 0 }, 60, 1),
  ];

  assert.deepEqual(results, [
    { level: 2, secondsBelow: 0 },
    { level: 0, secondsBelow: 0 },
  ]);
});

test("pickWeighted：同一 seed 的选择序列可复现", () => {
  const entries = [
    { value: "a", weight: 1 },
    { value: "b", weight: 2 },
    { value: "c", weight: 3 },
  ];
  const rngA = logic.createRng(321);
  const rngB = logic.createRng(321);
  const sequenceA = Array.from({ length: 20 }, () =>
    logic.pickWeighted(rngA, entries),
  );
  const sequenceB = Array.from({ length: 20 }, () =>
    logic.pickWeighted(rngB, entries),
  );

  assert.deepEqual(sequenceA, sequenceB);
});
