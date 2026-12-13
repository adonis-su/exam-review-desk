(() => {
  const timers = window.REVIEW_TIMER;
  const browserFloat = window.documentPictureInPicture;

  function installWindowStyles(opened) {
    const source = document.querySelector("#focus-clock-styles");
    const doc = opened.document;
    let rules;
    try {
      rules = source.sheet?.cssRules;
    } catch {
      // A stylesheet loaded from a local file may not expose its rules.
    }
    if (rules?.length) {
      const style = doc.createElement("style");
      style.textContent = Array.from(rules, rule => rule.cssText).join("\n");
      doc.head.append(style);
      if (style.sheet) return;
      style.remove();
    }

    // Keep the panel in the page until the fallback stylesheet is ready.
    return new Promise((resolve, reject) => {
      const link = doc.createElement("link");
      function finish(error) {
        opened.clearTimeout(timeout);
        opened.removeEventListener("pagehide", cancel);
        if (error) reject(error);
        else resolve();
      }
      const cancel = () => finish(new Error("计时器窗口已关闭"));
      const fail = () => finish(new Error("计时器样式加载失败"));
      const timeout = opened.setTimeout(fail, 2500);
      opened.addEventListener("pagehide", cancel, { once: true });
      link.addEventListener("load", () => finish(), { once: true });
      link.addEventListener("error", fail, { once: true });
      link.rel = "stylesheet";
      link.href = source.href;
      doc.head.append(link);
    });
  }

  window.createReviewFocusClock = function ({
    element, button, icon, findTask, toggleTask, completeTask, restoreFocus, formatCompletion, notify, maxTimers = 3,
  }) {
    let session = null;
    let floating = null;
    let requesting = false;
    let nextHeadingId = 0;

    function close(restore = true) {
      if (!session) return;
      const former = session;
      const formerWindow = floating;
      session = null;
      floating = null;
      former.panel.remove();
      if (formerWindow && !formerWindow.closed) formerWindow.close();
      if (restore) restoreFocus(former.lastTaskId);
    }

    function returnToPage() {
      const formerWindow = floating;
      floating = null;
      session.panel.dataset.presentation = "page";
      document.body.append(session.panel);
      updateWindowAction();
      formerWindow.close();
      session.panel.focus({ preventScroll: true });
    }

    function updateWindowAction() {
      const label = floating ? "收回网页" : "独立悬浮窗";
      session.windowAction.setAttribute("aria-label", label);
      session.windowAction.title = label;
      session.windowAction.replaceChildren(icon(floating ? "collapse" : "window"));
    }

    function setNotice(message) {
      if (!session) return;
      session.notice.textContent = message;
      session.notice.hidden = !message;
    }

    async function toggleWindow() {
      if (!session || !browserFloat || requesting) return;
      if (floating) {
        returnToPage();
        return;
      }
      if (browserFloat.window && !browserFloat.window.closed) {
        notify("桌面已有置顶悬浮窗，当前计时继续显示在网页内。");
        setNotice("关闭已置顶的窗口后，可以置顶计时器。");
        return;
      }

      const current = session;
      requesting = true;
      current.windowAction.disabled = true;
      let opened = null;
      try {
        opened = await browserFloat.requestWindow(current.cards.size > 1
          ? { width: 410, height: current.cards.size === 3 ? 510 : 415 }
          : { width: 358, height: 384 });
        if (session !== current || opened.closed) {
          if (!opened.closed) opened.close();
          return;
        }
        const doc = opened.document;
        doc.title = "专注计时";
        doc.documentElement.lang = document.documentElement.lang;
        await installWindowStyles(opened);
        if (session !== current || opened.closed) {
          if (!opened.closed) opened.close();
          return;
        }
        floating = opened;
        current.panel.dataset.presentation = "window";
        doc.body.append(current.panel);
        setNotice("");
        updateWindowAction();
        const updateInterval = opened.setInterval(update, 250);
        opened.addEventListener("pagehide", () => {
          opened.clearInterval(updateInterval);
          if (floating === opened) close();
        }, { once: true });
        current.panel.focus({ preventScroll: true });
      } catch {
        if (opened && floating === opened && session === current) returnToPage();
        else if (opened && !opened.closed) opened.close();
        if (session === current) notify("浏览器暂时无法打开独立窗，计时可在网页悬浮窗继续。");
      } finally {
        requesting = false;
        current.windowAction.disabled = false;
      }
    }

    function updateCard(card, task, now) {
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
      if (card.value.textContent !== time) card.value.textContent = time;
      if (card.status.textContent !== status) card.status.textContent = status;
      if (card.extra.textContent !== extra) card.extra.textContent = extra;
      if (card.title.textContent !== task.title) {
        card.title.textContent = task.title;
        card.title.title = task.title;
        card.remove.setAttribute("aria-label", "移除计时器：" + task.title);
      }
      card.extra.hidden = !extra;
      card.toggle.hidden = complete;
      card.finish.hidden = complete;
      card.element.classList.toggle("focus-complete", complete);
      card.element.classList.toggle("focus-running", running);
      card.element.classList.toggle("focus-expired", !complete && display.expired);
      card.dial.dataset.mode = countdown ? "down" : "up";
      if (countdown) {
        const ratio = targetMs > 0 ? Math.max(0, Math.min(1, (targetMs - display.elapsed) / targetMs)) : 0;
        card.dial.style.setProperty("--focus-progress", (ratio * 100).toFixed(2) + "%");
      }
      if (card.toggle.textContent !== action) card.toggle.textContent = action;
    }

    function updateCount() {
      const total = session.cards.size;
      session.panel.dataset.count = String(total);
      for (const card of session.cards.values()) card.remove.hidden = total === 1;
    }

    function removeCard(id, restore = true) {
      const card = session?.cards.get(id);
      if (!card) return;
      const needsFocus = restore || card.element.contains(card.element.ownerDocument.activeElement);
      if (session.cards.size === 1) {
        close(needsFocus);
      } else {
        card.element.remove();
        session.cards.delete(id);
        if (session.lastTaskId === id) session.lastTaskId = session.cards.keys().next().value;
        setNotice("");
        updateCount();
        if (needsFocus) session.cards.get(session.lastTaskId).element.focus();
      }
    }

    function update(now = Date.now()) {
      if (!session) return;
      for (const [id, card] of session.cards) {
        const task = findTask(id);
        if (task) updateCard(card, task, now);
        else removeCard(id, false);
      }
    }

    function buildSession() {
      const windowAction = button("独立悬浮窗", "focus-icon-button", toggleWindow, "window", true);
      windowAction.hidden = !browserFloat;
      const dismiss = button("关闭悬浮窗", "focus-icon-button", () => close(), "x", true);
      const hint = element("p", "focus-hint", "点击其他任务的时钟，最多显示 " + maxTimers + " 个。");
      const notice = element("p", "focus-notice");
      notice.hidden = true;
      notice.setAttribute("role", "status");
      const list = element("div", "focus-cards");
      const panel = element("section", "focus-clock",
        element("div", "focus-top", element("span", "focus-kicker", "专注计时"),
          element("div", "focus-window-actions", windowAction, dismiss)), hint, notice, list);
      panel.dataset.presentation = "page";
      panel.setAttribute("aria-label", "专注计时");
      panel.tabIndex = -1;
      panel.addEventListener("keydown", event => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      });
      document.body.append(panel);
      return { panel, list, notice, windowAction, cards: new Map(), lastTaskId: null };
    }

    function buildCard(id) {
      const title = element("h2", "focus-task-name");
      title.id = "focus-clock-task-" + ++nextHeadingId;
      const value = element("strong", "focus-time");
      value.setAttribute("role", "timer");
      const status = element("span", "focus-status");
      const dial = element("div", "focus-dial", value, status);
      const extra = element("p", "focus-extra");
      const remove = button("移除计时器", "focus-icon-button focus-card-remove", () => removeCard(id), "x", true);
      const toggle = button("开始", "focus-primary", () => {
        const result = toggleTask(id);
        setNotice(result === false
          ? "已有 " + maxTimers + " 个计时器在运行。暂停其中一个后可以开始。"
          : "");
      });
      const finish = button("完成任务", "focus-secondary", () => {
        completeTask(id);
        setNotice("");
        card.focus({ preventScroll: true });
      });
      const card = element("article", "focus-card", element("div", "focus-card-head", title, remove),
        dial, extra, element("div", "focus-actions", toggle, finish));
      card.setAttribute("role", "group");
      card.setAttribute("aria-labelledby", title.id);
      card.tabIndex = -1;
      return { element: card, title, value, status, dial, extra, toggle, finish, remove };
    }

    function show(id) {
      const task = findTask(id);
      if (!task) return;
      if (!session) session = buildSession();
      let card = session.cards.get(id);
      if (!card && session.cards.size >= maxTimers) {
        const message = "最多显示 " + maxTimers + " 个计时器。移除一个后可以继续添加。";
        setNotice(message);
        if (floating) notify(message);
        return;
      }
      setNotice("");
      if (!card) {
        card = buildCard(id);
        session.cards.set(id, card);
        session.list.append(card.element);
        updateCount();
      }
      session.lastTaskId = id;
      updateCard(card, task, Date.now());
      card.element.focus();
    }

    return { show, update, get visibleInPage() { return Boolean(session && !floating); } };
  };
})();
