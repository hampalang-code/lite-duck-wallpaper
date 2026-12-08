import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const HOST_PATH = join(TEST_DIR, "..", "src", "desktopHost.js");
const LOGIC_PATH = join(TEST_DIR, "..", "src", "logic.js");
const host = require(HOST_PATH);
const logic = require(LOGIC_PATH);

test("normalizeMode：interactive 与 wallpaper 原样返回", () => {
  assert.deepEqual(
    [host.normalizeMode("interactive"), host.normalizeMode("wallpaper")],
    ["interactive", "wallpaper"],
  );
});

test("normalizeMode：非法值回退 wallpaper", () => {
  assert.equal(host.normalizeMode("fullscreen"), "wallpaper");
});

test("computeSettings：wallpaper 隐藏 HUD、30fps、关闭自适应与失焦暂停", () => {
  assert.deepEqual(host.computeSettings({ mode: "wallpaper" }), {
    mode: "wallpaper",
    hudVisible: false,
    fpsCap: 30,
    autoQuality: false,
    blurPause: false,
    paused: false,
  });
});

test("computeSettings：interactive 显示 HUD、60fps、开启自适应与保留暂停", () => {
  assert.deepEqual(
    host.computeSettings({ mode: "interactive", paused: true }),
    {
      mode: "interactive",
      hudVisible: true,
      fpsCap: 60,
      autoQuality: true,
      blurPause: false,
      paused: true,
    },
  );
});

test("computeSettings：非法模式按 wallpaper 且 paused 原样保留", () => {
  assert.deepEqual(host.computeSettings({ mode: "fullscreen", paused: true }), {
    mode: "wallpaper",
    hudVisible: false,
    fpsCap: 30,
    autoQuality: false,
    blurPause: false,
    paused: true,
  });
});

test("validateHotkeyPreset：四个合法 id 原样返回", () => {
  assert.deepEqual(
    [
      "ctrl-alt-d",
      "ctrl-alt-s",
      "ctrl-shift-d",
      "alt-shift-d",
    ].map(host.validateHotkeyPreset),
    ["ctrl-alt-d", "ctrl-alt-s", "ctrl-shift-d", "alt-shift-d"],
  );
});

test("validateHotkeyPreset：非法 id 回退 ctrl-alt-d", () => {
  assert.equal(host.validateHotkeyPreset("ctrl-alt-x"), "ctrl-alt-d");
});

test("installBridge：Node 无 window 时安全返回 null", () => {
  assert.equal(host.installBridge({}), null);
});

test("installBridge：window 无宿主注入时不创建 DuckHost", () => {
  const fakeWindow = {};
  globalThis.window = fakeWindow;
  try {
    const result = host.installBridge({});
    assert.deepEqual(
      { result, duckHost: fakeWindow.DuckHost },
      { result: null, duckHost: undefined },
    );
  } finally {
    delete globalThis.window;
  }
});

test("installBridge：按宿主初始状态应用设置与暂停", () => {
  const calls = [];
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "interactive", paused: true },
  };
  globalThis.window = fakeWindow;
  try {
    host.installBridge({
      onApply: (settings) => calls.push(["apply", settings]),
      onPause: (paused) => calls.push(["pause", paused]),
    });
    assert.deepEqual(calls, [
      [
        "apply",
        {
          mode: "interactive",
          hudVisible: true,
          fpsCap: 60,
          autoQuality: true,
          blurPause: false,
          paused: true,
        },
      ],
      ["pause", true],
    ]);
  } finally {
    delete globalThis.window;
  }
});

test("installBridge：存在宿主时创建并返回 window.DuckHost", () => {
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "wallpaper", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    const bridge = host.installBridge({});
    assert.equal(bridge, fakeWindow.DuckHost);
  } finally {
    delete globalThis.window;
  }
});

test("installBridge：DuckHost 暴露 apply 与 setPaused", () => {
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "wallpaper", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    host.installBridge({});
    assert.deepEqual(Object.keys(fakeWindow.DuckHost).sort(), [
      "apply",
      "setPaused",
    ]);
  } finally {
    delete globalThis.window;
  }
});

test("DuckHost.apply：归一化 mode 与 paused 后交给 onApply", () => {
  const applied = [];
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "interactive", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    const bridge = host.installBridge({
      onApply: (settings) => applied.push(settings),
    });
    bridge.apply({ mode: "bogus", paused: true });
    assert.deepEqual(applied[applied.length - 1], {
      mode: "wallpaper",
      hudVisible: false,
      fpsCap: 30,
      autoQuality: false,
      blurPause: false,
      paused: true,
    });
  } finally {
    delete globalThis.window;
  }
});

