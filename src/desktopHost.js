/* ------------------------------------------------------------------
   小鸭壁纸 — 页面宿主适配
   纯函数与浏览器桥接：不依赖 DOM、THREE 或 Tauri API。
   浏览器挂到 window.DuckDesktopHost，Node（测试）通过
   module.exports 导出同一个对象。
------------------------------------------------------------------- */
(function (root, factory) {
  "use strict";

  var api = factory();
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  } else {
    root.DuckDesktopHost = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /** 模式只认 interactive / wallpaper，其他值回退壁纸模式。 */
  function normalizeMode(mode) {
    if (mode === "interactive" || mode === "wallpaper") {
      return mode;
    }
    return "wallpaper";
  }

  /**
   * 由模式与暂停状态推导页面运行设置。
   * 壁纸模式降低开销并隐藏 HUD；暂停值统一转成布尔。
   */
  function computeSettings(options) {
    var source = options || {};
    var mode = normalizeMode(source.mode);
    var settings = {
      mode: mode,
      paused: !!source.paused,
    };

    if (mode === "interactive") {
      settings.hudVisible = true;
      settings.fpsCap = 60;
      settings.autoQuality = true;
      settings.blurPause = false;
    } else {
      settings.hudVisible = false;
      settings.fpsCap = 30;
      settings.autoQuality = false;
      settings.blurPause = false;
    }

    return settings;
  }

  /**
   * 壁纸模式硬暂停：暂停时不再调度帧循环，保留最后一帧。
   * interactive 模式暂停仍要渲染，以支持拖拽/缩放/视角操作；
   * 普通浏览器（mode 缺省或 browser）永远保持原有 60fps 行为。
   */
  function shouldRunFrames(options) {
    var source = options || {};
    if (source.mode === "wallpaper" && source.paused === true) {
      return false;
    }
    return true;
  }

  /** 壁纸硬暂停时需要同步补一帧，避免画质重置/resize 后留下空白。 */
  function shouldRenderPausedFrame(options) {
    return !shouldRunFrames(options);
  }

  /**
   * HUD 过渡时长：减少动态时立即完成（0ms），普通模式 280ms。
   * 非布尔 true（含缺省/非法值）按普通模式处理。
   */
  function hudTransitionMs(reducedMotion) {
    return reducedMotion === true ? 0 : 280;
  }

  /**
   * 帧率采样门：超过 1 秒的恢复帧（挂起/长停帧）不参与降档统计，
   * 避免一个长 dt 直接把低帧计时推过 5 秒阈值。
   */
  function shouldSampleFrame(rawDt) {
    return (
      typeof rawDt === "number" &&
      isFinite(rawDt) &&
      rawDt > 0 &&
      rawDt <= 1
    );
  }

  /**
   * 是否需要在此时把画质恢复到壁纸模式的固定 L0。
   * 只在从自动画质/交互模式切回壁纸且自动画质关闭时触发一次。
   */
  function shouldResetQuality(previous, next) {
    var before = previous || {};
    var after = next || {};
    if (after.mode !== "wallpaper" || after.autoQuality !== false) {
      return false;
    }
    return before.mode !== "wallpaper" || before.autoQuality !== false;
  }

  var HOTKEY_PRESETS = {
    "ctrl-alt-d": true,
    "ctrl-alt-s": true,
    "ctrl-shift-d": true,
    "alt-shift-d": true,
  };

  /** 热键预设 id 必须先校验，非法值回退默认组合。 */
  function validateHotkeyPreset(id) {
    if (
      typeof id === "string" &&
      Object.prototype.hasOwnProperty.call(HOTKEY_PRESETS, id)
    ) {
      return id;
    }
    return "ctrl-alt-d";
  }

  /**
   * 浏览器宿主桥：宿主注入 window.__DUCK_DESKTOP__ 后才创建
   * window.DuckHost。Node 或普通网页无宿主时保持安静。
   * options: { onApply(settings), onPause(paused), onExitError(error) }
   * onExitError 只接收 Esc 退出命令的同步异常或 Promise 拒绝。
   */
  function installBridge(options) {
    var config = options || {};
    var win = typeof window !== "undefined" ? window : null;
    var hostState = win && win.__DUCK_DESKTOP__;
    if (!hostState) return null;

    var settings = computeSettings({
      mode: hostState.mode,
      paused: hostState.paused,
    });
    var currentMode = settings.mode;

    if (typeof config.onApply === "function") {
      config.onApply(settings);
    }
    if (typeof config.onPause === "function") {
      config.onPause(settings.paused);
    }

    var bridge = {
      apply: function (next) {
        var source = next || {};
        var normalized = computeSettings({
          mode: source.mode,
          paused: source.paused,
        });
        currentMode = normalized.mode;
        hostState.mode = normalized.mode;
        // 注入状态与页面保持一致：宿主后续重载/查询时读到最新暂停值。
        hostState.paused = normalized.paused;
        if (typeof config.onApply === "function") {
          config.onApply(normalized);
        }
        // apply 是完整状态：暂停值也必须同步，退出交互时才能恢复播放。
        if (typeof config.onPause === "function") {
          config.onPause(normalized.paused);
        }
        return normalized;
      },
      setPaused: function (paused) {
        var value = !!paused;
        hostState.paused = value;
        if (typeof config.onPause === "function") {
          config.onPause(value);
        }
        return value;
      },
    };

    // 交互模式下 Esc 请求 Rust 退出；壁纸模式与普通浏览器不注册监听。
    // 宿主命令可能同步抛错，也可能返回 rejected Promise；两种都只交给
    // onExitError 记录，绝不让拒绝冒泡成场景 fallback。
    function reportExitError(error) {
      if (typeof config.onExitError !== "function") return;
      try {
        config.onExitError(error);
      } catch (reportError) {
        // 错误上报本身失败时不再制造第二个未处理异常。
        if (typeof console !== "undefined" && console.error) {
          console.error("[小鸭壁纸] 退出交互失败上报异常：", reportError);
        }
      }
    }

    function handleHostKeyDown(event) {
      if (!event || currentMode !== "interactive") return;
      if (event.key !== "Escape" && event.code !== "Escape") return;
      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      var host = win.__DUCK_DESKTOP__ || hostState;
      if (!host || typeof host.exitInteractive !== "function") return;

      var result;
      try {
        result = host.exitInteractive();
      } catch (error) {
        reportExitError(error);
        return;
      }
      if (result && typeof result.then === "function") {
        result.then(undefined, reportExitError);
      }
    }

    if (typeof win.addEventListener === "function") {
      win.addEventListener("keydown", handleHostKeyDown);
    }

    win.DuckHost = bridge;
    return bridge;
  }

  return {
    normalizeMode: normalizeMode,
    computeSettings: computeSettings,
    validateHotkeyPreset: validateHotkeyPreset,
    shouldRunFrames: shouldRunFrames,
    shouldRenderPausedFrame: shouldRenderPausedFrame,
    hudTransitionMs: hudTransitionMs,
    shouldSampleFrame: shouldSampleFrame,
    shouldResetQuality: shouldResetQuality,
    installBridge: installBridge,
  };
});
