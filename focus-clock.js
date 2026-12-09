(() => {
  const timers = window.REVIEW_TIMER;
  const browserFloat = window.documentPictureInPicture;

  window.createReviewFocusClock = function ({
    element, button, icon, findTask, toggleTask, completeTask, restoreFocus, formatCompletion, notify,
  }) {
    let clock = null;
    let floating = null;
    let requesting = false;

    function close() {
      if (!clock) return;
      const former = clock;
      const formerWindow = floating;
      clock = null;
      floating = null;
      former.panel.remove();
      if (formerWindow && !formerWindow.closed) formerWindow.close();
      restoreFocus(former.taskId);
    }

    function returnToPage() {
      const formerWindow = floating;
      floating = null;
      clock.panel.dataset.presentation = "page";
      document.body.append(clock.panel);
      updateWindowAction();
      formerWindow.close();
      clock.panel.focus({ preventScroll: true });
    }

    function updateWindowAction() {
      const label = floating ? "收回网页" : "独立悬浮窗";
      clock.windowAction.setAttribute("aria-label", label);
      clock.windowAction.title = label;
      clock.windowAction.replaceChildren(icon(floating ? "collapse" : "window"));
    }

    async function toggleWindow() {
      if (!clock || !browserFloat || requesting) return;
      if (floating) {
        returnToPage();
        return;
      }
      if (browserFloat.window && !browserFloat.window.closed) {
        notify("桌面已有置顶悬浮窗，当前计时继续显示在网页内。");
        return;
      }

      const current = clock;
      requesting = true;
      current.windowAction.disabled = true;
      let opened = null;
      try {
        opened = await browserFloat.requestWindow({ width: 358, height: 384 });
        if (clock !== current || opened.closed) {
          if (!opened.closed) opened.close();
          return;
        }
        const doc = opened.document;
        doc.title = "专注计时";
        doc.documentElement.lang = document.documentElement.lang;
        doc.documentElement.style.background = "#14171d";
        doc.body.classList.add("focus-clock-window");
        const link = doc.createElement("link");
        link.rel = "stylesheet";
        link.href = document.querySelector("#focus-clock-styles").href;
        doc.head.append(link);
        floating = opened;
        current.panel.dataset.presentation = "window";
        doc.body.append(current.panel);
        updateWindowAction();
        const updateInterval = opened.setInterval(update, 250);
        opened.addEventListener("pagehide", () => {
          opened.clearInterval(updateInterval);
          if (floating === opened) close();
        }, { once: true });
        current.panel.focus({ preventScroll: true });
      } catch {
        if (opened && floating === opened && clock === current) returnToPage();
        else if (opened && !opened.closed) opened.close();
        if (clock === current) notify("浏览器暂时无法打开独立窗，计时可在网页悬浮窗继续。");
      } finally {
        requesting = false;
        current.windowAction.disabled = false;
      }
    }

    function update(now = Date.now()) {
      if (!clock) return;
      const task = findTask(clock.taskId);
      if (!task) {
        close();
        return;
      }
      const display = timers.display(task.timer, now);
      const targetMs = (task.timer?.targetMinutes ?? 0) * 60000;
      const countdown = task.timer?.mode === "down" && !task.done;
      const running = task.timer?.startedAt != null && !task.done;
      const complete = Boolean(task.done);
      const time = complete ? task.timer ? timers.formatClock(display.elapsed) : "—" : display.clock;
      const status = complete ? "实际用时" : display.expired ? "倒计时已到" : display.modeLabel;
      const extra = complete && task.timer?.completedAt != null ? "完成于 " + formatCompletion(task.timer.completedAt)
        : countdown ? "已用 " + timers.formatClock(display.elapsed) : "";
      const action = running ? "暂停" : display.elapsed > 0 ? "继续" : "开始";
      if (clock.value.textContent !== time) clock.value.textContent = time;
      if (clock.status.textContent !== status) clock.status.textContent = status;
      if (clock.extra.textContent !== extra) clock.extra.textContent = extra;
      if (clock.title.textContent !== task.title) {
        clock.title.textContent = task.title;
        clock.title.title = task.title;
      }
      clock.extra.hidden = !extra;
      clock.toggle.hidden = complete;
      clock.finish.hidden = complete;
      clock.panel.classList.toggle("focus-complete", complete);
      clock.panel.classList.toggle("focus-running", running);
      clock.panel.classList.toggle("focus-expired", !complete && display.expired);
      clock.dial.dataset.mode = countdown ? "down" : "up";
      if (countdown) {
        const ratio = targetMs > 0 ? Math.max(0, Math.min(1, (targetMs - display.elapsed) / targetMs)) : 0;
        clock.dial.style.setProperty("--focus-progress", (ratio * 100).toFixed(2) + "%");
      }
      if (clock.toggle.textContent !== action) clock.toggle.textContent = action;
    }

    function show(id) {
      if (!findTask(id)) return;
      if (clock) {
        clock.taskId = id;
        update();
        clock.panel.focus({ preventScroll: true });
        return;
      }

      const windowAction = button("独立悬浮窗", "focus-icon-button", toggleWindow, "window", true);
      windowAction.hidden = !browserFloat;
      const dismiss = button("关闭悬浮窗", "focus-icon-button", close, "x", true);
      const title = element("h2", "focus-task-name");
      const value = element("strong", "focus-time");
      value.setAttribute("role", "timer");
      const status = element("span", "focus-status");
      const dial = element("div", "focus-dial", value, status);
      const extra = element("p", "focus-extra");
      const toggle = button("开始", "focus-primary", () => toggleTask(clock.taskId));
      const finish = button("完成任务", "focus-secondary", () => {
        const panel = clock.panel;
        completeTask(clock.taskId);
        panel.focus({ preventScroll: true });
      });
      const panel = element("section", "focus-clock",
        element("div", "focus-top", element("span", "focus-kicker", "专注计时"),
          element("div", "focus-window-actions", windowAction, dismiss)),
        title, dial, extra, element("div", "focus-actions", toggle, finish));
      panel.dataset.presentation = "page";
      panel.setAttribute("aria-label", "专注计时");
      panel.tabIndex = -1;
      panel.addEventListener("keydown", event => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      });
      clock = { taskId: id, panel, title, value, status, dial, extra, toggle, finish, windowAction };
      document.body.append(panel);
      update();
      panel.focus({ preventScroll: true });
    }

    return { show, update, get visibleInPage() { return Boolean(clock && !floating); } };
  };
})();