test("DuckHost.setPaused：非布尔暂停值转成布尔后交给 onPause", () => {
  const pausedValues = [];
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "wallpaper", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    const bridge = host.installBridge({
      onPause: (paused) => pausedValues.push(paused),
    });
    bridge.setPaused("yes");
    assert.equal(pausedValues[pausedValues.length - 1], true);
  } finally {
    delete globalThis.window;
  }
});

test("DuckHost.apply：同步 __DUCK_DESKTOP__.paused", () => {
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "interactive", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    const bridge = host.installBridge({});
    bridge.apply({ mode: "wallpaper", paused: true });
    assert.equal(fakeWindow.__DUCK_DESKTOP__.paused, true);
    bridge.apply({ mode: "interactive", paused: false });
    assert.equal(fakeWindow.__DUCK_DESKTOP__.paused, false);
  } finally {
    delete globalThis.window;
  }
});

test("DuckHost.setPaused：同步 __DUCK_DESKTOP__.paused", () => {
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: "wallpaper", paused: false },
  };
  globalThis.window = fakeWindow;
  try {
    const bridge = host.installBridge({});
    bridge.setPaused(true);
    assert.equal(fakeWindow.__DUCK_DESKTOP__.paused, true);
    bridge.setPaused(0);
    assert.equal(fakeWindow.__DUCK_DESKTOP__.paused, false);
  } finally {
    delete globalThis.window;
  }
});

test("shouldRunFrames：仅壁纸模式暂停时停止帧循环", () => {
  assert.deepEqual(
    [
      host.shouldRunFrames({ mode: "wallpaper", paused: true }),
      host.shouldRunFrames({ mode: "wallpaper", paused: false }),
      host.shouldRunFrames({ mode: "interactive", paused: true }),
      host.shouldRunFrames({ mode: "interactive", paused: false }),
      host.shouldRunFrames({ mode: "browser", paused: true }),
      host.shouldRunFrames({ mode: "browser", paused: false }),
      host.shouldRunFrames({}),
    ],
    [false, true, true, true, true, true, true],
  );
});

test("shouldRunFrames：paused 非布尔 true 不触发壁纸硬暂停", () => {
  assert.equal(host.shouldRunFrames({ mode: "wallpaper", paused: 1 }), true);
});

test("shouldRenderPausedFrame：仅壁纸模式暂停时需要补帧", () => {
  assert.deepEqual(
    [
      host.shouldRenderPausedFrame({ mode: "wallpaper", paused: true }),
      host.shouldRenderPausedFrame({ mode: "wallpaper", paused: false }),
      host.shouldRenderPausedFrame({ mode: "interactive", paused: true }),
      host.shouldRenderPausedFrame({ mode: "interactive", paused: false }),
    ],
    [true, false, false, false],
  );
});

test("hudTransitionMs：仅布尔 true 返回 0，其余按普通 280ms", () => {
  assert.deepEqual(
    [
      host.hudTransitionMs(true),
      host.hudTransitionMs(false),
      host.hudTransitionMs("true"),
      host.hudTransitionMs(1),
      host.hudTransitionMs(null),
      host.hudTransitionMs(undefined),
    ],
    [0, 280, 280, 280, 280, 280],
  );
});

test("shouldSampleFrame：0 到 1 秒（含 1 秒）的帧参与采样", () => {
  assert.deepEqual(
    [0, 0.016, 0.5, 1].map(host.shouldSampleFrame),
    [false, true, true, true],
  );
});

test("shouldSampleFrame：超过 1 秒、负数与非法值不采样", () => {
  assert.deepEqual(
    [1.001, 30, -1, Number.NaN, Number.POSITIVE_INFINITY, "0.016", undefined].map(
      host.shouldSampleFrame,
    ),
    [false, false, false, false, false, false, false],
  );
});

/** 模拟 main.trackFrame 的采样门：长恢复帧只重置窗口，不送入降档。 */
function feedQualitySample(state, rawDt, avgFps) {
  if (!host.shouldSampleFrame(rawDt)) return state;
  return logic.nextQuality(state, avgFps, rawDt);
}

test("长恢复帧：一个 30 秒停帧不会跨过 5 秒阈值直接降档", () => {
  const next = feedQualitySample(
    { level: 0, secondsBelow: 0 },
    30,
    1 / 30,
  );
  assert.deepEqual(next, { level: 0, secondsBelow: 0 });
});

test("正常低帧：连续 5 秒 40fps 仍按规则降到 1 档", () => {
  let state = { level: 0, secondsBelow: 0 };
  for (let second = 0; second < 5; second += 1) {
    assert.equal(host.shouldSampleFrame(1), true);
    state = feedQualitySample(state, 1, 40);
  }
  assert.equal(state.level, 1);
});

