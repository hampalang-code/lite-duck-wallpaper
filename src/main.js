/* ------------------------------------------------------------------
   小鸭子的黄昏骑行 — 启动与主循环
   等待 DOM 就绪，创建舞台并驱动 requestAnimationFrame。
   相机交互、视角按钮与暂停/可见性状态机。
   运行期错误边界：帧内或全局未捕获异常只记录一次并切换到静态兜底。
------------------------------------------------------------------- */
(function () {
  "use strict";

  // 兜底状态放在闭包层：帧循环与全局错误监听共享，保证只显示/记录一次。
  var appState = null;
  var fallbackShown = false;
  var errorLogged = false;

  /**
   * 切换到静态兜底：标记失败以停止帧循环、显示中文提示、
   * 把 HUD 从可访问性树与 Tab 顺序中移除，并记录一次错误。
   */
  function showFallback(error) {
    if (appState) {
      appState.failed = true;
    }

    if (!fallbackShown) {
      fallbackShown = true;

      var fallback = document.getElementById("fallback");
      if (fallback) {
        fallback.hidden = false;
      }

      // 覆盖层已铺满视口，HUD 与画布不应再接收指针或被读屏聚焦。
      // 先 inert 让焦点移出 HUD，再 aria-hidden，避免浏览器因焦点在内部而忽略隐藏。
      var hud = document.getElementById("hud");
      if (hud) {
        hud.setAttribute("inert", "");
        hud.setAttribute("aria-hidden", "true");
      }

      var canvas = document.getElementById("scene");
      if (canvas) {
        canvas.setAttribute("aria-hidden", "true");
      }

      document.documentElement.classList.remove("is-ready");
    }

    if (!errorLogged) {
      errorLogged = true;
      console.error("[小鸭骑行] 3D 场景无法继续运行：", error);
    }
  }

  /** 未捕获的脚本错误：转为静态兜底，并抑制浏览器重复输出同一错误。 */
  function handleGlobalError(event) {
    // 资源加载失败的 error 事件目标是元素，与脚本运行无关，交给浏览器处理。
    if (event && event.target && event.target !== window) return;
    if (event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    var reason =
      event && (event.error || (event.message ? new Error(event.message) : null));
    showFallback(reason || new Error("未知运行错误"));
  }

  /** 未处理的 Promise 拒绝：同样转为静态兜底，避免控制台重复刷屏。 */
  function handleUnhandledRejection(event) {
    if (event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    var reason = event ? event.reason : null;
    showFallback(reason instanceof Error ? reason : new Error(String(reason)));
  }

  function start() {
    try {
      boot();
    } catch (error) {
      // 初始化阶段（含 createStage 抛错 / WebGL 不可用）的兜底。
      showFallback(error);
    }
  }

  function boot() {
    var canvas = document.getElementById("scene");

    // 播放状态：页面加载时若已隐藏，视为自动暂停且需用户手动继续。
    var state = {
      failed: false,
      hidden: !!document.hidden,
      pausedByUser: false,
      hostPaused: false,
    };
    appState = state;
    if (state.hidden) {
      state.pausedByUser = true;
    }

    // 页面默认设置：普通浏览器与无宿主注入时保持既有行为。
    var hostSettings = {
      mode: "browser",
      hudVisible: true,
      fpsCap: 60,
      autoQuality: true,
      blurPause: true,
      paused: false,
    };

    // 桌面宿主注入时通常从壁纸模式启动：先隐藏 HUD，避免首帧闪一下。
    // 普通浏览器没有 __DUCK_DESKTOP__ 时不做任何改动。
    if (window.__DUCK_DESKTOP__) {
      var initialHud = document.getElementById("hud");
      if (initialHud) {
        initialHud.style.display = "none";
        initialHud.style.opacity = "0";
        initialHud.setAttribute("aria-hidden", "true");
      }
    }

    // 单一 rAF 句柄与计时：壁纸硬暂停时取消待执行帧，恢复时重置计时。
    var frameHandle = 0;
    var isReady = false;
    var lastTime = 0;
    var lastRenderedAt = 0;
    // HUD 淡出状态：hudShown 表示逻辑上处于可见状态，隐藏定时器用于收尾。
    var hudShown = false;
    var hudHideTimer = 0;

    window.addEventListener("error", handleGlobalError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    if (!canvas) {
      throw new Error("缺少 canvas#scene");
    }

    if (!window.THREE || !window.DuckScene || !window.DuckLogic) {
      throw new Error("Three.js、场景或逻辑模块未加载");
    }

    var stage;
    try {
      stage = window.DuckScene.createStage({ canvas: canvas });
    } catch (error) {
      // WebGL 不可用或上下文创建失败：显示兜底提示，停止启动。
      showFallback(error);
      return;
    }

    var cameraRig = stage.cameraRig;
    var ui = null;
    var lastPreset = cameraRig ? cameraRig.preset : null;

    // ---------- T-012：帧率采样与自动降级 ----------
    // 只在 running 相位累计；每秒左右计算一次平均帧率并交给纯逻辑判定。
    var qualityState = { level: 0, secondsBelow: 0 };
    var fpsFrames = 0;
    var fpsElapsed = 0;

    function resetFpsWindow() {
      fpsFrames = 0;
      fpsElapsed = 0;
    }

    /** 长停帧（>1s）的恢复帧不参与降档统计；无宿主模块时保持旧行为。 */
    function shouldSample(rawDt) {
      var api = window.DuckDesktopHost;
      if (api && typeof api.shouldSampleFrame === "function") {
        return api.shouldSampleFrame(rawDt);
      }
      return rawDt > 0;
    }

    function trackFrame(rawDt) {
      if (!hostSettings.autoQuality) {
        // 关闭自动画质后不累计低帧时间，避免重新开启时立即降档。
        qualityState.secondsBelow = 0;
        resetFpsWindow();
        return;
      }
      if (phase() !== "running") {
        // 暂停/隐藏期间不统计，也不推进低帧计时。
        resetFpsWindow();
        return;
      }
      if (!(rawDt > 0)) return;
      if (!shouldSample(rawDt)) {
        // 只重置统计窗口，不把长停帧时长送入 nextQuality。
        resetFpsWindow();
        return;
      }

      fpsFrames += 1;
      fpsElapsed += rawDt;
      if (fpsElapsed < 1) return;

      var logic = window.DuckLogic;
      if (!logic || typeof logic.nextQuality !== "function") {
        resetFpsWindow();
        return;
      }

      var avgFps = fpsFrames / fpsElapsed;
      var previousLevel = qualityState.level;
      qualityState = logic.nextQuality(qualityState, avgFps, fpsElapsed);

      if (qualityState.level !== previousLevel && stage.setQuality) {
        stage.setQuality(qualityState.level);
      }

      resetFpsWindow();
    }

    // ---------- T-012：prefers-reduced-motion 同步 ----------
    var motionQuery = null;

    function syncReducedMotion() {
      if (motionQuery && stage.setReducedMotion) {
        stage.setReducedMotion(motionQuery.matches);
      }
    }

    if (typeof window.matchMedia === "function") {
      motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (motionQuery) {
        if (typeof motionQuery.addEventListener === "function") {
          motionQuery.addEventListener("change", syncReducedMotion);
        } else if (typeof motionQuery.addListener === "function") {
          motionQuery.addListener(syncReducedMotion);
        }
        syncReducedMotion();
      }
    }

    /** 当前相位：failed > hidden > hostPaused > paused > running。 */
    function phase() {
      if (state.failed) return "failed";
      if (state.hidden) return "hidden";
      if (state.hostPaused) return "paused";
      return window.DuckLogic.resolvePhase(state);
    }

    /** 让暂停按钮文案与 aria-pressed 跟随当前相位。 */
    function syncPausedUI() {
      if (ui && ui.setPaused) {
        ui.setPaused(phase() !== "running");
      }
    }

    function clearHudHideTimer() {
      if (!hudHideTimer) return;
      window.clearTimeout(hudHideTimer);
      hudHideTimer = 0;
    }

    /** 减少动态时 HUD 立即切换；普通模式使用 280ms 透明度过渡。 */
    function hudTransitionDuration() {
      var reducedMotion = !!(motionQuery && motionQuery.matches);
      var api = window.DuckDesktopHost;
      if (api && typeof api.hudTransitionMs === "function") {
        return api.hudTransitionMs(reducedMotion);
      }
      return reducedMotion ? 0 : 280;
    }

    /** 淡入 HUD；快速重新显示时取消尚未执行的隐藏收尾。 */
    function showHud(hud) {
      clearHudHideTimer();
      var duration = hudTransitionDuration();
      hud.style.display = "";
      hud.removeAttribute("aria-hidden");
      hud.style.transition =
        duration > 0 ? "opacity " + duration + "ms ease-out" : "none";
      hud.style.opacity = "0";
      // 强制一次样式计算，让浏览器从 0 开始过渡。
      if (duration > 0) void hud.offsetWidth;
      hud.style.opacity = "1";
      hudShown = true;
    }

    /** 淡出 HUD，等待过渡结束后再 display:none；首次隐藏直接完成避免闪烁。 */
    function hideHud(hud) {
      clearHudHideTimer();
      hud.setAttribute("aria-hidden", "true");

      if (!hudShown) {
        hud.style.transition = "none";
        hud.style.opacity = "0";
        hud.style.display = "none";
        return;
      }

      hudShown = false;
      var duration = hudTransitionDuration();
      if (duration === 0) {
        // 减少动态：不等待过渡，立即隐藏。
        hud.style.transition = "none";
        hud.style.opacity = "0";
        hud.style.display = "none";
        return;
      }

      hud.style.transition = "opacity " + duration + "ms ease-out";
      hud.style.opacity = "0";
      hudHideTimer = window.setTimeout(function () {
        hudHideTimer = 0;
        hud.style.display = "none";
      }, duration);
    }

    /** 宿主是否允许继续调度帧：壁纸暂停时硬停止，交互暂停继续渲染。 */
    function framesAllowed() {
      var api = window.DuckDesktopHost;
      if (api && typeof api.shouldRunFrames === "function") {
        return api.shouldRunFrames({
          mode: hostSettings.mode,
          paused: state.hostPaused,
        });
      }
      return true;
    }

    function cancelFrame() {
      if (!frameHandle) return;
      window.cancelAnimationFrame(frameHandle);
      frameHandle = 0;
    }

    /** 调度唯一一帧；已排队或宿主不允许时保持静止。 */
    function scheduleFrame() {
      if (frameHandle || state.failed) return;
      if (!framesAllowed()) return;
      frameHandle = window.requestAnimationFrame(frame);
    }

    /** 暂停/恢复/模式变化统一入口：恢复时重置计时并只启动一个 rAF。 */
    function syncFrameLoop() {
      if (state.failed || !framesAllowed()) {
        cancelFrame();
        return;
      }
      if (frameHandle) return;
      lastTime = 0;
      lastRenderedAt = 0;
      frameHandle = window.requestAnimationFrame(frame);
    }

    /**
     * 硬暂停下画质重置/resize 会重建绘制缓冲，需要同步补一次绘制。
     * 不推进世界、不调度 rAF；补帧失败只记录，不升级为新循环或 fallback。
     */
    function renderPausedFrame() {
      var api = window.DuckDesktopHost;
      var shouldRender;
      if (api && typeof api.shouldRenderPausedFrame === "function") {
        shouldRender = api.shouldRenderPausedFrame({
          mode: hostSettings.mode,
          paused: state.hostPaused,
        });
      } else {
        shouldRender = !framesAllowed();
      }
      if (!shouldRender) return;
      try {
        stage.render(0);
      } catch (error) {
        console.error("[小鸭骑行] 暂停补帧失败：", error);
      }
    }

    /**
     * 应用页面宿主设置：HUD 显隐、帧率上限、自动画质与失焦暂停。
     * 无宿主或宿主设置缺失时保持页面默认行为。
     */
    function applyHostSettings(settings) {
      if (!settings || state.failed) return;

      var previousMode = hostSettings.mode;
      var previousHudVisible = hostSettings.hudVisible;
      var previousAutoQuality = hostSettings.autoQuality;

      if (settings.mode === "wallpaper" || settings.mode === "interactive") {
        hostSettings.mode = settings.mode;
      }

      if (typeof settings.hudVisible === "boolean") {
        hostSettings.hudVisible = settings.hudVisible;
      }

      var cap = Number(settings.fpsCap);
      if (isFinite(cap) && cap > 0) {
        hostSettings.fpsCap = cap;
      }

      if (typeof settings.autoQuality === "boolean") {
        hostSettings.autoQuality = settings.autoQuality;
      }
      if (typeof settings.blurPause === "boolean") {
        hostSettings.blurPause = settings.blurPause;
      }
      // apply 是完整状态：先同步暂停值，硬暂停下的补帧判断才准确。
      if (typeof settings.paused === "boolean") {
        hostSettings.paused = settings.paused;
        state.hostPaused = settings.paused;
      }

      var hud = document.getElementById("hud");
      if (hud) {
        if (hostSettings.hudVisible) {
          showHud(hud);
          // 从壁纸进入交互时标题、提示与控制条一起出现，提示重新计时。
          if (!previousHudVisible && ui && ui.showHint) {
            ui.showHint();
          }
        } else {
          hideHud(hud);
        }
      }

      // 回到壁纸固定 L0：交互模式自动降档后，退出交互恢复初始画质。
      // 只在设置/模式变化时执行一次，不在每帧重复。
      var hostApi = window.DuckDesktopHost;
      if (
        hostApi &&
        typeof hostApi.shouldResetQuality === "function" &&
        hostApi.shouldResetQuality(
          { mode: previousMode, autoQuality: previousAutoQuality },
          { mode: hostSettings.mode, autoQuality: hostSettings.autoQuality },
        )
      ) {
        qualityState = { level: 0, secondsBelow: 0 };
        if (stage.resetQuality) {
          stage.resetQuality(0);
        }
        // 重建画质缓冲后若仍处于壁纸硬暂停，立即补一帧保留当前画面。
        renderPausedFrame();
        resetFpsWindow();
      } else if (!hostSettings.autoQuality) {
        qualityState.secondsBelow = 0;
        resetFpsWindow();
      }

      // 进入交互时重置帧计时，避免交互切换后的首帧使用旧时间戳。
      if (hostSettings.mode === "interactive" && previousMode !== "interactive") {
        lastTime = 0;
        lastRenderedAt = 0;
      }

      syncFrameLoop();
    }

    /** 宿主暂停独立于用户暂停，由 phase 统一裁决优先级。 */
    function applyHostPaused(paused) {
      hostSettings.paused = !!paused;
      state.hostPaused = hostSettings.paused;
      // 宿主恢复播放时清除用户暂停意图，退出交互模式后继续骑行。
      if (!state.hostPaused) {
        state.pausedByUser = false;
      }
      syncPausedUI();
      syncFrameLoop();
    }

    function togglePause() {
      state.pausedByUser = !state.pausedByUser;
      syncPausedUI();
    }

    /**
     * 页面隐藏/可见：隐藏时自动暂停并记住用户暂停意图；
     * 回到前台只清除 hidden，仍保持暂停等待用户继续。
     */
    function handleVisibility(hidden) {
      // 壁纸模式关闭失焦暂停时不因页面可见性自动暂停。
      if (!hostSettings.blurPause) return;
      if (hidden) {
        state.hidden = true;
        state.pausedByUser = true;
      } else {
        state.hidden = false;
      }
      syncPausedUI();
    }

    /** 窗口失焦：只记录暂停意图，不修改页面 hidden 状态。 */
    function handleBlur() {
      if (!hostSettings.blurPause) return;
      state.pausedByUser = true;
      syncPausedUI();
    }

    /** 窗口聚焦：从 document 同步 hidden，仍保持暂停。 */
    function handleFocus() {
      state.hidden = !!document.hidden;
      syncPausedUI();
    }

    if (cameraRig && window.DuckUI && window.DuckUI.initUI) {
      ui = window.DuckUI.initUI({
        canvas: canvas,
        root: document,
        actions: {
          onDrag: function (dx, dy) {
            cameraRig.drag(dx, dy);
          },
          onZoom: function (delta) {
            cameraRig.zoom(delta);
          },
          onPreset: function (name) {
            cameraRig.setPreset(name);
          },
          onTogglePause: togglePause,
          onVisibility: handleVisibility,
          onBlur: handleBlur,
          onFocus: handleFocus,
        },
      });
      ui.setPreset(lastPreset);
      syncPausedUI();
    }

    // T-103：UI 就绪后挂载页面宿主桥。普通浏览器没有
    // window.__DUCK_DESKTOP__ 时 installBridge 返回 null，行为不变。
    if (
      window.DuckDesktopHost &&
      typeof window.DuckDesktopHost.installBridge === "function"
    ) {
      window.DuckDesktopHost.installBridge({
        onApply: applyHostSettings,
        onPause: applyHostPaused,
        // 宿主退出命令失败只记录，不触发全局 unhandledrejection fallback。
        onExitError: function (error) {
          console.warn("[小鸭骑行] 退出交互模式失败：", error);
        },
      });
    }

    /** 推进一帧：running 时更新世界、角色与远景，相机与渲染始终执行。 */
    function tick(dt) {
      if (phase() === "running") {
        if (stage.world) {
          stage.world.update(dt, 1.5);
        }

        if (stage.rider && stage.rider.update) {
          stage.rider.update(dt, 1.5);
        }

        // 云与远景只在 running 推进；暂停时完全冻结。
        if (stage.atmosphere && stage.atmosphere.update) {
          stage.atmosphere.update(dt);
        }
      }

      if (cameraRig && cameraRig.update) {
        cameraRig.update(dt);
      }

      // 预设变化时同步按钮高亮；拖拽或空闲回位会清空/恢复高亮。
      if (ui && cameraRig && cameraRig.preset !== lastPreset) {
        lastPreset = cameraRig.preset;
        ui.setPreset(lastPreset);
      }
    }

    function frame(now) {
      // 当前回调已消费句柄；后续统一由 scheduleFrame 重新排队。
      frameHandle = 0;
      // 兜底后不再调度；壁纸硬暂停时也不重新调度，保留最后一帧。
      if (state.failed || !framesAllowed()) return;

      try {
        // 宿主限制帧率：仅低于 60fps 时按 1000/fpsCap 跳帧。
        // 跳过的帧不更新 lastTime、不推进世界/相机、不渲染。
        if (hostSettings.fpsCap < 60 && lastRenderedAt !== 0) {
          var frameInterval = 1000 / hostSettings.fpsCap;
          if (now - lastRenderedAt < frameInterval - 1) {
            scheduleFrame();
            return;
          }
        }

        // 帧率统计使用未钳制的真实帧间隔；模拟步长仍限制在 0.05 秒内。
        var rawDt = lastTime === 0 ? 0 : (now - lastTime) / 1000;
        if (!(rawDt > 0)) rawDt = 0;
        var dt = Math.min(rawDt, 0.05);
        lastTime = now;

        trackFrame(rawDt);

        // 世界先推进（道具沿 +Z 移动、回收），再推进骑行动画与相机，最后渲染。
        tick(dt);
        stage.render(dt);
        lastRenderedAt = now;

        // 首个渲染完成后淡入画布，避免 CSS 背景硬切成 3D 画面。
        if (!isReady) {
          isReady = true;
          document.documentElement.classList.add("is-ready");
        }
      } catch (error) {
        // 出错帧不再继续：停止 requestAnimationFrame 并切换静态兜底。
        showFallback(error);
        return;
      }

      scheduleFrame();
    }

    function handleResize() {
      // 兜底后不再触碰可能已损坏的渲染器。
      if (state.failed) return;
      stage.resize();
      // 硬暂停时 resize 会清空画布，同步补一帧；运行态由 rAF 正常绘制。
      renderPausedFrame();
    }

    window.addEventListener("resize", handleResize, { passive: true });
    window.addEventListener("orientationchange", handleResize, { passive: true });

    syncFrameLoop();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
