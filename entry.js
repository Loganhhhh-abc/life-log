/* Each quick entry opens one ordinary GitHub Issue for the owner to confirm. */
(() => {
  "use strict";

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function labeled(text, control) {
    const label = element("label");
    label.append(element("span", text), control);
    return label;
  }

  function selectValue(options, placeholder) {
    const control = element("select");
    control.add(new Option(placeholder, ""));
    for (const option of options) control.add(new Option(option, option));
    return control;
  }

  function fieldControl(field) {
    let control;
    if (field.type === "choice") {
      control = selectValue(field.options, "选择结果");
    } else if (field.type === "text") {
      control = element("textarea");
      control.rows = 2;
      control.maxLength = 2000;
    } else {
      control = element("input");
      if (field.type === "time") {
        control.type = "time";
      } else {
        control.type = "number";
        control.step = field.type === "integer" ? "1" : "any";
        control.inputMode = field.type === "integer" ? "numeric" : "decimal";
        if (field.min != null) control.min = field.min;
        if (field.max != null) control.max = field.max;
      }
    }
    control.name = field.id;
    return control;
  }

  function dailyEditor(fields) {
    const editor = element("div");
    const list = element("div");
    const add = element("button", "再加一项");
    add.type = "button";
    add.className = "quick-add";
    const rows = [];

    function refreshOptions() {
      const selected = new Set(rows.map(row => row.selector.value));
      for (const row of rows) {
        row.remove.hidden = rows.length === 1;
        for (const option of row.selector.options) {
          option.disabled = Boolean(option.value && option.value !== row.selector.value && selected.has(option.value));
        }
      }
      add.hidden = rows.length >= fields.length;
    }

    function addRow() {
      const panel = element("div");
      panel.className = "quick-fields";
      const selector = selectValue([], "选择记录项");
      selector.name = "field";
      for (const field of fields) selector.add(new Option(field.label, field.id));
      const slot = element("div");
      const remove = element("button", "移除");
      remove.type = "button";
      remove.className = "quick-remove";
      const row = {selector, remove, controls: new Map()};
      rows.push(row);
      selector.addEventListener("change", () => {
        const field = fields.find(item => item.id === selector.value);
        slot.replaceChildren();
        if (field) {
          if (!row.controls.has(field.id)) row.controls.set(field.id, fieldControl(field));
          const label = field.unit ? field.label + "（" + field.unit + "）" : field.label;
          slot.append(labeled(label, row.controls.get(field.id)));
        }
        refreshOptions();
      });
      remove.addEventListener("click", () => {
        rows.splice(rows.indexOf(row), 1);
        panel.remove();
        refreshOptions();
        rows[rows.length - 1].selector.focus();
      });
      panel.append(labeled("习惯或指标", selector), slot, remove);
      list.append(panel);
      refreshOptions();
      return selector;
    }

    add.addEventListener("click", () => addRow().focus());
    addRow();
    editor.append(list, add);
    return { editor, read(date) {
      const values = {};
      let firstLabel = "";
      for (const row of rows) {
        const field = fields.find(item => item.id === row.selector.value);
        if (!field) continue;
        const value = row.controls.get(field.id).value.trim();
        if (!value) continue;
        if (field.type === "integer" || field.type === "number") {
          const format = field.type === "integer" ? /^-?\d+$/ : /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
          if (value.length > 32 || !format.test(value)) {
            throw new Error(field.type === "integer"
              ? "请使用不超过 32 个字符的整数。" : "请使用不超过 32 个字符的十进制数。");
          }
        }
        if (!firstLabel) firstLabel = field.label;
        values[field.id] = value;
      }
      const count = Object.keys(values).length;
      if (!count) throw new Error("请选择并填写至少一个记录项。");
      const title = (count === 1 ? firstLabel : "每日记录") + " " + date;
      return {title, payload: {type: "daily", date, values}};
    }};
  }

  function textEditor(kind) {
    const task = kind === "task";
    const text = element(task ? "input" : "textarea");
    text.name = task ? "title" : "text";
    text.required = true;
    text.maxLength = task ? 256 : 2000;
    if (!task) text.rows = 3;
    const editor = labeled(task ? "任务标题" : "日记内容", text);
    return { editor, read(date) {
      const value = text.value.trim();
      if (!value) throw new Error(task ? "请写下任务标题。" : "请写下日记内容。");
      if (task) return {title: value, payload: {type: "task", date}};
      return {title: "日记 " + date, payload: {type: "journal", date, text: value}};
    }};
  }

  function pasteInstructions(url, body) {
    const box = element("div");
    box.className = "quick-paste";
    const source = element("textarea");
    source.readOnly = true;
    source.rows = 3;
    source.value = body;
    const select = element("button", "选中正文");
    select.type = "button";
    select.addEventListener("click", () => { source.focus(); source.select(); });
    const link = element("a", "打开 GitHub，粘贴并提交");
    link.className = "secondary";
    link.href = url.href;
    box.append(element("p", "内容较长，请复制下方完整正文，打开 GitHub 后粘贴到 Issue 正文。"),
      labeled("Issue 正文", source), select, link);
    return box;
  }

  function mount(container, {fields, repo, date}) {
    const available = fields.filter(field => field.active !== false);
    const editors = new Map();
    if (available.length) editors.set("记一项", dailyEditor(available));
    editors.set("记任务", textEditor("task"));
    editors.set("写日记", textEditor("journal"));

    const heading = element("h2", "快速记录");
    const modes = element("div");
    modes.className = "quick-modes";
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "录入类型");
    const form = element("form");
    form.className = "quick-form";
    const slot = element("div");
    const submit = element("button", "去 GitHub 确认");
    submit.type = "submit";
    submit.className = "primary";
    const note = element("p", "提交后，Issue 内容会在公开仓库中可见。");
    note.className = "quick-note";
    const result = element("div");
    result.setAttribute("aria-live", "polite");
    result.className = "quick-result";
    const actions = element("div");
    actions.className = "quick-actions";
    actions.append(submit, note);
    form.append(slot, actions, result);
    let selected;

    function switchMode(name) {
      selected = name;
      slot.replaceChildren(editors.get(name).editor);
      result.replaceChildren();
      for (const button of modes.children) {
        button.setAttribute("aria-pressed", String(button.textContent === name));
      }
    }
    for (const name of editors.keys()) {
      const button = element("button", name);
      button.type = "button";
      button.addEventListener("click", () => switchMode(name));
      modes.append(button);
    }
    switchMode(editors.keys().next().value);
    if (!repo) {
      submit.disabled = true;
      note.textContent = "此预览尚未指定 GitHub 仓库。";
    }
    form.addEventListener("input", () => result.replaceChildren());
    form.addEventListener("submit", event => {
      event.preventDefault();
      const day = typeof date === "function" ? date() : date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) {
        result.textContent = "请先在上方选择记录日期。";
        return;
      }
      let entry;
      try {
        entry = editors.get(selected).read(day);
      } catch (error) {
        result.textContent = error.message;
        return;
      }
      const url = new URL("https://github.com/" + repo + "/issues/new");
      url.searchParams.set("template", "BLANK_ISSUE");
      url.searchParams.set("title", entry.title);
      const body = "<!-- life-log:v1 -->\n" + JSON.stringify(entry.payload);
      url.searchParams.set("body", body);
      // Chinese and emoji can occupy many bytes once the form is URL encoded.
      if (url.href.length > 6000) {
        url.searchParams.delete("body");
        result.replaceChildren(pasteInstructions(url, body));
        result.querySelector("textarea").focus();
      } else {
        window.location.assign(url.href);
      }
    });
    container.classList.add("quick-entry");
    container.replaceChildren(heading, modes, form);
  }

  window.LifeEntry = {mount};
})();