test("shouldResetQuality：交互降档后回壁纸需要恢复 L0", () => {
  assert.deepEqual(
    [
      host.shouldResetQuality(
        { mode: "interactive", autoQuality: true },
        { mode: "wallpaper", autoQuality: false },
      ),
      host.shouldResetQuality(
        { mode: "wallpaper", autoQuality: true },
        { mode: "wallpaper", autoQuality: false },
      ),
      host.shouldResetQuality(
        { mode: "wallpaper", autoQuality: false },
        { mode: "wallpaper", autoQuality: false },
      ),
      host.shouldResetQuality(
        { mode: "wallpaper", autoQuality: false },
        { mode: "interactive", autoQuality: true },
      ),
      host.shouldResetQuality(
        { mode: "browser", autoQuality: true },
        { mode: "wallpaper", autoQuality: false },
      ),
    ],
    [true, true, false, false, true],
  );
});

test("shouldResetQuality：壁纸模式下自动画质保持开启时不重置", () => {
  assert.equal(
    host.shouldResetQuality(
      { mode: "wallpaper", autoQuality: false },
      { mode: "wallpaper", autoQuality: true },
    ),
    false,
  );
});

/**
 * 搭建 fake window 并挂载宿主桥，返回捕获到的 keydown 监听器。
 * 安装完成后恢复 globalThis.window，模拟浏览器环境退出。
 */
function installFakeBridge(options) {
  const config = options || {};
  const listeners = {};
  const fakeWindow = {
    __DUCK_DESKTOP__: { mode: config.mode || "wallpaper", paused: false },
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
  };
  if (typeof config.exitInteractive === "function") {
    fakeWindow.__DUCK_DESKTOP__.exitInteractive = config.exitInteractive;
  }

  globalThis.window = fakeWindow;
  let bridge;
  try {
    bridge = host.installBridge(config.bridgeOptions || {});
  } finally {
    delete globalThis.window;
  }

  return { bridge, fakeWindow, listeners };
}

test("Esc：interactive 模式只调用一次 exitInteractive 并阻止默认行为", () => {
  let exits = 0;
  let prevented = 0;
  const { listeners } = installFakeBridge({
    mode: "interactive",
    exitInteractive: () => {
      exits += 1;
    },
  });

  listeners.keydown({
    key: "Escape",
    code: "Escape",
    preventDefault: () => {
      prevented += 1;
    },
  });

  assert.deepEqual({ exits, prevented }, { exits: 1, prevented: 1 });
});

test("Esc：wallpaper 模式不调用 exitInteractive", () => {
  let exits = 0;
  const { listeners } = installFakeBridge({
    mode: "wallpaper",
    exitInteractive: () => {
      exits += 1;
    },
  });

  listeners.keydown({ key: "Escape", code: "Escape" });

  assert.equal(exits, 0);
});

test("Esc：非 Escape 按键不调用 exitInteractive", () => {
  let exits = 0;
  const { listeners } = installFakeBridge({
    mode: "interactive",
    exitInteractive: () => {
      exits += 1;
    },
  });

  listeners.keydown({ key: "Enter", code: "Enter" });

  assert.equal(exits, 0);
});

test("Esc：apply 切到 interactive 后才允许退出", () => {
  let exits = 0;
  const { bridge, listeners } = installFakeBridge({
    mode: "wallpaper",
    exitInteractive: () => {
      exits += 1;
    },
  });

  listeners.keydown({ key: "Escape", code: "Escape" });
  bridge.apply({ mode: "interactive", paused: false });
  listeners.keydown({ key: "Escape", code: "Escape" });

  assert.equal(exits, 1);
});

test("Esc：exitInteractive 的 Promise reject 交给 onExitError 且不抛出", async () => {
  const failure = new Error("ipc unavailable");
  const errors = [];
  const { listeners } = installFakeBridge({
    mode: "interactive",
    exitInteractive: () => Promise.reject(failure),
    bridgeOptions: {
      onExitError: (error) => errors.push(error),
    },
  });

  assert.doesNotThrow(() => {
    listeners.keydown({ key: "Escape", code: "Escape" });
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(errors, [failure]);
});

test("Esc：exitInteractive 同步抛错交给 onExitError 且不抛出", () => {
  const failure = new Error("invoke threw");
  const errors = [];
  const { listeners } = installFakeBridge({
    mode: "interactive",
    exitInteractive: () => {
      throw failure;
    },
    bridgeOptions: {
      onExitError: (error) => errors.push(error),
    },
  });

  assert.doesNotThrow(() => {
    listeners.keydown({ key: "Escape", code: "Escape" });
  });
  assert.deepEqual(errors, [failure]);
});
