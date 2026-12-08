/* ------------------------------------------------------------------
   小鸭子的黄昏骑行 — 指针、视角与播放控制交互
   只处理 DOM 事件，把拖拽、缩放、预设与暂停意图通过 actions 交给 main。
   不引用 THREE，也不直接修改相机或播放状态。
------------------------------------------------------------------- */
(function () {
  "use strict";

  /**
   * 绑定画布指针交互、三个视角按钮与播放控制。
   * @param {{canvas: HTMLCanvasElement, root?: Document|Element,
   *   actions?: {onDrag?: Function, onZoom?: Function,
   *   onPreset?: Function, onTogglePause?: Function,
   *   onVisibility?: Function, onBlur?: Function,
   *   onFocus?: Function}}} options
   * @returns {{setPreset: Function, setPaused: Function,
   *   showHint: Function, dispose: Function}}
   */
  function initUI(options) {
    var config = options || {};
    var canvas = config.canvas;
    var root = config.root || document;
    var actions = config.actions || {};

    if (!canvas) {
      throw new Error("initUI 需要一个 canvas");
    }

    // 指针状态：id -> { x, y }；单指拖拽与双指捏合互斥。
    var pointers = {};
    var pointerCount = 0;
    var dragPointerId = null;
    var lastX = 0;
    var lastY = 0;
    var pinchDistance = 0;

    function callAction(name, first, second) {
      var action = actions[name];
      if (typeof action === "function") {
        action(first, second);
      }
    }

    function resetPointers() {
      pointers = {};
      pointerCount = 0;
      dragPointerId = null;
      pinchDistance = 0;
    }

    function firstPointer() {
      for (var id in pointers) {
        if (Object.prototype.hasOwnProperty.call(pointers, id)) {
          return { id: id, point: pointers[id] };
        }
      }
      return null;
    }

    /** 取出当前前两个指针，计算它们之间的距离。 */
    function twoPointerDistance() {
      var first = null;
      var second = null;

      for (var id in pointers) {
        if (!Object.prototype.hasOwnProperty.call(pointers, id)) continue;
        if (!first) {
          first = pointers[id];
        } else {
          second = pointers[id];
          break;
        }
      }

      if (!first || !second) return 0;

      var dx = first.x - second.x;
      var dy = first.y - second.y;
      return Math.sqrt(dx * dx + dy * dy);
    }

    function capturePointer(pointerId) {
      if (typeof canvas.setPointerCapture !== "function") return;
      try {
        canvas.setPointerCapture(pointerId);
      } catch (error) {
        // 某些浏览器在指针已释放时会抛错，忽略即可。
      }
    }

    function releasePointer(pointerId) {
      if (typeof canvas.releasePointerCapture !== "function") return;
      try {
        canvas.releasePointerCapture(pointerId);
      } catch (error) {
        // 同上：指针可能已不存在。
      }
    }

    function handlePointerDown(event) {
      // 鼠标只响应左键；触摸与触控笔没有这个限制。
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!pointers[event.pointerId]) {
        pointers[event.pointerId] = { x: 0, y: 0 };
        pointerCount += 1;
      }

      pointers[event.pointerId].x = event.clientX;
      pointers[event.pointerId].y = event.clientY;

      capturePointer(event.pointerId);

      if (pointerCount === 1) {
        dragPointerId = event.pointerId;
        lastX = event.clientX;
        lastY = event.clientY;
        pinchDistance = 0;
      } else {
        // 第二根手指落下：停止拖拽，转入捏合缩放。
        dragPointerId = null;
        pinchDistance = twoPointerDistance();
      }
    }

    function handlePointerMove(event) {
      var pointer = pointers[event.pointerId];
      if (!pointer) return;

      pointer.x = event.clientX;
      pointer.y = event.clientY;

      if (pointerCount >= 2) {
        var nextDistance = twoPointerDistance();
        if (pinchDistance > 0 && nextDistance > 0) {
          // 两指张开（距离变大）应拉近相机，因此传入负增量。
          callAction("onZoom", pinchDistance - nextDistance);
        }
        pinchDistance = nextDistance;
        return;
      }

      if (dragPointerId !== event.pointerId) return;

      var dx = event.clientX - lastX;
      var dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;

      if (dx !== 0 || dy !== 0) {
        callAction("onDrag", dx, dy);
      }
    }

    function handlePointerUp(event) {
      if (pointers[event.pointerId]) {
        delete pointers[event.pointerId];
        pointerCount -= 1;
      }

      releasePointer(event.pointerId);

      if (pointerCount === 0) {
        resetPointers();
        return;
      }

      if (pointerCount === 1) {
        // 捏合结束后剩下的一根手指继续拖拽，重置基准避免跳变。
        var remaining = firstPointer();
        if (remaining) {
          dragPointerId = Number(remaining.id);
          lastX = remaining.point.x;
          lastY = remaining.point.y;
        }
        pinchDistance = 0;
      } else {
        dragPointerId = null;
        pinchDistance = twoPointerDistance();
      }
    }

    function handleWheel(event) {
      event.preventDefault();
      callAction("onZoom", event.deltaY);
    }

    var viewButtons = [];
    if (root && typeof root.querySelectorAll === "function") {
      viewButtons = Array.prototype.slice.call(
        root.querySelectorAll("[data-view]"),
      );
    }

    function setPreset(name) {
      for (var i = 0; i < viewButtons.length; i += 1) {
        var button = viewButtons[i];
        var value = button.getAttribute("data-view");
        button.setAttribute(
          "aria-pressed",
          value === name ? "true" : "false",
        );
      }
    }

    function handleViewClick(event) {
      var name = event.currentTarget.getAttribute("data-view");
      setPreset(name);
      callAction("onPreset", name);
    }

    for (var i = 0; i < viewButtons.length; i += 1) {
      viewButtons[i].addEventListener("click", handleViewClick);
    }

    var pauseButton =
      root && typeof root.querySelector === "function"
        ? root.querySelector("#pause")
        : null;
    var helpButton =
      root && typeof root.querySelector === "function"
        ? root.querySelector("#help")
        : null;
    var hint =
      root && typeof root.querySelector === "function"
        ? root.querySelector("#hint")
        : null;
    var hintText =
      hint && typeof hint.querySelector === "function"
        ? hint.querySelector("[data-hint-text]")
        : null;

    // 首次提示自动淡出的计时器；帮助按钮重新显示时重新计时。
    var HINT_DURATION = 6000;
    var hintTimer = 0;
    var hintVisible = true;

    function handlePauseClick() {
      callAction("onTogglePause");
    }

    /** 按钮、输入框、下拉框与可编辑区域内的空格交给原生行为。 */
    function isEditableTarget(target) {
      if (!target || target.nodeType !== 1) return false;
      var tag = target.tagName;
      if (
        tag === "BUTTON" ||
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT"
      ) {
        return true;
      }
      return target.isContentEditable === true;
    }

    function handleKeyDown(event) {
      if (event.code !== "Space" || event.repeat) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      callAction("onTogglePause");
    }

    function handleVisibilityChange() {
      callAction("onVisibility", !!document.hidden);
    }

    function handleWindowBlur() {
      // 失焦只作为暂停意图，不改变页面可见性。
      callAction("onBlur");
    }

    function handleWindowFocus() {
      // 聚焦由 main 从 document.hidden 同步可见性，不直接继续播放。
      callAction("onFocus");
    }

    function setPaused(paused) {
      if (!pauseButton) return;
      var isPaused = !!paused;
      var label = pauseButton.querySelector("[data-label]");
      var pauseIcon = pauseButton.querySelector(".icon-pause");
      var playIcon = pauseButton.querySelector(".icon-play");

      // 只替换文本节点与图标可见性，保留内联 SVG 结构。
      if (label) {
        label.textContent = isPaused ? "继续" : "暂停";
      }
      if (pauseIcon) {
        if (isPaused) {
          pauseIcon.setAttribute("hidden", "");
        } else {
          pauseIcon.removeAttribute("hidden");
        }
      }
      if (playIcon) {
        if (isPaused) {
          playIcon.removeAttribute("hidden");
        } else {
          playIcon.setAttribute("hidden", "");
        }
      }

      pauseButton.setAttribute("aria-pressed", isPaused ? "true" : "false");
      pauseButton.setAttribute(
        "aria-label",
        isPaused ? "继续骑行" : "暂停骑行",
      );
    }

    /** 触摸设备使用单指/双指文案，指针设备使用拖拽/滚轮文案。 */
    function syncHintText() {
      if (!hintText) return;
      var coarse = false;
      if (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function"
      ) {
        try {
          var query = window.matchMedia("(pointer: coarse)");
          coarse = !!(query && query.matches);
        } catch (error) {
          coarse = false;
        }
      }
      hintText.textContent = coarse
        ? "单指环视 · 双指缩放 · 点击暂停"
        : "拖拽环视 · 滚轮缩放 · 空格暂停";
    }

    function clearHintTimer() {
      if (!hintTimer) return;
      window.clearTimeout(hintTimer);
      hintTimer = 0;
    }

    function setHintVisible(visible) {
      if (!hint) return;
      hintVisible = !!visible;
      if (hintVisible) {
        hint.classList.remove("is-hidden");
        hint.removeAttribute("aria-hidden");
      } else {
        hint.classList.add("is-hidden");
        hint.setAttribute("aria-hidden", "true");
      }
      if (helpButton) {
        helpButton.setAttribute(
          "aria-expanded",
          hintVisible ? "true" : "false",
        );
      }
    }

    /** 显示提示并重新开始 6 秒自动淡出计时。 */
    function showHint() {
      setHintVisible(true);
      clearHintTimer();
      hintTimer = window.setTimeout(function () {
        hintTimer = 0;
        setHintVisible(false);
      }, HINT_DURATION);
    }

    function hideHint() {
      clearHintTimer();
      setHintVisible(false);
    }

    function handleHelpClick() {
      if (hintVisible) {
        hideHint();
      } else {
        showHint();
      }
    }

    if (pauseButton) {
      pauseButton.addEventListener("click", handlePauseClick);
    }
    if (helpButton) {
      helpButton.addEventListener("click", handleHelpClick);
    }
    syncHintText();
    showHint();
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointercancel", handlePointerUp);
    canvas.addEventListener("wheel", handleWheel, { passive: false });

    function dispose() {
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("pointercancel", handlePointerUp);
      canvas.removeEventListener("wheel", handleWheel);

      if (pauseButton) {
        pauseButton.removeEventListener("click", handlePauseClick);
      }
      if (helpButton) {
        helpButton.removeEventListener("click", handleHelpClick);
      }
      clearHintTimer();
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);

      for (var index = 0; index < viewButtons.length; index += 1) {
        viewButtons[index].removeEventListener("click", handleViewClick);
      }

      resetPointers();
      viewButtons = [];
      pauseButton = null;
      helpButton = null;
      hint = null;
      hintText = null;
    }

    return {
      setPreset: setPreset,
      setPaused: setPaused,
      showHint: showHint,
      dispose: dispose,
    };
  }

  window.DuckUI = {
    initUI: initUI,
  };
})();
