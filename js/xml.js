/* 只改指定文字节点，其余字节原样保留。 */
(function (root) {
  "use strict";
  root.SV = root.SV || {};

  function decodeXml(text) {
    return text.replace(/&(#x?[0-9a-fA-F]+|[A-Za-z]+);/g, function (all, ent) {
      if (ent === "amp") return "&";
      if (ent === "lt") return "<";
      if (ent === "gt") return ">";
      if (ent === "quot") return '"';
      if (ent === "apos") return "'";
      if (ent.charAt(0) === "#") {
        var hex = ent.charAt(1) === "x" || ent.charAt(1) === "X";
        var cp = hex ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        if (!isFinite(cp) || cp < 0 || cp > 0x10ffff) return all;
        try {
          return String.fromCodePoint(cp);
        } catch (e) {
          return all;
        }
      }
      return all;
    });
  }

  function escapeXml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function findTagEnd(xml, from) {
    var i = from;
    var n = xml.length;
    var quote = "";
    while (i < n) {
      var ch = xml.charAt(i);
      if (quote) {
        if (ch === quote) quote = "";
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === ">") return i;
      i += 1;
    }
    return -1;
  }

  function parseAttrs(source) {
    var attrs = {};
    var i = 0;
    var n = source.length;
    while (i < n) {
      while (i < n && source.charCodeAt(i) <= 32) i += 1;
      if (i >= n || source.charAt(i) === "/" || source.charAt(i) === ">") break;
      var start = i;
      while (i < n) {
        var c = source.charAt(i);
        if (c === "=" || c === "/" || c === ">" || source.charCodeAt(i) <= 32) break;
        i += 1;
      }
      var key = source.slice(start, i);
      while (i < n && source.charCodeAt(i) <= 32) i += 1;
      if (!key) break;
      if (source.charAt(i) !== "=") {
        attrs[key] = "";
        continue;
      }
      i += 1;
      while (i < n && source.charCodeAt(i) <= 32) i += 1;
      var q = source.charAt(i);
      if (q !== '"' && q !== "'") return null;
      i += 1;
      var vStart = i;
      while (i < n && source.charAt(i) !== q) i += 1;
      if (i >= n) return null;
      attrs[key] = decodeXml(source.slice(vStart, i));
      i += 1;
    }
    return attrs;
  }

  function localAttr(attrs, localName) {
    if (!attrs) return null;
    if (Object.prototype.hasOwnProperty.call(attrs, localName)) return attrs[localName];
    var suffix = ":" + localName;
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key) && key.slice(-suffix.length) === suffix) {
        return attrs[key];
      }
    }
    return null;
  }

  /**
   * 遍历 XML。onStart / onEnd 里的 names 含当前元素。
   * 跳过的子树仍会扫描，保证能在真实的大存档上对齐标签。
   */
  function walk(xml, hooks) {
    var n = xml.length;
    var i = 0;
    var names = [];
    var stack = [];
    hooks = hooks || {};

    function fail(code) {
      return { ok: false, error: code, at: i };
    }

    while (i < n) {
      if (xml.charAt(i) !== "<") {
        var next = xml.indexOf("<", i);
        if (next < 0) {
          if (stack.length) return fail("malformed");
          if (xml.slice(i).trim()) return fail("malformed");
          break;
        }
        i = next;
      }
      if (xml.substr(i, 4) === "<!--") {
        var cend = xml.indexOf("-->", i + 4);
        if (cend < 0) return fail("malformed");
        i = cend + 3;
        continue;
      }
      if (xml.substr(i, 9) === "<![CDATA[") {
        var dend = xml.indexOf("]]>", i + 9);
        if (dend < 0) return fail("malformed");
        i = dend + 3;
        continue;
      }
      if (xml.substr(i, 2) === "<?") {
        var pend = xml.indexOf("?>", i + 2);
        if (pend < 0) return fail("malformed");
        i = pend + 2;
        continue;
      }
      if (xml.substr(i, 2) === "<!") {
        var bend = xml.indexOf(">", i + 2);
        if (bend < 0) return fail("malformed");
        i = bend + 1;
        continue;
      }
      if (xml.substr(i, 2) === "</") {
        var closeEnd = xml.indexOf(">", i + 2);
        if (closeEnd < 0) return fail("malformed");
        var closeName = xml.slice(i + 2, closeEnd).trim();
        var frame = stack.pop();
        if (!frame || frame.name !== closeName || names[names.length - 1] !== closeName) {
          return fail("malformed");
        }
        if (hooks.onEnd) {
          hooks.onEnd({
            name: frame.name,
            names: names,
            start: frame.start,
            end: closeEnd + 1,
            innerStart: frame.openEnd,
            innerEnd: i,
            selfClosing: false,
            childCount: frame.childCount,
            attrs: frame.attrs
          });
        }
        names.pop();
        if (stack.length) stack[stack.length - 1].childCount += 1;
        i = closeEnd + 1;
        continue;
      }

      var tagEnd = findTagEnd(xml, i + 1);
      if (tagEnd < 0) return fail("malformed");
      var rawInside = xml.slice(i + 1, tagEnd).trim();
      var selfClosing = false;
      if (rawInside.charAt(rawInside.length - 1) === "/") {
        selfClosing = true;
        rawInside = rawInside.slice(0, -1).trim();
      }
      var space = rawInside.search(/\s/);
      var name = space < 0 ? rawInside : rawInside.slice(0, space);
      if (!name || /[<>]/.test(name)) return fail("malformed");
      var attrSrc = space < 0 ? "" : rawInside.slice(space);
      var wantAttrs = !hooks.wantAttrs || hooks.wantAttrs(names.concat(name));
      var attrs = wantAttrs ? parseAttrs(attrSrc) : null;
      if (wantAttrs && !attrs) return fail("malformed");
      names.push(name);
      if (selfClosing) {
        if (hooks.onEnd) {
          hooks.onEnd({
            name: name,
            names: names,
            start: i,
            end: tagEnd + 1,
            innerStart: tagEnd + 1,
            innerEnd: tagEnd + 1,
            selfClosing: true,
            childCount: 0,
            attrs: attrs
          });
        }
        names.pop();
        if (stack.length) stack[stack.length - 1].childCount += 1;
      } else {
        if (hooks.onStart) hooks.onStart({ name: name, names: names, attrs: attrs, start: i });
        stack.push({
          name: name,
          start: i,
          openEnd: tagEnd + 1,
          childCount: 0,
          attrs: attrs
        });
      }
      i = tagEnd + 1;
    }
    if (stack.length) return fail("malformed");
    return { ok: true };
  }

  function leafSpan(xml, innerStart, innerEnd) {
    var a = innerStart;
    var b = innerEnd;
    while (a < b && xml.charCodeAt(a) <= 32) a += 1;
    while (b > a && xml.charCodeAt(b - 1) <= 32) b -= 1;
    var raw = xml.slice(a, b);
    return { start: a, end: b, raw: raw, value: decodeXml(raw) };
  }

  function applyOps(xml, ops) {
    var ordered = ops.slice().sort(function (a, b) {
      return b.start - a.start;
    });
    var out = xml;
    var cursor = xml.length;
    for (var i = 0; i < ordered.length; i += 1) {
      var op = ordered[i];
      if (op.start < 0 || op.end < op.start || op.end > cursor) {
        return { ok: false, error: "overlap" };
      }
      out = out.slice(0, op.start) + op.text + out.slice(op.end);
      cursor = op.start;
    }
    return { ok: true, xml: out };
  }

  function directLeaves(xml) {
    var leaves = [];
    var rootName = "";
    var result = walk(xml, {
      onEnd: function (el) {
        if (el.names.length === 1) rootName = el.name;
        if (el.names.length === 2 && el.childCount === 0 && !el.selfClosing) {
          var span = leafSpan(xml, el.innerStart, el.innerEnd);
          leaves.push({ name: el.name, start: span.start, end: span.end, raw: span.raw, value: span.value });
        }
      }
    });
    if (!result.ok) return result;
    return { ok: true, rootName: rootName, leaves: leaves };
  }

  function replaceDirectLeaves(fragment, updates) {
    var parsed = directLeaves(fragment);
    if (!parsed.ok) return parsed;
    var byName = {};
    parsed.leaves.forEach(function (leaf) {
      if (!Object.prototype.hasOwnProperty.call(byName, leaf.name)) byName[leaf.name] = leaf;
    });
    var ops = [];
    for (var key in updates) {
      if (!Object.prototype.hasOwnProperty.call(updates, key)) continue;
      var leaf = byName[key];
      if (!leaf) return { ok: false, error: "missing-leaf", leaf: key };
      var next = String(updates[key]);
      if (leaf.value === next) continue;
      ops.push({ start: leaf.start, end: leaf.end, text: escapeXml(next) });
    }
    if (!ops.length) return { ok: true, xml: fragment };
    return applyOps(fragment, ops);
  }

  root.SV.decodeXml = decodeXml;
  root.SV.escapeXml = escapeXml;
  root.SV.walk = walk;
  root.SV.leafSpan = leafSpan;
  root.SV.applyOps = applyOps;
  root.SV.localAttr = localAttr;
  root.SV.directLeaves = directLeaves;
  root.SV.replaceDirectLeaves = replaceDirectLeaves;
})(typeof globalThis !== "undefined" ? globalThis : this);
