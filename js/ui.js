(function () {
  "use strict";
  var SV = window.SV;
  var files = [];
  var active = 0;
  var picked = null;
  var syncOn = false;
  var pendingMoveFrom = null;

  var ERRORS = {
    "too-large": "文件太大，无法在浏览器里安全打开。",
    gzip: "这是压缩数据，不是游戏使用的纯 XML 存档。",
    zip: "这是压缩包，不是游戏使用的纯 XML 存档。",
    encoding: "无法识别文件编码。请选择游戏存档原文。",
    empty: "文件是空的。",
    "not-xml": "这个文件不是存档原文。请选择文件夹里没有扩展名的主存档，或名为 SaveGameInfo 的文件。",
    malformed: "XML 无法解析，游戏多半也无法读取它。",
    "not-save": "这是 XML，但不是星露谷物语存档。根节点需要是 SaveGame 或 Farmer。",
    "no-player": "这份主存档里没有角色数据。",
    overlap: "修改位置互相重叠，已取消保存，原文件没有被改写。",
    "bad-field": "有数字或文字无法写入。",
    "no-pick": "请先在搜索结果里点选要放入的物品。",
    "not-empty": "请选择一个空格。",
    "no-space": "背包没有空格。可以先清空一格。",
    "unsupported-picked": "这类物品暂时不能新增。请选择普通物品或大型工艺品。",
    "bad-stack": "数量必须是该物品允许范围内的整数。",
    "unsupported-kind": "这类物品暂时不能新增。可以改已有物品的数量。",
    "missing-leaf": "新增物品时缺少存档模板字段，已取消。",
    "bad-quality": "品质只能是普通、银星、金星或铱星，并且只适用于支持品质的物品。",
    "no-inventory": "这份存档的背包结构无法扩展或调整顺序。",
    "no-max-items": "这份存档没有背包格数记录，无法调整背包格数。",
    "shrink-occupied": "后面的格子里还有物品，不能缩小。",
    shrink: "背包不能缩小。",
    "bad-expand": "背包只能扩展到 24 格或 36 格。",
    "bad-move": "请选择要移动到的格子。"
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "class") node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    if ((tag === "input" || tag === "textarea") && attrs.value != null) node.value = attrs.value;
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function noticeBox() {
    var bar = $("bar-notice");
    var editor = $("editor");
    if (bar && editor && !editor.classList.contains("hidden")) return bar;
    return $("file-error");
  }

  function showMessage(text) {
    var box = $("file-error");
    box.textContent = text;
    box.classList.remove("hidden");
  }

  function showError(code, extra) {
    showErrorText((ERRORS[code] || "无法读取这个文件。") + (extra ? " " + extra : ""));
  }

  function showErrorText(text) {
    clearError();
    var box = noticeBox();
    box.textContent = text;
    box.classList.remove("success");
    box.classList.add("error");
    box.classList.remove("hidden");
  }

  function showSuccess(text) {
    clearError();
    var box = noticeBox();
    box.textContent = text;
    box.classList.remove("error");
    box.classList.add("success");
    box.classList.remove("hidden");
  }

  function clearError() {
    ["file-error", "bar-notice"].forEach(function (id) {
      var box = $(id);
      if (!box) return;
      box.textContent = "";
      box.classList.add("hidden");
    });
  }

  function current() { return files[active]; }

  function playText(ms) {
    var n = Number(ms);
    if (!isFinite(n) || n < 0) return "";
    var minutes = Math.floor(n / 60000);
    var hours = Math.floor(minutes / 60);
    minutes = minutes % 60;
    if (hours > 0) return hours + " 小时 " + minutes + " 分钟";
    return minutes + " 分钟";
  }

  function qualityLabel(value) {
    return { "0": "普通", "1": "银星", "2": "金星", "4": "铱星" }[value] || value;
  }

  function changedLines(file) {
    var lines = [];
    var doc = file.doc;
    var draft = file.draft;
    draft.fields.forEach(function (field) {
      var leaf = doc.chars.host.leaves[field.key];
      if (leaf && field.value !== leaf.value) lines.push(field.label + "：" + leaf.value + " → " + field.value);
    });
    draft.skills.forEach(function (skill) {
      if (skill.xpLeaf && skill.xp !== skill.xpLeaf.value) {
        lines.push(skill.label + "经验：" + skill.xpLeaf.value + " → " + skill.xp);
      }
      if (skill.levelLeaf && skill.level !== skill.levelLeaf.value) {
        lines.push(skill.label + "等级：" + skill.levelLeaf.value + " → " + skill.level);
      }
    });
    if (draft.slots.length !== doc.chars.host.slots.length) {
      lines.push("背包格数：" + doc.chars.host.slots.length + " → " + draft.slots.length);
    }
    draft.slots.forEach(function (slot, index) {
      if (slot.originIndex !== index) {
        lines.push("第 " + (slot.originIndex + 1) + " 格的内容移到第 " + (index + 1) + " 格");
      }
      if (slot.mode === "add") {
        var addLine = "第 " + (index + 1) + " 格新增 " + slot.addSpec.item.zh + " × " + slot.addSpec.qty;
        if (SV.catalogSupportsQuality(slot.addSpec.item) && String(slot.addSpec.quality || 0) !== "0") {
          addLine += "，品质 " + qualityLabel(String(slot.addSpec.quality));
        }
        lines.push(addLine);
      } else if (slot.mode === "clear") {
        lines.push("第 " + (index + 1) + " 格清空");
      } else {
        if (slot.stackLeaf && slot.stack !== slot.stackLeaf.value) {
          lines.push(slot.zh + " 数量：" + slot.stackLeaf.value + " → " + slot.stack);
        }
        if (slot.qualityLeaf && slot.qualityOk && String(slot.quality) !== String(slot.qualityLeaf.value)) {
          lines.push("第 " + (index + 1) + " 格 " + slot.zh + " 品质：" + qualityLabel(slot.qualityLeaf.value) + " → " + qualityLabel(slot.quality));
        }
      }
    });
    return lines;
  }


  function fileLabel(file) {
    return (file.doc.role === "main" ? "主存档" : "加载摘要") + " · " + (file.doc.filename || "存档");
  }

  function draftSignature(file) {
    var d = file.draft;
    return JSON.stringify({
      fields: d.fields.map(function (f) { return [f.key, f.value]; }),
      skills: d.skills.map(function (sk) { return [sk.key, sk.xp, sk.level]; }),
      slots: d.slots.map(function (slot) {
        return [
          slot.originIndex,
          slot.mode,
          slot.stack,
          slot.quality,
          slot.appended ? 1 : 0,
          slot.addSpec ? [slot.addSpec.item.k, slot.addSpec.item.id, String(slot.addSpec.qty), String(slot.addSpec.quality || 0)] : null
        ];
      })
    });
  }

  function rememberBaseline(file) {
    file.baseSig = draftSignature(file);
    file.savedSig = file.baseSig;
  }

  function isChanged(file) {
    return draftSignature(file) !== file.baseSig;
  }

  function isUndownloaded(file) {
    return draftSignature(file) !== file.savedSig;
  }

  function anyUndownloaded() {
    return files.some(isUndownloaded);
  }

  function pairFiles() {
    if (files.length !== 2) return null;
    var roles = files.map(function (f) { return f.doc.role; }).sort().join(",");
    if (roles !== "info,main") return null;
    return files;
  }

  function cloneSlot(slot) {
    return {
      nil: slot.nil,
      xsi: slot.xsi,
      itemId: slot.itemId,
      name: slot.name,
      zh: slot.zh,
      big: slot.big,
      max: slot.max,
      start: slot.start,
      end: slot.end,
      stackLeaf: slot.stackLeaf,
      qualityLeaf: slot.qualityLeaf,
      stack: slot.stack,
      quality: slot.quality,
      mode: slot.mode,
      addSpec: slot.addSpec ? { item: slot.addSpec.item, qty: slot.addSpec.qty, quality: slot.addSpec.quality || 0 } : null,
      catalog: slot.catalog,
      category: slot.category,
      qualityOk: slot.qualityOk,
      raw: slot.raw,
      originIndex: slot.originIndex,
      appended: slot.appended
    };
  }

  function slotEmptyInDraft(slot) {
    if (!slot) return true;
    if (slot.mode === "add") return false;
    if (slot.mode === "clear") return true;
    return !!slot.nil;
  }

  function syncFrom(source) {
    var pair = pairFiles();
    if (!syncOn || !pair) return;
    var target = pair[0] === source ? pair[1] : pair[0];
    source.draft.fields.forEach(function (field) {
      var other = target.draft.fields.find(function (f) { return f.key === field.key; });
      if (other) other.value = field.value;
    });
    source.draft.skills.forEach(function (skill) {
      var other = target.draft.skills.find(function (s) { return s.key === skill.key; });
      if (!other) return;
      other.xp = skill.xp;
      other.level = skill.level;
    });
    if (source.draft.slots.length < target.draft.slots.length) {
      for (var si = source.draft.slots.length; si < target.draft.slots.length; si += 1) {
        if (!slotEmptyInDraft(target.draft.slots[si])) return;
      }
    }
    target.draft.slots = source.draft.slots.map(cloneSlot);
  }

  function afterEdit(file) {
    syncFrom(file);
    renderChanges(file);
    renderFileStatus();
  }

  function statusText(file) {
    var changed = isChanged(file);
    var pending = isUndownloaded(file);
    if (!changed && !pending) return "未修改";
    if (pending) return (changed ? "已修改" : "已恢复原样") + "，尚未下载";
    return "已修改，已下载";
  }

  function renderFileStatus() {
    var box = $("file-state");
    if (!box) return;
    box.textContent = "";
    files.forEach(function (file) {
      box.appendChild(el("li", { text: fileLabel(file) + "：" + statusText(file) }));
    });
  }

  function qualitySelect(value, onChange) {
    var select = el("select", { id: "detail-quality" });
    [["0", "普通"], ["1", "银星"], ["2", "金星"], ["4", "铱星"]].forEach(function (pair) {
      var option = el("option", { value: pair[0], text: pair[1] });
      if (String(value) === pair[0]) option.setAttribute("selected", "selected");
      select.appendChild(option);
    });
    if (["0", "1", "2", "4"].indexOf(String(value)) < 0) {
      var extra = el("option", { value: String(value), text: "当前值 " + value });
      extra.setAttribute("selected", "selected");
      select.appendChild(extra);
    }
    select.value = String(value);
    select.addEventListener("change", function () { onChange(select.value); });
    return select;
  }

  function appendMoveControls(panel, file, index) {
    var wrap = el("div", { class: "move-box" });
    var label = el("label", { text: "移动或交换到", for: "move-target" });
    var select = el("select", { id: "move-target" });
    file.draft.slots.forEach(function (slot, i) {
      if (i === index) return;
      var view = slotView(slot);
      var text = "第 " + (i + 1) + " 格" + (view.empty ? "（空格）" : "（" + view.zh + "）");
      select.appendChild(el("option", { value: String(i), text: text }));
    });
    var btn = el("button", { type: "button", id: "move-btn", text: "移动或交换" });
    btn.addEventListener("click", function () {
      var to = Number(select.value);
      var result = SV.moveSlot(file.draft, index, to);
      if (!result.ok) {
        showError(result.error);
        return;
      }
      selected = to;
      pendingMoveFrom = index;
      afterEdit(file);
      renderSlots(file);
    });
    wrap.appendChild(label);
    wrap.appendChild(select);
    wrap.appendChild(btn);
    panel.appendChild(wrap);
  }

  function renderChanges(file) {
    var list = $("change-list");
    if (!list) return;
    list.textContent = "";
    var lines = changedLines(file);
    if (!lines.length) {
      list.appendChild(el("li", { text: "还没有修改。下载会得到与上传相同的文件。" }));
      return;
    }
    lines.forEach(function (line) {
      list.appendChild(el("li", { text: line }));
    });
  }

  function fieldInput(file, field) {
    var input = el("input", {
      id: "field-" + field.key,
      type: field.type === "int" ? "text" : "text",
      inputmode: field.type === "int" ? "numeric" : "text",
      value: field.value,
      "data-field": field.key,
      autocomplete: "off"
    });
    input.addEventListener("input", function () {
      field.value = input.value;
      afterEdit(file);
    });
    return el("div", null, [el("label", { text: field.label, for: input.id }), input]);
  }

  var selected = 0;

  function slotView(slot) {
    if (slot.mode === "add" && slot.addSpec) {
      var item = slot.addSpec.item;
      return { empty: false, zh: item.zh, id: String(item.id), key: item.k + ":" + item.id, qty: String(slot.addSpec.qty), added: true };
    }
    if (slot.nil || slot.mode === "clear") return { empty: true };
    var id = slot.itemId || (slot.catalog ? String(slot.catalog.id) : "");
    var key = slot.catalog ? slot.catalog.k + ":" + slot.catalog.id : "";
    return { empty: false, zh: slot.zh, id: id, key: key, qty: slot.stackLeaf ? String(slot.stack) : "", added: false };
  }

  function spriteNode(key, size) {
    var cols = SV.SPRITE_COLS || 48;
    var cell = SV.SPRITE_CELL || 48;
    var idx = key && SV.SPRITES && Object.prototype.hasOwnProperty.call(SV.SPRITES, key) ? SV.SPRITES[key] : SV.SPRITE_FALLBACK;
    var node = el("span", { class: "sprite", "aria-hidden": "true" });
    var scale = size / cell;
    node.style.width = size + "px";
    node.style.height = size + "px";
    node.style.backgroundSize = (cols * cell * scale) + "px auto";
    node.style.backgroundPosition = (-(idx % cols) * cell * scale) + "px " + (-Math.floor(idx / cols) * cell * scale) + "px";
    if (idx === SV.SPRITE_FALLBACK) node.setAttribute("data-fallback", "1");
    return node;
  }

  function breakId(id) {
    return String(id).replace(/([a-z])([A-Z])/g, "$1\u200b$2");
  }

  function bagColumns(count) {
    return Math.max(1, Math.ceil(count / 3));
  }

  function renderSlots(file) {
    var box = $("slot-list");
    box.textContent = "";
    var slots = file.draft.slots;
    if (selected >= slots.length || selected < 0) selected = 0;
    var cols = bagColumns(slots.length);
    var grid = el("div", { class: "bag-grid", id: "bag-grid", role: "grid" });
    grid.style.gridTemplateColumns = "repeat(" + cols + ", var(--bag-cell))";
    grid.setAttribute("data-cols", String(cols));
    grid.setAttribute("data-rows", "3");
    slots.forEach(function (slot, index) {
      var view = slotView(slot);
      var cell = el("button", {
        type: "button",
        class: "bag-cell" + (view.empty ? " empty" : "") + (index === selected ? " selected" : ""),
        "data-index": String(index),
        "data-empty": view.empty ? "1" : "0",
        "aria-pressed": index === selected ? "true" : "false"
      });
      cell.appendChild(el("span", { class: "bag-no", text: String(index + 1) }));
      var name = el("h3", { class: "bag-name" });
      if (view.empty) {
        cell.appendChild(el("span", { class: "bag-empty-mark", text: slot.mode === "clear" ? "已清空" : "" }));
        name.textContent = "空格";
        cell.appendChild(name);
      } else {
        var pic = el("span", { class: "bag-pic" }, [spriteNode(view.key, 44)]);
        if (view.qty && Number(view.qty) > 1) pic.appendChild(el("span", { class: "bag-qty", text: view.qty }));
        cell.appendChild(pic);
        name.textContent = view.zh;
        cell.appendChild(name);
        cell.appendChild(el("span", { class: "bag-id", text: "ID " + breakId(view.id || "—") }));
        if (view.added) cell.appendChild(el("span", { class: "bag-new", text: "新增" }));
      }
      cell.setAttribute("aria-label", "第 " + (index + 1) + " 格 " + (view.empty ? "空格" : view.zh + " 物品 ID " + view.id));
      cell.addEventListener("click", function () {
        selected = index;
        renderSlots(file);
        var again = box.querySelector('[data-index="' + index + '"]');
        if (again) again.focus({ preventScroll: true });
      });
      grid.appendChild(cell);
    });
    box.appendChild(el("div", { class: "bag-scroll" }, [grid]));
    box.appendChild(el("div", {
      class: "meta bag-note",
      text: "共 " + slots.length + " 格，按游戏背包排成 3 排 × " + cols + " 列，顺序与存档里的格子顺序一致，不排序。左上角数字是格子序号。窄屏可以左右滑动，仍然是三排。"
    }));
    box.appendChild(renderDetail(file, selected));
  }

  function renderDetail(file, index) {
    var slot = file.draft.slots[index];
    var panel = el("div", { class: "slot-detail", id: "slot-detail", "data-detail-index": String(index) });
    if (!slot) return panel;
    var view = slotView(slot);
    panel.appendChild(el("h3", { class: "detail-title", text: "第 " + (index + 1) + " 格" + (view.empty ? "：空格" : "") }));
    if (view.empty) {
      var use = el("button", { type: "button", text: "把下面选中的物品放入这一格", id: "detail-place" });
      use.addEventListener("click", function () { placeInto(file, index); });
      panel.appendChild(el("p", { class: "meta", text: slot.mode === "clear" ? "这一格已标记清空，下载后会变成空格。现在可以放入新物品。" : "这一格是空的。" }));
      if (slot.mode === "clear") {
        var undo = el("button", { type: "button", text: "撤销清空" });
        undo.addEventListener("click", function () {
          slot.mode = "keep";
          afterEdit(file);
          renderSlots(file);
        });
        panel.appendChild(undo);
      }
      panel.appendChild(use);
      appendMoveControls(panel, file, index);
      return panel;
    }
    var info = el("div", { class: "detail-info" });
    info.appendChild(spriteNode(view.key, 64));
    var text = el("div");
    text.appendChild(el("div", { class: "detail-name", id: "detail-name", text: view.zh }));
    text.appendChild(el("div", { class: "detail-id", id: "detail-id", text: "物品 ID：" + (view.id || "未记录") }));
    if (slot.mode !== "add" && slot.qualityLeaf && slot.xsi === "Object" && !slot.qualityOk) {
      text.appendChild(el("div", { class: "meta", text: "品质：" + qualityLabel(slot.quality) }));
    }
    if (slot.mode === "add" && slot.addSpec && SV.catalogSupportsQuality(slot.addSpec.item)) {
      text.appendChild(el("div", { class: "meta", text: "品质：" + qualityLabel(String(slot.addSpec.quality || 0)) }));
    }
    if (slot.mode !== "add" && slot.qualityOk) {
      text.appendChild(el("div", { class: "meta", text: "品质：" + qualityLabel(slot.quality) }));
    }
    if (view.added) text.appendChild(el("div", { class: "meta", text: "新增，尚未写入下载文件。内部名称会按游戏原文保存。" }));
    info.appendChild(text);
    panel.appendChild(info);

    if (slot.mode === "add") {
      var qty = el("input", {
        type: "text", inputmode: "numeric", value: String(slot.addSpec.qty),
        "data-slot": String(index), "data-part": "stack", id: "detail-stack"
      });
      qty.disabled = slot.addSpec.item.max <= 1;
      qty.addEventListener("input", function () {
        slot.addSpec.qty = qty.value.trim();
        updateBadge(index, slot.addSpec.qty);
        renderChanges(file);
      });
      panel.appendChild(el("label", { text: slot.addSpec.item.max > 1 ? "数量" : "数量（不可堆叠）", for: "detail-stack" }));
      panel.appendChild(qty);
      if (SV.catalogSupportsQuality(slot.addSpec.item)) {
        panel.appendChild(el("label", { text: "品质", for: "detail-quality" }));
        panel.appendChild(qualitySelect(String(slot.addSpec.quality || 0), function (value) {
          slot.addSpec.quality = value;
          afterEdit(file);
          renderSlots(file);
        }));
      }
      var cancel = el("button", { type: "button", text: "取消新增" });
      cancel.addEventListener("click", function () {
        slot.mode = "keep";
        slot.addSpec = null;
        afterEdit(file);
        renderSlots(file);
      });
      panel.appendChild(cancel);
      appendMoveControls(panel, file, index);
      return panel;
    }
    if (slot.stackLeaf) {
      var stack = el("input", {
        type: "text", inputmode: "numeric", value: slot.stack,
        "data-slot": String(index), "data-part": "stack", id: "detail-stack"
      });
      stack.disabled = slot.max <= 1;
      stack.addEventListener("input", function () {
        slot.stack = stack.value.trim();
        updateBadge(index, slot.stack);
        afterEdit(file);
      });
      panel.appendChild(el("label", { text: slot.max > 1 ? "数量" : "数量（不可堆叠）", for: "detail-stack" }));
      panel.appendChild(stack);
    }
    if (slot.qualityOk && slot.qualityLeaf) {
      panel.appendChild(el("label", { text: "品质", for: "detail-quality" }));
      panel.appendChild(qualitySelect(slot.quality, function (value) {
        slot.quality = value;
        afterEdit(file);
        renderChanges(file);
      }));
    }
    var clear = el("button", { type: "button", text: "清空此格" });
    clear.addEventListener("click", function () {
      slot.mode = "clear";
      afterEdit(file);
      renderSlots(file);
    });
    panel.appendChild(clear);
    appendMoveControls(panel, file, index);
    return panel;
  }

  function updateBadge(index, qty) {
    var cell = document.querySelector('.bag-cell[data-index="' + index + '"] .bag-pic');
    if (!cell) return;
    var badge = cell.querySelector(".bag-qty");
    if (Number(qty) > 1) {
      if (!badge) {
        badge = el("span", { class: "bag-qty" });
        cell.appendChild(badge);
      }
      badge.textContent = String(qty);
    } else if (badge) {
      badge.remove();
    }
  }

  function placeInto(file, index) {
    if (!picked) {
      showError("no-pick");
      return;
    }
    if (!canAddItem(picked)) {
      showError("unsupported-picked");
      return;
    }
    var slot = file.draft.slots[index];
    if (!slot || slot.mode === "add" || !(slot.nil || slot.mode === "clear")) {
      showError("not-empty");
      return;
    }
    var qty = 1;
    if (picked.max > 1) {
      var raw = ($("add-qty").value || "").trim();
      if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > picked.max) {
        showErrorText("数量必须是 1 到 " + picked.max + " 之间的整数，「" + picked.zh + "」没有放入。");
        return;
      }
      qty = Number(raw);
    }
    clearError();
    slot.mode = "add";
    slot.addSpec = { item: picked, qty: qty, quality: 0 };
    afterEdit(file);
    renderSlots(file);
  }

  function canAddItem(item) {
    return item.k === "o" || item.k === "bc";
  }

  function isScenery(item) {
    return item.k === "o" && (item.type === "Litter" || item.cat === -999 || item.type === "interactive");
  }

  var KIND_LABEL = { o: "物品", bc: "大型工艺品", tool: "工具", weapon: "武器", hat: "帽子", boots: "靴子", furniture: "家具", shirt: "上衣", pants: "裤子" };

  function matchRank(item, query) {
    var zh = item.zh.toLowerCase();
    if (query === "箱子" && zh === "宝箱") return 0;
    var id = String(item.id).toLowerCase();
    var en = String(item.name || "").toLowerCase();
    if (zh === query || id === query) return 0;
    if (en === query) return 1;
    if (zh.indexOf(query) === 0) return 2;
    if (en.indexOf(query) === 0) return 3;
    if (zh.indexOf(query) >= 0) return 4;
    if (id.indexOf(query) >= 0) return 5;
    if (en.indexOf(query) >= 0) return 6;
    return -1;
  }

  function renderResults() {
    var box = $("add-results");
    if (!box) return;
    box.textContent = "";
    var query = ($("add-search").value || "").trim().toLowerCase();
    var kind = $("add-kind").value;
    if (!query) return;
    var matches = [];
    SV.CATALOG.forEach(function (item, order) {
      if (kind !== "all" && item.k !== kind) return;
      if (isScenery(item)) return;
      var rank = matchRank(item, query);
      if (rank < 0) return;
      matches.push({ item: item, rank: rank, order: order, addable: canAddItem(item) ? 0 : 1, uncommon: item.k === "o" && item.id === "30" ? 1 : 0 });
    });
    matches.sort(function (a, b) {
      return a.rank - b.rank || a.addable - b.addable || a.uncommon - b.uncommon || a.order - b.order;
    });
    var shown = matches.slice(0, 30);
    shown.forEach(function (match) {
      var item = match.item;
      var addable = canAddItem(item);
      var meta = ["ID " + item.id, KIND_LABEL[item.k] || "", item.max > 1 ? "可堆叠" : "不可堆叠"];
      if (!addable) meta.push("暂不支持新增");
      var button = el("button", {
        type: "button",
        class: "result-btn" + (addable ? "" : " unsupported"),
        "data-add-key": item.k + ":" + item.id
      }, [
        spriteNode(item.k + ":" + item.id, 32),
        el("span", { class: "result-text" }, [
          el("span", { class: "result-name", text: item.zh }),
          el("span", { class: "result-meta", text: meta.filter(Boolean).join(" · ") })
        ])
      ]);
      if (!addable) {
        button.disabled = true;
        button.setAttribute("aria-disabled", "true");
      }
      if (picked && picked.k === item.k && picked.id === item.id) button.setAttribute("aria-pressed", "true");
      button.addEventListener("click", function () {
        if (!addable) return;
        picked = item;
        var qty = $("add-qty");
        if (item.max <= 1) {
          qty.value = "1";
          qty.disabled = true;
        } else {
          qty.disabled = false;
        }
        renderResults();
      });
      box.appendChild(button);
    });
    if (matches.length > shown.length) {
      box.appendChild(el("p", { class: "meta", text: "还有 " + (matches.length - shown.length) + " 个结果没有显示，可以输入更完整的名称。" }));
    }
    if (!shown.length) box.appendChild(el("p", { text: "没有找到这个物品。" }));
  }

  function renderEditor() {
    var root = $("editor");
    root.classList.remove("hidden");
    root.textContent = "";
    if (!files.length) {
      root.classList.add("hidden");
      return;
    }
    var file = current();
    var summary = file.doc.summary;
    var tabs = el("div", { class: "tabs", id: "file-tabs" });
    files.forEach(function (entry, index) {
      var button = el("button", {
        type: "button",
        text: (entry.doc.role === "main" ? "主存档" : "加载摘要") + " · " + entry.doc.filename
      });
      button.setAttribute("aria-selected", index === active ? "true" : "false");
      button.addEventListener("click", function () {
        active = index;
        renderEditor();
      });
      tabs.appendChild(button);
    });

    var role = el("div", { class: "role" });
    if (file.doc.role === "main") {
      role.textContent = "这是主存档。进入游戏后以它为准。请下载后替换手机里没有扩展名、编号与存档编号相同的那个文件。";
    } else {
      role.textContent = "这是 SaveGameInfo，只负责读档列表上的预览。农场内容在主存档里。若改了这里的金钱或背包，也要替换同文件夹中的 SaveGameInfo。";
    }

    var facts = el("div", { class: "facts" });
    var factRows = [
      ["角色名字", summary.name],
      ["农场名称", summary.farmName],
      ["日期", (summary.seasonLabel || "") + " " + (summary.day || "?") + " 日，第 " + (summary.year || "?") + " 年"],
      ["游戏版本", summary.gameVersion || "未知"]
    ];
    if (summary.whichFarmLabel) factRows.push(["农场类型", summary.whichFarmLabel]);
    if (summary.saveId) factRows.push(["存档编号", summary.saveId]);
    if (summary.playMs) factRows.push(["游戏时长", playText(summary.playMs)]);
    factRows.forEach(function (row) {
      facts.appendChild(el("div", { class: row[0] === "日期" ? "fact fact-date" : "fact" }, [
        el("span", { text: row[0] }),
        el("b", { text: row[1] || "—" })
      ]));
    });

    var fields = el("div", { class: "grid two" });
    file.draft.fields.forEach(function (field) {
      fields.appendChild(fieldInput(file, field));
    });

    var skills = el("div", { class: "grid" });
    file.draft.skills.forEach(function (skill) {
      var xp = el("input", {
        id: "xp-" + skill.key,
        type: "text",
        inputmode: "numeric",
        value: skill.xp,
        "data-skill": skill.key
      });
      var level = el("select", { id: "lv-" + skill.key });
      for (var n = 0; n <= 10; n += 1) {
        var option = el("option", { value: String(n), text: n + " 级" });
        if (String(n) === String(skill.level)) option.setAttribute("selected", "selected");
        level.appendChild(option);
      }
      level.value = String(skill.level);
      function syncLevelFromXp() {
        if (/^\d+$/.test(skill.xp)) {
          skill.level = String(SV.levelFromXp(Number(skill.xp)));
          level.value = skill.level;
        }
      }
      xp.addEventListener("input", function () {
        skill.xp = xp.value.trim();
        syncLevelFromXp();
        afterEdit(file);
      });
      level.addEventListener("change", function () {
        skill.level = level.value;
        var origXp = skill.xpLeaf ? skill.xpLeaf.value : "";
        var origLevel = skill.levelLeaf ? skill.levelLeaf.value : (/^\d+$/.test(origXp) ? String(SV.levelFromXp(Number(origXp))) : "");
        if (String(level.value) === String(origLevel)) {
          skill.xp = origXp;
          xp.value = skill.xp;
        } else {
          var target = [0, 100, 380, 770, 1300, 2150, 3300, 4800, 6900, 10000, 15000][Number(level.value)];
          var current = /^\d+$/.test(skill.xp) ? Number(skill.xp) : 0;
          if (SV.levelFromXp(current) !== Number(level.value)) {
            skill.xp = String(target);
            xp.value = skill.xp;
          }
        }
        afterEdit(file);
      });
      var block = el("div", null, [
        el("label", { text: skill.label + "经验", for: xp.id }),
        xp,
        el("label", { text: skill.label + "等级", for: level.id }),
        level
      ]);
      if (skill.hint) block.appendChild(el("div", { class: "meta", text: skill.hint }));
      skills.appendChild(block);
    });

    var search = el("input", { id: "add-search", type: "search", placeholder: "搜索物品，例如木材或英文名" });
    var kind = el("select", { id: "add-kind" });
    [["all", "全部"], ["o", "物品"], ["bc", "大型工艺品"], ["tool", "工具"], ["weapon", "武器"], ["hat", "帽子"], ["boots", "靴子"], ["furniture", "家具"], ["shirt", "上衣"], ["pants", "裤子"]].forEach(function (pair) {
      kind.appendChild(el("option", { value: pair[0], text: pair[1] }));
    });
    var qty = el("input", { id: "add-qty", type: "text", inputmode: "numeric", value: "1" });
    search.addEventListener("input", renderResults);
    kind.addEventListener("change", renderResults);
    var addBtn = el("button", { id: "add-btn", class: "primary", type: "button", text: "放入第一个空格" });
    addBtn.addEventListener("click", function () {
      var index = file.draft.slots.findIndex(function (slot) { return (slot.nil || slot.mode === "clear") && slot.mode !== "add"; });
      if (index < 0) {
        showError("no-space");
        return;
      }
      placeInto(file, index);
    });

    var fileState = el("ul", { id: "file-state", class: "file-state" });
    var opened = [
      el("h2", { text: "已打开的文件" }),
      tabs,
      role,
      facts,
      fileState
    ];
    if (pairFiles()) {
      var syncLabel = el("label", { class: "sync-label", for: "sync-toggle" });
      var syncBox = el("input", { id: "sync-toggle", type: "checkbox" });
      syncBox.checked = syncOn;
      syncLabel.appendChild(syncBox);
      syncLabel.appendChild(document.createTextNode("同步修改到另一个已打开的文件（默认关闭）"));
      syncBox.addEventListener("change", function () {
        if (syncBox.checked) {
          var other = pairFiles().filter(function (entry) { return entry !== file; })[0];
          if (file.draft.slots.length < other.draft.slots.length) {
            syncBox.checked = false;
            syncOn = false;
            showErrorText("当前文件的背包是 " + file.draft.slots.length + " 格，另一个文件是 " + other.draft.slots.length + " 格。同步会让另一个文件的背包变小，所以没有打开同步。请先把当前文件的背包扩展到相同格数，或切换到背包更大的那个文件再打开同步。");
            return;
          }
          var ok = window.confirm("打开同步后，当前文件「" + fileLabel(file) + "」里的角色数据、技能和背包会立刻复制到「" + fileLabel(other) + "」，之后在任一文件中的这些修改也会写到另一个文件。日期、地点等不重复保存的内容不会同步。要打开同步吗？");
          if (!ok) {
            syncBox.checked = false;
            syncOn = false;
            return;
          }
          syncOn = true;
          syncFrom(file);
          renderEditor();
          showSuccess("已打开同步。两个文件的角色数据、技能和背包现在与当前文件一致。");
          return;
        }
        syncOn = false;
        renderEditor();
        showSuccess("已关闭同步。之后的修改只写入当前文件。");
      });
      opened.push(syncLabel);
      opened.push(el("p", { class: "meta", text: syncOn ? "同步已打开。修改角色名字、农场、金钱、生命、体力、技能或背包时，会同时写进另一个文件。" : "同步已关闭。修改只写入当前打开的文件，另一个文件保持原样。" }));
    }
    root.appendChild(el("div", { class: "card" }, opened));
    root.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "角色" }),
      el("p", { class: "meta", text: "名字和农场名按存档原文显示。不改动就不会写回，也不会自动翻译。" }),
      fields
    ]));
    root.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "技能" }),
      el("p", { class: "meta", text: "改经验时会同步等级数字。用等级下拉框改到其他等级时，经验会变成该等级的起始值；改回原来的等级时，会恢复原来的经验。这不会补发升级配方，也不会替你选择职业。" }),
      skills
    ]));
    var bagCard = el("div", { class: "card" }, [
      el("h2", { text: "背包" }),
      el("p", { class: "meta", text: "物品名称用中文显示。写回存档的仍是原来的物品编号和内部名称。点一个格子，在下方查看大图、物品 ID，并修改数量。" }),
      el("div", { id: "slot-list" })
    ]);
    var bagCount = file.draft.slots.length;
    var sizeRow = el("div", { class: "bag-size", id: "bag-size" });
    var sizeLabel = el("label", { text: "背包格数", for: "bag-size-select" });
    var sizeSelect = el("select", { id: "bag-size-select" });
    var choices = [12, 24, 36];
    if (choices.indexOf(bagCount) < 0) choices.push(bagCount);
    choices.sort(function (a, b) { return a - b; });
    choices.forEach(function (n) {
      var option = el("option", { value: String(n), text: n + " 格" });
      if (n === bagCount) option.setAttribute("selected", "selected");
      sizeSelect.appendChild(option);
    });
    sizeSelect.value = String(bagCount);
    sizeSelect.addEventListener("change", function () {
      resizeBag(file, Number(sizeSelect.value));
    });
    sizeRow.appendChild(sizeLabel);
    sizeRow.appendChild(sizeSelect);
    bagCard.appendChild(sizeRow);
    bagCard.appendChild(el("p", { class: "meta bag-size-note", text: "选更大的格数会在末尾补上空格。选更小的格数时，只有将被去掉的格子全部为空才会缩小。两种情况都会同步背包格数。" }));
    root.appendChild(bagCard);
    root.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "添加物品" }),
      el("div", { class: "grid two" }, [
        el("div", null, [el("label", { text: "搜索", for: "add-search" }), search]),
        el("div", null, [el("label", { text: "分类", for: "add-kind" }), kind])
      ]),
      el("div", { id: "add-results", class: "results" }),
      el("div", { class: "inline" }, [
        el("div", null, [el("label", { text: "数量", for: "add-qty" }), qty]),
        addBtn
      ])
    ]));
    root.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "这次会改什么" }),
      el("ul", { id: "change-list", class: "changes" })
    ]));
    var tree = el("pre", { class: "tree", id: "raw-tree", text: "点「查看顶层」后显示。标签名保持存档原文。" });
    var rawBtn = el("button", { type: "button", text: "查看顶层" });
    rawBtn.addEventListener("click", function () {
      tree.textContent = file.doc.topNames.map(function (name, index) {
        return (index + 1) + ". " + name;
      }).join("\n");
    });
    var rawQuery = el("input", { id: "raw-query", type: "search", placeholder: "查找标签或原文" });
    var rawFind = el("button", { type: "button", text: "查找" });
    rawFind.addEventListener("click", function () {
      var query = rawQuery.value.trim();
      if (!query) return;
      var hits = [];
      SV.walk(file.doc.xml, {
        onEnd: function (node) {
          if (hits.length >= 20 || node.childCount !== 0 || node.selfClosing) return;
          var span = SV.leafSpan(file.doc.xml, node.innerStart, node.innerEnd);
          if (node.name.indexOf(query) >= 0 || span.value.indexOf(query) >= 0) {
            hits.push(node.names.join("/") + " = " + span.value.slice(0, 60));
          }
        }
      });
      tree.textContent = hits.length ? hits.join("\n") : "没有找到。";
    });
    root.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "原始结构" }),
      el("div", { class: "inline" }, [rawQuery, rawFind]),
      rawBtn,
      tree
    ]));

    var discardBtn = el("button", { type: "button", text: "放弃修改" });
    var downloadBtn = el("button", { id: "download-btn", class: "primary", type: "button", text: "下载当前文件" });
    var actions = [discardBtn, downloadBtn];
    if (files.length > 1) {
      var downloadBoth = el("button", { id: "download-both", type: "button", text: "下载两个文件" });
      downloadBoth.addEventListener("click", downloadBothFiles);
      actions.push(downloadBoth);
    }
    var bar = el("div", { class: "bar" }, [
      el("div", { id: "bar-notice", class: "bar-notice hidden", role: "status", "aria-live": "polite" }),
      el("div", { class: "bar-actions" }, actions)
    ]);
    discardBtn.addEventListener("click", function () {
      file.draft = SV.makeDraft(file.doc);
      if (syncOn) syncFrom(file);
      picked = null;
      renderEditor();
    });
    downloadBtn.addEventListener("click", downloadCurrent);
    root.appendChild(bar);
    renderSlots(file);
    renderChanges(file);
    renderFileStatus();
  }

  function resizeBag(file, target) {
    var before = file.draft.slots.length;
    var pair = pairFiles();
    if (syncOn && pair && target < before) {
      var other = pair[0] === file ? pair[1] : pair[0];
      for (var oi = target; oi < other.draft.slots.length; oi += 1) {
        if (!slotEmptyInDraft(other.draft.slots[oi])) {
          renderEditor();
          showErrorText("另一个文件「" + fileLabel(other) + "」第 " + (target + 1) + " 格之后还有物品，不能一起缩小到 " + target + " 格。请先处理那个文件里的物品，或先关闭同步。");
          return;
        }
      }
    }
    var result = SV.resizeDraft(file.doc, file.draft, target);
    if (!result.ok) {
      renderEditor();
      if (result.error === "shrink-occupied") {
        showErrorText("第 " + (target + 1) + " 格到第 " + before + " 格里还有物品，不能缩小到 " + target + " 格。请先把这些格子里的物品移走或清空。");
      } else {
        showError(result.error);
      }
      return;
    }
    if (!result.changed) return;
    if (selected >= target) selected = 0;
    afterEdit(file);
    renderEditor();
    showSuccess(result.shrunk ? "背包已缩小到 " + target + " 格。" : "背包已扩展到 " + target + " 格。");
  }

  function downloadCurrent() {
    var file = current();
    if (!file) return;
    file.draft.slots.forEach(function (slot) {
      if (slot.mode === "add" && slot.addSpec) slot.addSpec.qty = Number(slot.addSpec.qty);
    });
    var result = SV.exportDocument(file.doc, file.draft);
    if (!result.ok) {
      showError(result.error, result.label || "");
      return;
    }
    clearError();
    var bytes = SV.encodeDocument(file.doc, result.xml);
    var blob = new Blob([bytes], { type: "application/octet-stream" });
    var link = document.createElement("a");
    var url = URL.createObjectURL(blob);
    link.href = url;
    link.download = file.doc.filename || "存档";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    file.savedSig = draftSignature(file);
    renderFileStatus();
    showSuccess("已下载：" + (file.doc.filename || "存档") + "。放回手机前请先备份原文件。");
  }

  function triggerDownload(file, xml) {
    var bytes = SV.encodeDocument(file.doc, xml);
    var blob = new Blob([bytes], { type: "application/octet-stream" });
    var link = document.createElement("a");
    var url = URL.createObjectURL(blob);
    link.href = url;
    link.download = file.doc.filename || "存档";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function downloadBothFiles() {
    if (files.length < 2) return;
    var prepared = [];
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      file.draft.slots.forEach(function (slot) {
        if (slot.mode === "add" && slot.addSpec) slot.addSpec.qty = Number(slot.addSpec.qty);
      });
      var result = SV.exportDocument(file.doc, file.draft);
      if (!result.ok) {
        showError(result.error, (result.label || "") + "（" + fileLabel(file) + "）");
        return;
      }
      prepared.push({ file: file, xml: result.xml });
    }
    clearError();
    prepared.forEach(function (item, index) {
      setTimeout(function () {
        triggerDownload(item.file, item.xml);
        item.file.savedSig = draftSignature(item.file);
        if (index === prepared.length - 1) {
          renderFileStatus();
          showSuccess("已下载两个文件：" + prepared.map(function (entry) { return entry.file.doc.filename || "存档"; }).join("、") + "。放回手机前请先备份原文件。");
        }
      }, index * 400);
    });
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("read")); };
      reader.readAsArrayBuffer(file);
    });
  }

  function setStatus(text) {
    var box = $("file-status");
    if (!box) return;
    box.textContent = text || "";
    box.classList.toggle("hidden", !text);
  }

  async function onFiles(list) {
    clearError();
    setStatus("正在读取…");
    var next = [];
    for (var i = 0; i < list.length; i += 1) {
      var buffer = await readFile(list[i]);
      var doc = SV.parseBuffer(buffer, list[i].name);
      if (!doc.ok) {
        showError(doc.error, list[i].name);
        continue;
      }
      next.push({ doc: doc, draft: SV.makeDraft(doc) });
    }
    setStatus("");
    if (!next.length) return;
    files = next;
    active = 0;
    selected = 0;
    picked = null;
    syncOn = false;
    files.forEach(rememberBaseline);
    renderEditor();
  }

  document.getElementById("file-input").addEventListener("change", function (event) {
    var input = event.target;
    var list = input.files;
    if (!list || !list.length) return;
    if (files.length && anyUndownloaded()) {
      var ok = window.confirm("还有修改没有下载。重新选择文件会丢掉这些修改。要继续吗？");
      if (!ok) {
        input.value = "";
        return;
      }
    }
    onFiles(list);
  });

  window.addEventListener("beforeunload", function (event) {
    if (!anyUndownloaded()) return;
    event.preventDefault();
    event.returnValue = "还有修改没有下载。离开后这些修改会丢失。";
    return event.returnValue;
  });
})();
