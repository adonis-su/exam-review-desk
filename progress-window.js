(() => {
  function node(doc, tag, className, text) {
    const element = doc.createElement(tag);
    element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function part(doc, tag, name, text) {
    return node(doc, tag, "progress-window__" + name, text);
  }

  function updateMeter(meter, done, total) {
    meter.max = total || 1;
    meter.value = done;
  }

  window.createReviewProgressWindow = function ({ readSnapshot, notify }) {
    const browserFloat = window.documentPictureInPicture;
    let active = null;
    let requesting = false;

    function updateTrigger(widget, expanded) {
      if (!widget.trigger) return;
      widget.trigger.setAttribute("aria-expanded", String(expanded));
      if (expanded && !widget.window) widget.trigger.setAttribute("aria-controls", widget.panel.id);
      else widget.trigger.removeAttribute("aria-controls");
    }

    function close(restoreFocus = true) {
      if (!active) return;
      const widget = active;
      active = null;
      updateTrigger(widget, false);
      widget.panel.remove();
      if (widget.window && !widget.window.closed) widget.window.close();
      if (restoreFocus && widget.trigger?.isConnected) widget.trigger.focus({ preventScroll: true });
    }

    function sync() {
      if (!active) return;
      const snapshot = readSnapshot();
      const signature = JSON.stringify(snapshot);
      if (signature === active.signature) return;
      active.signature = signature;
      const { dateLabel, done, total, pending, courses } = snapshot;
      const { date, count, meter, taskList, empty, courseList } = active;
      const doc = active.panel.ownerDocument;
      date.textContent = dateLabel;
      count.textContent = done + " / " + total;
      updateMeter(meter, done, total);
      meter.setAttribute("aria-label", dateLabel + "任务完成进度");

      taskList.replaceChildren(...pending.map(task => {
        const row = part(doc, "li", "task");
        row.append(part(doc, "span", "task-course", task.abbr), part(doc, "span", "task-title", task.title));
        return row;
      }));
      taskList.hidden = pending.length === 0;
      empty.hidden = !taskList.hidden;
      empty.textContent = total ? "全部任务已完成" : "这一天没有待办";

      courseList.replaceChildren(...courses.map(course => {
        const row = part(doc, "li", "course");
        const name = part(doc, "span", "course-name", course.abbr);
        const bar = part(doc, "progress", "course-bar");
        const percent = course.total ? Math.round(100 * course.done / course.total) : 0;
        row.style.setProperty("--progress-window-course", course.color);
        name.title = course.name;
        updateMeter(bar, course.done, course.total);
        bar.setAttribute("aria-label", course.name + "复习进度");
        row.append(name, bar, part(doc, "span", "course-percent", percent + "%"));
        return row;
      }));
    }

    function showInPage(widget) {
      widget.window = null;
      widget.panel.dataset.presentation = "page";
      widget.pin.hidden = !browserFloat;
      document.body.append(widget.panel);
      updateTrigger(widget, true);
      widget.panel.focus({ preventScroll: true });
    }

    async function openDesktop() {
      if (!browserFloat || !active || active.window || requesting) return;
      if (browserFloat.window && !browserFloat.window.closed) {
        notify("已有桌面悬浮窗，进度窗已在工作台打开。");
        return;
      }
      const widget = active;
      let opened;
      requesting = true;
      widget.pin.disabled = true;
      try {
        opened = await browserFloat.requestWindow({ width: 384, height: 510 });
        if (active !== widget || opened.closed) {
          if (!opened.closed) opened.close();
          return;
        }
        const doc = opened.document;
        doc.title = "复习进度";
        doc.documentElement.lang = document.documentElement.lang;
        doc.body.classList.add("progress-window-page");
        const stylesheet = doc.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = document.querySelector("#progress-window-styles").href;
        doc.head.append(stylesheet);
        widget.window = opened;
        widget.pin.hidden = true;
        widget.panel.dataset.presentation = "window";
        doc.body.append(widget.panel);
        updateTrigger(widget, true);
        opened.addEventListener("pagehide", () => {
          if (active !== widget || widget.window !== opened) return;
          widget.window = null;
          close();
        }, { once: true });
        widget.panel.focus({ preventScroll: true });
      } catch {
        if (active === widget) {
          showInPage(widget);
          notify("桌面置顶暂不可用，进度窗已在工作台打开。");
        }
        if (opened && !opened.closed) opened.close();
      } finally {
        requesting = false;
        widget.pin.disabled = false;
      }
    }

    function toggle(trigger) {
      if (active) return close();
      const doc = document;
      const panel = node(doc, "section", "progress-window");
      panel.id = "review-progress-window";
      panel.tabIndex = -1;
      panel.addEventListener("keydown", event => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      });

      const title = part(doc, "h2", "title", "进度悬浮窗");
      title.id = "review-progress-window-title";
      panel.setAttribute("aria-labelledby", title.id);
      const header = part(doc, "header", "header");
      const controls = part(doc, "div", "controls");
      const pin = part(doc, "button", "pin", "桌面置顶");
      pin.type = "button";
      pin.addEventListener("click", openDesktop);
      const dismiss = part(doc, "button", "close", "×");
      dismiss.type = "button";
      dismiss.setAttribute("aria-label", "关闭进度悬浮窗");
      dismiss.title = "关闭进度悬浮窗";
      dismiss.addEventListener("click", () => close());
      controls.append(pin, dismiss);
      header.append(title, controls);

      const content = part(doc, "div", "content");
      const summary = part(doc, "section", "summary");
      summary.setAttribute("aria-label", "当天任务进度");
      const summaryTop = part(doc, "div", "summary-top");
      const date = part(doc, "h3", "date");
      const totalLabel = part(doc, "p", "total", "已完成 ");
      totalLabel.setAttribute("role", "status");
      const count = doc.createElement("strong");
      totalLabel.append(count);
      summaryTop.append(date, totalLabel);
      const meter = part(doc, "progress", "bar");
      summary.append(summaryTop, meter);

      const upcoming = part(doc, "section", "section");
      const empty = part(doc, "p", "empty");
      const taskList = part(doc, "ul", "tasks");
      upcoming.append(part(doc, "h3", "heading", "待完成"), empty, taskList);
      const courses = part(doc, "section", "section");
      const courseList = part(doc, "ul", "courses");
      courses.append(part(doc, "h3", "heading", "课程进度"), courseList);
      content.append(summary, upcoming, courses);
      panel.append(header, content);

      active = { trigger, panel, date, count, meter, taskList, empty, courseList, pin };
      sync();
      showInPage(active);
      if (browserFloat) return openDesktop();
      notify("此浏览器暂不支持桌面置顶，进度窗已在工作台打开。");
    }

    return { toggle, sync };
  };
})();
