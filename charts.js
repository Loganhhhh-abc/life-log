/* A field-based view shared by the dashboard and its offline image exports. */
(() => {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const DAY = 86400000;
  const ink = "#1c322d", muted = "#566b63", green = "#245d49", line = "#d9e2db";
  const views = {daily: "每日趋势", weekly: "按周汇总", distribution: "选项分布", calendar: "记录日历"};
  const previous = new WeakMap();
  const num = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 3});
  const iso = stamp => new Date(stamp).toISOString().slice(0, 10);
  const stamp = date => Date.parse(date + "T00:00:00Z");
  const monday = day => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
  const isNumeric = field => ["number", "integer"].includes(field.type);

  function svgNode(tag, attributes, content) {
    const node = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function html(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function label(parent, x, y, content, extra = {}) {
    parent.append(svgNode("text", {x, y, fill: muted, "font-size": 13, ...extra}, content));
  }

  function selectControl(caption, entries) {
    const wrapper = html("label", "lc-control");
    const select = html("select");
    select.setAttribute("aria-label", caption);
    for (const [id, title] of entries) select.add(new Option(title, id));
    wrapper.append(html("span", "", caption), select);
    return {wrapper, select};
  }

  function readValue(raw, field) {
    if (raw == null || String(raw).trim() === "") return null;
    if (field.type === "time") return window.LifeModel.clockMinutes(raw);
    if (isNumeric(field)) {
      const value = Number(raw);
      if (!Number.isFinite(value) || (field.type === "integer" && !Number.isInteger(value))) return null;
      return value;
    }
    return field.type === "text" ? true : String(raw).trim();
  }

  function recordsFor(daily, field) {
    const map = new Map();
    for (const row of daily) {
      const day = stamp(row.date);
      if (!Number.isFinite(day) || iso(day) !== row.date) continue;
      const raw = Object.hasOwn(row, field.id) ? row[field.id] : null;
      const value = readValue(raw, field);
      if (value !== null) map.set(day, value);
    }
    return [...map].sort(([a], [b]) => a - b);
  }

  function weekly(records, field) {
    const buckets = new Map();
    for (const [day, value] of records) {
      const week = monday(day);
      if (!buckets.has(week)) buckets.set(week, {sum: 0, count: 0});
      const bucket = buckets.get(week);
      bucket.count++;
      if (isNumeric(field)) bucket.sum += value;
    }
    return [...buckets].map(([day, {sum, count}]) => {
      const value = isNumeric(field) ? (field.aggregate === "sum" ? sum : sum / count) : count;
      return [day, value, count];
    });
  }

  function formatValue(value, field, mode) {
    return field.type === "time" && mode === "daily" ? window.LifeModel.formatClock(value) : num.format(value);
  }

  function unitFor(field, mode) {
    if (mode === "weekly" && !isNumeric(field)) return "天";
    return field.type === "time" ? "时刻" : field.unit || "数值";
  }

  // The x-axis always represents elapsed calendar time. A missing day/week breaks the line.
  function trend(svg, width, records, field, mode, start, end) {
    const byWeek = mode === "weekly";
    const points = byWeek ? weekly(records, field) : records;
    const minDay = byWeek ? monday(start) : start, maxDay = byWeek ? monday(end) : end;
    const step = (byWeek ? 7 : 1) * DAY;
    const left = 64, right = width - 24, top = 101, bottom = 240;
    let low = Infinity, high = -Infinity;
    for (const [, value] of points) { low = Math.min(low, value); high = Math.max(high, value); }
    if (byWeek && !isNumeric(field)) { low = 0; high = 7; }
    const useDailyBounds = !(byWeek && field.aggregate === "sum");
    if (isNumeric(field) && useDailyBounds && Number.isFinite(field.min) && Number.isFinite(field.max)) {
      low = Math.min(low, field.min); high = Math.max(high, field.max);
    }
    if (high === low) {
      const pad = field.type === "time" ? 30 : Math.max(Math.abs(low) * 0.12, 1);
      low -= pad; high += pad;
      if (useDailyBounds && Number.isFinite(field.min)) low = Math.max(field.min, low);
      if (useDailyBounds && Number.isFinite(field.max)) high = Math.min(field.max, high);
      if (field.type === "time") { low = Math.max(0, low); high = Math.min(1439, high); }
      if (high <= low) high = low + 1;
    }
    const x = day => maxDay === minDay ? (left + right) / 2 : left + (day - minDay) / (maxDay - minDay) * (right - left);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    label(svg, left, top - 12, unitFor(field, mode), {"font-size": 12});
    const ticks = byWeek && !isNumeric(field) ? [0, 3, 7] : [low, (low + high) / 2, high];
    for (const value of ticks) {
      svg.append(svgNode("line", {x1: left, x2: right, y1: y(value), y2: y(value), stroke: line, "stroke-dasharray": "3 4"}));
      label(svg, left - 8, y(value) + 4, formatValue(value, field, mode), {"text-anchor": "end"});
    }
    if (!byWeek) {
      const segments = points.map(([day, value], i) =>
        (i && day - points[i - 1][0] === step ? "L" : "M") + x(day).toFixed(2) + " " + y(value).toFixed(2));
      svg.append(svgNode("path", {d: segments.join(" "), fill: "none", stroke: green, "stroke-width": 2}));
    }
    const rad = points.length > 60 ? 2 : 3.5;
    for (const [day, value, count] of points) {
      const marker = svgNode("circle", {cx: x(day), cy: y(value), r: byWeek ? 4 : rad, fill: green});
      let tooltip = iso(day) + (byWeek ? " 当周" : "") + " · " + formatValue(value, field, mode);
      if (byWeek) tooltip += "（填写 " + count + " 天）";
      marker.append(svgNode("title", {}, tooltip));
      svg.append(marker);
    }
    if (minDay === maxDay) label(svg, x(minDay), 263, iso(minDay), {"text-anchor": "middle"});
    else {
      label(svg, left, 263, iso(minDay));
      label(svg, right, 263, iso(maxDay), {"text-anchor": "end"});
    }
  }

  function choiceCounts(records, field) {
    const counts = new Map((field.options || []).map(option => [option, 0]));
    for (const [, value] of records) counts.set(value, (counts.get(value) || 0) + 1);
    return [...counts];
  }

  function fitLabel(text, maxChars) {
    const chars = Array.from(text);
    return chars.length <= maxChars ? text : chars.slice(0, maxChars - 1).join("") + "…";
  }

  function titleLines(text, width) {
    const context = document.createElement("canvas").getContext("2d");
    context.font = "bold 18px Arial, Microsoft YaHei, PingFang SC, sans-serif";
    const lines = [""];
    for (const character of text) {
      const index = lines.length - 1;
      if (lines[index] && context.measureText(lines[index] + character).width > width) lines.push(character);
      else lines[index] += character;
    }
    return lines;
  }

  function distribution(svg, width, counts) {
    const labelWidth = Math.min(145, Math.round(width * .34));
    const left = 16 + labelWidth, right = width - 68;
    const largest = Math.max(...counts.map(([, count]) => count), 1);
    counts.forEach(([name, count], index) => {
      const y = 87 + index * 31;
      label(svg, 16, y + 12, fitLabel(name, Math.floor(labelWidth / 14)), {fill: ink});
      svg.lastChild.append(svgNode("title", {}, name));
      const bar = svgNode("rect", {x: left, y, width: (right - left) * count / largest, height: 15, fill: green, rx: 3});
      bar.append(svgNode("title", {}, name + " · " + count + " 天"));
      svg.append(bar);
      label(svg, right + 9, y + 12, count + " 天", {fill: ink});
    });
  }

  function calendar(svg, width, records, month, start, end) {
    const first = stamp(month + "-01");
    const cursor = new Date(first);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const next = cursor.getTime();
    const values = new Map(records);
    const pitch = (width - 32) / 7, cellHeight = 30;
    for (let i = 0; i < 7; i++) label(svg, 16 + (i + .5) * pitch, 95, "一二三四五六日"[i], {"text-anchor": "middle"});
    for (let day = first; day < next; day += DAY) {
      const offset = (day - monday(first)) / DAY;
      const x = 16 + (offset % 7) * pitch, y = 105 + Math.floor(offset / 7) * cellHeight;
      const inPeriod = day >= start && day <= end;
      const hasValue = inPeriod && values.has(day);
      const cell = svgNode("g", {});
      cell.append(svgNode("title", {}, iso(day) + " · " + (!inPeriod ? "所选期间外" : hasValue ? "已填写" : "未填写")));
      if (inPeriod) cell.append(svgNode("rect", {x: x + 2, y, width: pitch - 4, height: 26, rx: 4, fill: hasValue ? green : "#edf2ef"}));
      label(cell, x + pitch / 2, y + 18, String((day - first) / DAY + 1), {fill: hasValue ? "#fff" : inPeriod ? ink : "#95a39d", "text-anchor": "middle"});
      svg.append(cell);
    }
    for (const [x, color, name] of [[17, green, "已填写"], [109, "#edf2ef", "未填写"]]) {
      svg.append(svgNode("rect", {x, y: 300, width: 16, height: 12, rx: 2, fill: color, stroke: line}));
      label(svg, x + 23, 311, name);
    }
  }

  async function imageBlob(svg, format) {
    const source = new XMLSerializer().serializeToString(svg);
    const vector = new Blob([source], {type: "image/svg+xml;charset=utf-8"});
    if (format === "svg") return vector;
    const url = URL.createObjectURL(vector);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth * 2;
      canvas.height = image.naturalHeight * 2;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const mime = "image/" + format;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, .94));
      if (blob?.type !== mime) throw new Error("无法编码此格式");
      return blob;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function render(container, {fields = [], daily = [], from = "", to = ""}) {
    if (!container) return;
    container.classList.add("lc-card");
    const state = previous.get(container) || {};
    state.observer?.disconnect();
    previous.set(container, state);
    container.replaceChildren();
    if (!fields.length) {
      container.append(html("p", "chart-note", "当前没有可查看的记录字段。"));
      return;
    }
    const available = fields.map(f => [f.id, f.label + (f.active === false ? "（已归档）" : "")]);
    const metric = selectControl("记录字段", available);
    const chart = selectControl("图表", []);
    const format = selectControl("图片格式", [["png", "PNG"], ["svg", "SVG"], ["webp", "WebP"], ["jpeg", "JPEG"]]);
    const header = html("div", "lc-toolbar"), controls = html("div", "lc-inputs"), downloads = html("div", "lc-inputs");
    const button = html("button", "lc-button", "下载图片");
    button.type = "button";
    controls.append(metric.wrapper, chart.wrapper);
    downloads.append(format.wrapper, button);
    header.append(controls, downloads);
    const plot = html("div", "lc-plot"), status = html("p", "lc-status");
    status.setAttribute("role", "status");
    const monthNav = html("div", "lc-months");
    const back = html("button", "lc-button", "上个月"), next = html("button", "lc-button", "下个月");
    back.type = next.type = "button";
    monthNav.append(back, next);
    container.append(header, plot, monthNav, status);
    const rows = daily.filter(row => row.date && (!from || row.date >= from) && (!to || row.date <= to));
    const dates = rows.map(row => row.date).sort();
    const start = stamp(from || dates[0]), end = stamp(to || dates.at(-1));
    const firstMonth = Number.isFinite(start) ? iso(start).slice(0, 7) : "";
    const lastMonth = Number.isFinite(end) ? iso(end).slice(0, 7) : "";
    let field, records, svg, filename;
    // Preserve a chart choice on period changes, with a meaningful initial field if values exist.
    metric.select.value = fields.find(f => f.id === state.field)?.id ||
      fields.find(f => f.active !== false && rows.some(row => readValue(row[f.id], f) !== null))?.id ||
      fields.find(f => f.active !== false)?.id || fields[0].id;
    format.select.value = state.format || "png";
    function changeField() {
      field = fields.find(f => f.id === metric.select.value);
      records = recordsFor(rows, field);
      const modes = field.type === "choice" ? ["distribution", "calendar", "weekly"] :
        field.type === "text" ? ["calendar", "weekly"] : ["daily", "weekly", "calendar"];
      chart.select.replaceChildren(...modes.map(id => new Option(views[id], id)));
      chart.select.value = modes.includes(state.mode) && state.field === field.id ? state.mode : modes[0];
      state.field = field.id;
      draw();
    }
    function draw() {
      state.mode = chart.select.value;
      status.textContent = "";
      const mode = state.mode;
      if (!state.month || state.month < firstMonth || state.month > lastMonth) state.month = lastMonth;
      monthNav.hidden = mode !== "calendar" || !records.length || firstMonth === lastMonth;
      back.disabled = state.month <= firstMonth;
      next.disabled = state.month >= lastMonth;
      button.disabled = !records.length;
      if (!records.length) {
        plot.replaceChildren(html("p", "lc-empty", "所选期间没有填写「" + field.label + "」的记录。"));
        return;
      }
      const width = Math.max(300, Math.min(860, Math.floor(plot.clientWidth) || 720));
      const counts = mode === "distribution" ? choiceCounts(records, field) : [];
      const title = field.label + " · " + views[mode];
      const headings = titleLines(title, width - 32);
      const offset = (headings.length - 1) * 23;
      const height = (mode === "calendar" ? 327 : mode === "distribution" ? 100 + counts.length * 31 : 282) + offset;
      svg = svgNode("svg", {width, height, viewBox: "0 0 " + width + " " + height, role: "img", "font-family": "Arial, Microsoft YaHei, PingFang SC, sans-serif"});
      const visibleRange = mode === "calendar" ? state.month : iso(start) + " 至 " + iso(end);
      const periodRecords = mode === "calendar" ? records.filter(([day]) => iso(day).startsWith(state.month)) : records;
      let summary = visibleRange + " · 填写 " + periodRecords.length + " 天";
      const weekLabel = isNumeric(field)
        ? (field.aggregate === "sum" ? "周内已填日期的合计" : "周内已填日期的均值")
        : "每周填写天数";
      if (mode === "weekly") summary += " · " + weekLabel;
      svg.setAttribute("aria-label", title + "，" + summary);
      svg.append(svgNode("title", {}, title), svgNode("desc", {}, summary),
        svgNode("rect", {width, height, fill: "#ffffff"}));
      headings.forEach((heading, i) => label(svg, 16, 31 + i * 23, heading, {fill: ink, "font-weight": "bold", "font-size": 18}));
      const body = svgNode("g", {transform: "translate(0," + offset + ")"});
      svg.append(body);
      label(body, 16, 57, visibleRange + " · 填写 " + periodRecords.length + " 天");
      if (mode === "calendar") calendar(body, width, records, state.month, start, end);
      else if (mode === "distribution") distribution(body, width, counts);
      else {
        if (mode === "weekly") label(body, width - 24, 89, weekLabel, {"text-anchor": "end", "font-size": 12});
        trend(body, width, records, field, mode, start, end);
      }
      filename = "life-log-" + field.id + "-" + mode + "-" + (mode === "calendar" ? state.month : iso(start) + "_" + iso(end));
      plot.replaceChildren(svg);
    }
    function shiftMonth(delta) {
      const date = new Date(stamp(state.month + "-01"));
      date.setUTCMonth(date.getUTCMonth() + delta);
      state.month = iso(date.getTime()).slice(0, 7);
      draw();
    }
    back.addEventListener("click", () => shiftMonth(-1));
    next.addEventListener("click", () => shiftMonth(1));
    metric.select.addEventListener("change", changeField);
    chart.select.addEventListener("change", draw);
    format.select.addEventListener("change", () => { state.format = format.select.value; });
    button.addEventListener("click", async () => {
      const requested = format.select.value, name = filename;
      button.disabled = true;
      try {
        const blob = await imageBlob(svg, requested);
        const url = URL.createObjectURL(blob);
        const link = html("a");
        link.href = url;
        link.download = name + "." + (requested === "jpeg" ? "jpg" : requested);
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        status.textContent = "已生成 " + requested.toUpperCase() + " 图片。";
      } catch {
        status.textContent = "图片生成失败，请重试或选择 SVG 格式。";
      } finally { button.disabled = !records.length; }
    });
    changeField();
    if (window.ResizeObserver) {
      let lastWidth = plot.clientWidth;
      state.observer = new ResizeObserver(() => {
        if (lastWidth !== plot.clientWidth) { lastWidth = plot.clientWidth; draw(); }
      });
      state.observer.observe(plot);
    }
  }

  window.LifeCharts = {render};
})();
