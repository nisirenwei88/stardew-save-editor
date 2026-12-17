/* 星露谷存档读取与按偏移写回。不重排、不格式化未改动的 XML。 */
(function (root) {
  "use strict";
  var SV = root.SV;
  var TEXT = new TextDecoder("utf-8");
  var TEXT16 = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-16le") : null;

  var FIELDS = [
    { key: "name", type: "string", label: "角色名字", max: 64 },
    { key: "farmName", type: "string", label: "农场名称", max: 64 },
    { key: "favoriteThing", type: "string", label: "最爱的东西", max: 64, optional: true },
    { key: "money", type: "int", label: "金钱", min: 0, max: 99999999 },
    { key: "totalMoneyEarned", type: "int", label: "累计收入", min: 0, max: 2000000000, optional: true },
    { key: "qiGems", type: "int", label: "齐钻", min: 0, max: 9999999, optional: true },
    { key: "clubCoins", type: "int", label: "俱乐部币", min: 0, max: 9999999, optional: true },
    { key: "health", type: "int", label: "当前生命", min: 0, max: 9999, optional: true },
    { key: "maxHealth", type: "int", label: "生命上限", min: 1, max: 9999, optional: true },
    { key: "stamina", type: "int", label: "当前体力", min: 0, max: 9999, optional: true },
    { key: "maxStamina", type: "int", label: "体力上限", min: 0, max: 9999, optional: true }
  ];

  var SKILLS = [
    { key: "farming", level: "farmingLevel", label: "耕种" },
    { key: "fishing", level: "fishingLevel", label: "钓鱼" },
    { key: "foraging", level: "foragingLevel", label: "采集" },
    { key: "mining", level: "miningLevel", label: "采矿" },
    { key: "combat", level: "combatLevel", label: "战斗" },
    { key: "luck", level: "luckLevel", label: "幸运", hint: "这项通常保持 0。" }
  ];

  var XP_LEVELS = [100, 380, 770, 1300, 2150, 3300, 4800, 6900, 10000, 15000];

  var OBJECT_SKELETON =
    '<Item xsi:type="Object"><isLostItem>false</isLostItem><category>-16</category><hasBeenInInventory>true</hasBeenInInventory><name>Fiber</name><parentSheetIndex>771</parentSheetIndex><itemId>771</itemId><specialItem>false</specialItem><isRecipe>false</isRecipe><quality>0</quality><stack>1</stack><SpecialVariable>0</SpecialVariable><tileLocation><X>0</X><Y>0</Y></tileLocation><owner>0</owner><type>Basic</type><canBeSetDown>true</canBeSetDown><canBeGrabbed>true</canBeGrabbed><isSpawnedObject>false</isSpawnedObject><questItem>false</questItem><isOn>true</isOn><fragility>0</fragility><price>1</price><edibility>-300</edibility><bigCraftable>false</bigCraftable><setOutdoors>false</setOutdoors><setIndoors>false</setIndoors><readyForHarvest>false</readyForHarvest><showNextIndex>false</showNextIndex><flipped>false</flipped><isLamp>false</isLamp><minutesUntilReady>0</minutesUntilReady><boundingBox><X>0</X><Y>0</Y><Width>0</Width><Height>0</Height><Location><X>0</X><Y>0</Y></Location><Size><X>0</X><Y>0</Y></Size></boundingBox><scale><X>0</X><Y>0</Y></scale><uses>0</uses><destroyOvernight>false</destroyOvernight></Item>';

  var NIL_FALLBACK = '<Item xsi:nil="true" />';

  var TOOL_XSI = {
    Axe: 1, Hoe: 1, Pickaxe: 1, WateringCan: 1, FishingRod: 1, Pan: 1,
    MilkPail: 1, Shears: 1, Wand: 1, MeleeWeapon: 1, Slingshot: 1, GenericTool: 1
  };

  function levelFromXp(xp) {
    var level = 0;
    for (var i = 0; i < XP_LEVELS.length; i += 1) {
      if (xp >= XP_LEVELS[i]) level = i + 1;
    }
    return level;
  }

  function seasonLabel(value) {
    var map = {
      spring: "春天",
      summer: "夏天",
      fall: "秋天",
      winter: "冬天",
      "0": "春天",
      "1": "夏天",
      "2": "秋天",
      "3": "冬天"
    };
    return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value;
  }

  function farmLabel(value) {
    var map = {
      "0": "标准农场",
      "1": "河流地农场",
      "2": "森林农场",
      "3": "山顶农场",
      "4": "荒野农场",
      "5": "四角农场",
      "6": "海滩农场",
      "7": "草甸农场"
    };
    return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value;
  }

  function catalogIndex() {
    if (SV._catalogIndex) return SV._catalogIndex;
    var byKey = new Map();
    var byName = new Map();
    (SV.CATALOG || []).forEach(function (item) {
      byKey.set(item.k + ":" + item.id, item);
      var nk = item.name.toLowerCase();
      if (!byName.has(nk)) byName.set(nk, []);
      byName.get(nk).push(item);
    });
    SV._catalogIndex = { byKey: byKey, byName: byName };
    return SV._catalogIndex;
  }

  function lookupItem(slot) {
    var index = catalogIndex();
    var keys = [];
    if (slot.xsi === "Object" && slot.big === "true") keys.push("bc:" + slot.itemId);
    if (slot.xsi === "Object" || slot.xsi === "Ring") keys.push("o:" + slot.itemId);
    if (slot.xsi === "Furniture") keys.push("furniture:" + slot.itemId);
    if (slot.xsi === "Hat") keys.push("hat:" + slot.itemId);
    if (slot.xsi === "Boots") keys.push("boots:" + slot.itemId);
    if (slot.xsi === "Clothing") {
      keys.push("shirt:" + slot.itemId);
      keys.push("pants:" + slot.itemId);
    }
    if (slot.xsi === "MeleeWeapon" || slot.xsi === "Slingshot") keys.push("weapon:" + slot.itemId);
    if (TOOL_XSI[slot.xsi] && slot.xsi !== "MeleeWeapon" && slot.xsi !== "Slingshot") {
      keys.push("tool:" + slot.itemId);
    }
    var i;
    for (i = 0; i < keys.length; i += 1) {
      if (index.byKey.has(keys[i])) return index.byKey.get(keys[i]);
    }
    if (slot.name) {
      var hits = index.byName.get(String(slot.name).toLowerCase()) || [];
      if (hits.length === 1) return hits[0];
      for (i = 0; i < hits.length; i += 1) {
        if (slot.xsi === "Furniture" && hits[i].k === "furniture") return hits[i];
        if ((slot.xsi === "MeleeWeapon" || slot.xsi === "Slingshot") && hits[i].k === "weapon") return hits[i];
        if (TOOL_XSI[slot.xsi] && hits[i].k === "tool") return hits[i];
        if ((slot.xsi === "Object" || slot.xsi === "Ring") && hits[i].k === "o") return hits[i];
      }
    }
    return null;
  }

  function displayName(slot) {
    if (slot.nil) return "空格";
    var found = lookupItem(slot);
    return found ? found.zh : "未收录物品";
  }

  function isCharContext(names) {
    if (names[0] === "Farmer" && names.length >= 1 && names[1] !== "items") return names.length === 1 || names[1] !== "farmhands";
    if (names[0] === "SaveGame" && names[1] === "player") return true;
    if (names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer") return true;
    return false;
  }

  function charKey(names) {
    if (names[0] === "Farmer") return "host";
    if (names[1] === "player") return "host";
    return "hand";
  }

  function inInventory(names) {
    if (names[0] === "SaveGame" && names[1] === "player" && names[2] === "items") return "host";
    if (names[0] === "Farmer" && names[1] === "items") return "host";
    if (names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer" && names[3] === "items") return "hand";
    return "";
  }

  function parseXml(xml) {
    var chars = { host: emptyChar() };
    var rootName = "";
    var rootLeaves = {};
    var currentItem = null;
    var seenObjectTemplate = "";
    var topNames = [];

    function emptyChar() {
      return { leaves: {}, xp: [], levels: {}, slots: [], nilRaw: "" };
    }

    function ensure(key) {
      if (!chars[key]) chars[key] = emptyChar();
      return chars[key];
    }

    function itemsOwner(names) {
      if (names.length === 3 && names[0] === "SaveGame" && names[1] === "player" && names[2] === "items") return "host";
      if (names.length === 2 && names[0] === "Farmer" && names[1] === "items") return "host";
      return "";
    }

    function slotOwner(names) {
      if (names.length === 4 && names[0] === "SaveGame" && names[1] === "player" && names[2] === "items" && names[3] === "Item") return "host";
      if (names.length === 3 && names[0] === "Farmer" && names[1] === "items" && names[2] === "Item") return "host";
      if (names.length === 5 && names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer" && names[3] === "items" && names[4] === "Item") return "hand";
      return "";
    }

    function slotLeafOwner(names) {
      if (names.length === 5 && names[0] === "SaveGame" && names[1] === "player" && names[2] === "items" && names[3] === "Item") return "host";
      if (names.length === 4 && names[0] === "Farmer" && names[1] === "items" && names[2] === "Item") return "host";
      if (names.length === 6 && names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer" && names[3] === "items" && names[4] === "Item") return "hand";
      return "";
    }

    function xpOwner(names) {
      if (names.length === 4 && names[0] === "SaveGame" && names[1] === "player" && names[2] === "experiencePoints" && names[3] === "int") return "host";
      if (names.length === 3 && names[0] === "Farmer" && names[1] === "experiencePoints" && names[2] === "int") return "host";
      if (names.length === 5 && names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer" && names[3] === "experiencePoints" && names[4] === "int") return "hand";
      return "";
    }

    function charLeafOwner(names) {
      if (names.length === 3 && names[0] === "SaveGame" && names[1] === "player") return "host";
      if (names.length === 2 && names[0] === "Farmer") return "host";
      if (names.length === 4 && names[0] === "SaveGame" && names[1] === "farmhands" && names[2] === "Farmer") return "hand";
      return "";
    }

    var walked = SV.walk(xml, {
      wantAttrs: function (names) {
        return names[names.length - 1] === "Item" || names.length === 1;
      },
      onEnd: function (el) {
        if (el.names.length === 1) rootName = el.name;
        if (el.names.length === 2) topNames.push(el.name);
        var itemsWho = itemsOwner(el.names);
        if (itemsWho && el.name === "items") {
          var bucketItems = ensure(itemsWho);
          if (bucketItems.itemsInnerEnd == null) {
            bucketItems.itemsStart = el.start;
            bucketItems.itemsEnd = el.end;
            bucketItems.itemsInnerStart = el.innerStart;
            bucketItems.itemsInnerEnd = el.innerEnd;
            bucketItems.itemsSelfClosing = el.selfClosing;
          }
        }
        if (el.childCount === 0 && !el.selfClosing && el.names.length === 2 && el.names[0] === "SaveGame") {
          rootLeaves[el.name] = SV.leafSpan(xml, el.innerStart, el.innerEnd);
        }
        var leafOwner = slotLeafOwner(el.names);
        if (leafOwner && el.childCount === 0 && !el.selfClosing) {
          if (!currentItem) currentItem = { leaves: {} };
          if (!currentItem.leaves[el.name]) {
            currentItem.leaves[el.name] = SV.leafSpan(xml, el.innerStart, el.innerEnd);
          }
          return;
        }
        var owner = slotOwner(el.names);
        if (owner && el.name === "Item") {
          var nil = SV.localAttr(el.attrs || {}, "nil");
          var slot = {
            nil: String(nil).toLowerCase() === "true",
            xsi: SV.localAttr(el.attrs || {}, "type") || "",
            start: el.start,
            end: el.end,
            leaves: currentItem ? currentItem.leaves : {},
            raw: xml.slice(el.start, el.end)
          };
          if (slot.nil && !ensure(owner).nilRaw) ensure(owner).nilRaw = slot.raw;
          fillSlot(slot, xml);
          if (!slot.nil && slot.xsi === "Object" && slot.big !== "true" && owner === "host" && !seenObjectTemplate) {
            seenObjectTemplate = slot.raw;
          }
          ensure(owner).slots.push(slot);
          currentItem = null;
          return;
        }
        var xpWho = xpOwner(el.names);
        if (xpWho && el.childCount === 0 && !el.selfClosing) {
          ensure(xpWho).xp.push(SV.leafSpan(xml, el.innerStart, el.innerEnd));
          return;
        }
        var who = charLeafOwner(el.names);
        if (who && el.childCount === 0 && !el.selfClosing) {
          var bucket = ensure(who);
          if (!bucket.leaves[el.name]) bucket.leaves[el.name] = SV.leafSpan(xml, el.innerStart, el.innerEnd);
        }
      }
    });
    if (!walked.ok) return { ok: false, error: "malformed" };
    if (rootName !== "SaveGame" && rootName !== "Farmer") return { ok: false, error: "not-save" };
    var host = chars.host;
    if (rootName === "SaveGame" && !host) return { ok: false, error: "no-player" };
    if (!host.leaves.name && !host.leaves.money && !host.leaves.farmName && !host.xp.length) {
      return { ok: false, error: "not-save" };
    }
    host.objectTemplate = seenObjectTemplate;
    return {
      ok: true,
      rootName: rootName,
      role: rootName === "SaveGame" ? "main" : "info",
      chars: chars,
      rootLeaves: rootLeaves,
      topNames: topNames,
      xml: xml
    };
  }

  function fillSlot(slot, xml) {
    var leaves = slot.leaves || {};
    function val(name) {
      return leaves[name] ? leaves[name].value : "";
    }
    slot.itemId = val("itemId");
    slot.name = val("name");
    slot.big = val("bigCraftable");
    slot.stackLeaf = leaves.stack || null;
    slot.qualityLeaf = leaves.quality || null;
    slot.stack = slot.stackLeaf ? slot.stackLeaf.value : slot.nil ? "" : "1";
    slot.quality = slot.qualityLeaf ? slot.qualityLeaf.value : "";
    slot.category = val("category");
    slot.zh = displayName(slot);
    slot.catalog = lookupItem(slot);
    slot.max = slot.catalog ? slot.catalog.max : slot.xsi === "Object" ? 999 : 1;
    slot.qualityOk = supportsQuality(slot);
  }

  var QUALITY_CATS = {
    "-4": 1, "-5": 1, "-6": 1, "-7": 1, "-17": 1, "-18": 1,
    "-23": 1, "-26": 1, "-75": 1, "-79": 1, "-80": 1, "-81": 1
  };
  var QUALITY_VALUES = { "0": 1, "1": 1, "2": 1, "4": 1 };

  function supportsQuality(slot) {
    if (!slot || slot.nil) return false;
    if (slot.xsi !== "Object") return false;
    if (slot.big === "true") return false;
    var cat = slot.catalog ? String(slot.catalog.cat) : String(slot.category || "");
    var id = slot.catalog ? String(slot.catalog.id) : String(slot.itemId || "");
    if (id === "92" || id === "771" || id === "889") return false;
    if (slot.catalog && slot.catalog.type === "Litter") return false;
    if (QUALITY_CATS[cat]) return true;
    if (cat === "0" && slot.catalog && slot.catalog.type === "Fish") return true;
    if (id === "107") return true;
    return false;
  }

  function catalogSupportsQuality(item) {
    if (!item || item.k !== "o") return false;
    return supportsQuality({ nil: false, xsi: "Object", big: "false", catalog: item, itemId: item.id, category: String(item.cat) });
  }

  function detectBuffer(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length > 80 * 1024 * 1024) return { ok: false, error: "too-large" };
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return { ok: false, error: "gzip" };
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) {
      return { ok: false, error: "zip" };
    }
    var encoding = "utf-8";
    var bom = false;
    var offset = 0;
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      encoding = "utf-16le";
      bom = true;
      offset = 2;
    } else if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      bom = true;
      offset = 3;
    }
    var xml;
    try {
      if (encoding === "utf-16le") {
        if (!TEXT16) return { ok: false, error: "encoding" };
        xml = TEXT16.decode(bytes.subarray(offset));
      } else {
        xml = TEXT.decode(bytes.subarray(offset));
      }
    } catch (e) {
      return { ok: false, error: "encoding" };
    }
    if (!xml.trim()) return { ok: false, error: "empty" };
    var sample = xml.slice(0, 400);
    if (sample.indexOf("<") < 0) return { ok: false, error: "not-xml" };
    return { ok: true, xml: xml, bom: bom, encoding: encoding, bytes: bytes };
  }

  function buildSummary(doc) {
    var host = doc.chars.host;
    var leaves = host.leaves;
    var root = doc.rootLeaves;
    function pick(map, key) {
      return map[key] ? map[key].value : "";
    }
    var season = doc.role === "main" ? pick(root, "currentSeason") : pick(leaves, "seasonForSaveGame");
    var day = doc.role === "main" ? pick(root, "dayOfMonth") : pick(leaves, "dayOfMonthForSaveGame");
    var year = doc.role === "main" ? pick(root, "year") : pick(leaves, "yearForSaveGame");
    var which = pick(root, "whichFarm");
    var version = pick(root, "gameVersion") || pick(leaves, "gameVersion");
    var saveId = pick(root, "uniqueIDForThisGame");
    var play = pick(leaves, "millisecondsPlayed") || pick(root, "millisecondsPlayed");
    return {
      name: pick(leaves, "name"),
      farmName: pick(leaves, "farmName"),
      money: pick(leaves, "money"),
      favoriteThing: pick(leaves, "favoriteThing"),
      season: season,
      seasonLabel: season ? seasonLabel(season) : "",
      day: day,
      year: year,
      whichFarm: which,
      whichFarmLabel: which ? farmLabel(which) : "",
      gameVersion: version,
      saveId: saveId,
      playMs: play
    };
  }

  function parseBuffer(buffer, filename) {
    var detected = detectBuffer(buffer);
    if (!detected.ok) return detected;
    var parsed = parseXml(detected.xml);
    if (!parsed.ok) return parsed;
    parsed.filename = filename || (parsed.role === "main" ? "存档" : "SaveGameInfo");
    parsed.bom = detected.bom;
    parsed.encoding = detected.encoding;
    parsed.summary = buildSummary(parsed);
    parsed.fields = FIELDS.filter(function (field) {
      return !field.optional || parsed.chars.host.leaves[field.key];
    });
    return parsed;
  }

  function buildInsertedItem(doc, spec, qty, quality) {
    var template = doc.chars.host.objectTemplate || OBJECT_SKELETON;
    if (spec.k === "o" || spec.k === "bc") {
      var sprite = spec.sprite != null ? spec.sprite : (String(spec.id).match(/^\d+$/) ? Number(spec.id) : 0);
      return SV.replaceDirectLeaves(template, {
        category: String(spec.k === "bc" ? -9 : spec.cat),
        name: spec.name,
        parentSheetIndex: String(sprite),
        itemId: spec.id,
        quality: String(quality || 0),
        stack: String(qty),
        price: String(spec.price || 0),
        edibility: String(spec.ed == null ? -300 : spec.ed),
        type: spec.k === "bc" ? "Crafting" : (spec.type || "Basic"),
        bigCraftable: spec.k === "bc" ? "true" : "false"
      });
    }
    return { ok: false, error: "unsupported-kind" };
  }

  function strictInt(value, min, max) {
    if (typeof value !== "string" || !/^-?\d+$/.test(value)) return null;
    var number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) return null;
    return number;
  }


  function renderSlotXml(doc, slot) {
    var host = doc.chars.host;
    if (slot.mode === "add") {
      if (!slot.addSpec || !slot.addSpec.item) return { ok: false, error: "unsupported-kind" };
      var addQty = strictInt(String(slot.addSpec.qty), 1, slot.addSpec.item.max || 1);
      if (addQty == null) return { ok: false, error: "bad-stack", label: slot.addSpec.item.zh };
      var quality = String(slot.addSpec.quality == null ? 0 : slot.addSpec.quality);
      if (!QUALITY_VALUES[quality]) return { ok: false, error: "bad-quality", label: slot.addSpec.item.zh };
      if (quality !== "0" && !catalogSupportsQuality(slot.addSpec.item)) {
        return { ok: false, error: "bad-quality", label: slot.addSpec.item.zh };
      }
      var built = buildInsertedItem(doc, slot.addSpec.item, addQty, quality);
      if (!built.ok) return built;
      return { ok: true, xml: built.xml };
    }
    if (slot.mode === "clear" || slot.nil) {
      return { ok: true, xml: slot.nil ? (slot.raw || host.nilRaw || NIL_FALLBACK) : (host.nilRaw || NIL_FALLBACK) };
    }
    var xml = slot.raw;
    var ops = [];
    if (slot.stackLeaf && slot.stack !== slot.stackLeaf.value) {
      var stackMax = slot.max || 999;
      var stack = strictInt(String(slot.stack), 1, stackMax);
      if (stack == null) return { ok: false, error: "bad-stack", label: slot.zh };
      ops.push({
        start: slot.stackLeaf.start - slot.start,
        end: slot.stackLeaf.end - slot.start,
        text: String(stack)
      });
    }
    if (slot.qualityLeaf && String(slot.quality) !== String(slot.qualityLeaf.value)) {
      if (!slot.qualityOk) return { ok: false, error: "bad-quality", label: slot.zh };
      if (!QUALITY_VALUES[String(slot.quality)]) return { ok: false, error: "bad-quality", label: slot.zh };
      ops.push({
        start: slot.qualityLeaf.start - slot.start,
        end: slot.qualityLeaf.end - slot.start,
        text: String(slot.quality)
      });
    }
    if (!ops.length) return { ok: true, xml: xml };
    var applied = SV.applyOps(xml, ops);
    if (!applied.ok) return applied;
    return { ok: true, xml: applied.xml };
  }

  function rebuildInventory(doc, draft, rendered) {
    var host = doc.chars.host;
    var xml = doc.xml;
    var originals = host.slots;
    var prefix = "";
    var suffix = "";
    var sep = "";
    if (originals.length) {
      prefix = xml.slice(host.itemsInnerStart, originals[0].start);
      suffix = xml.slice(originals[originals.length - 1].end, host.itemsInnerEnd);
      if (originals.length > 1) sep = xml.slice(originals[0].end, originals[1].start);
    } else {
      prefix = xml.slice(host.itemsInnerStart, host.itemsInnerEnd);
    }
    return { ok: true, xml: prefix + rendered.join(sep) + suffix };
  }

  function emptySlot(doc, originIndex) {
    var raw = doc.chars.host.nilRaw || NIL_FALLBACK;
    return {
      nil: true,
      xsi: "",
      itemId: "",
      name: "",
      zh: "空格",
      big: "",
      max: 1,
      start: -1,
      end: -1,
      raw: raw,
      stackLeaf: null,
      qualityLeaf: null,
      stack: "",
      quality: "",
      mode: "keep",
      addSpec: null,
      catalog: null,
      category: "",
      qualityOk: false,
      originIndex: originIndex,
      appended: true
    };
  }

  function slotIsEmpty(slot) {
    if (!slot) return true;
    if (slot.mode === "add") return false;
    if (slot.mode === "clear") return true;
    return !!slot.nil;
  }

  function resizeDraft(doc, draft, target) {
    target = Number(target);
    var current = draft.slots.length;
    if ([12, 24, 36].indexOf(target) < 0) return { ok: false, error: "bad-expand" };
    if (target === current) return { ok: true, changed: false };
    if (!doc.chars.host.leaves.maxItems) return { ok: false, error: "no-max-items" };
    if (doc.chars.host.itemsInnerStart == null || doc.chars.host.itemsSelfClosing) return { ok: false, error: "no-inventory" };
    if (target < current) {
      for (var i = target; i < current; i += 1) {
        if (!slotIsEmpty(draft.slots[i])) return { ok: false, error: "shrink-occupied", from: target + 1 };
      }
      draft.slots.length = target;
      return { ok: true, changed: true, shrunk: true };
    }
    while (draft.slots.length < target) {
      draft.slots.push(emptySlot(doc, draft.slots.length));
    }
    return { ok: true, changed: true, shrunk: false };
  }

  function expandDraft(doc, draft, target) {
    target = Number(target);
    var current = draft.slots.length;
    if (target !== 24 && target !== 36) return { ok: false, error: "bad-expand" };
    if (target <= current) return { ok: false, error: "shrink" };
    if (!doc.chars.host.leaves.maxItems) return { ok: false, error: "no-max-items" };
    if (doc.chars.host.itemsInnerStart == null || doc.chars.host.itemsSelfClosing) return { ok: false, error: "no-inventory" };
    while (draft.slots.length < target) {
      draft.slots.push(emptySlot(doc, draft.slots.length));
    }
    return { ok: true };
  }

  function moveSlot(draft, from, to) {
    if (from === to) return { ok: true, swapped: false };
    if (from < 0 || to < 0 || from >= draft.slots.length || to >= draft.slots.length) {
      return { ok: false, error: "bad-move" };
    }
    var a = draft.slots[from];
    var b = draft.slots[to];
    draft.slots[to] = a;
    draft.slots[from] = b;
    return { ok: true, swapped: !(b.nil || b.mode === "clear") && b.mode !== "add" };
  }

  function exportDocument(doc, draft) {
    var ops = [];
    var host = doc.chars.host;
    var i;
    for (i = 0; i < draft.fields.length; i += 1) {
      var field = draft.fields[i];
      var leaf = host.leaves[field.key];
      if (!leaf) continue;
      if (field.value === leaf.value) continue;
      if (field.type === "int") {
        var parsed = strictInt(field.value, field.min, field.max);
        if (parsed == null) return { ok: false, error: "bad-field", label: field.label };
        ops.push({ start: leaf.start, end: leaf.end, text: String(parsed) });
      } else {
        if (!field.value.trim()) return { ok: false, error: "bad-field", label: field.label };
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(field.value)) {
          return { ok: false, error: "bad-field", label: field.label };
        }
        ops.push({ start: leaf.start, end: leaf.end, text: SV.escapeXml(field.value) });
      }
    }
    for (i = 0; i < draft.skills.length; i += 1) {
      var skill = draft.skills[i];
      if (!skill.xpLeaf) continue;
      if (skill.xp !== skill.xpLeaf.value) {
        var xp = strictInt(skill.xp, 0, 99999999);
        if (xp == null) return { ok: false, error: "bad-field", label: skill.label };
        ops.push({ start: skill.xpLeaf.start, end: skill.xpLeaf.end, text: String(xp) });
      }
      if (skill.levelLeaf && skill.level !== skill.levelLeaf.value) {
        var level = strictInt(skill.level, 0, 10);
        if (level == null) return { ok: false, error: "bad-field", label: skill.label };
        ops.push({ start: skill.levelLeaf.start, end: skill.levelLeaf.end, text: String(level) });
      }
    }
    var rendered = [];
    for (i = 0; i < draft.slots.length; i += 1) {
      var one = renderSlotXml(doc, draft.slots[i]);
      if (!one.ok) return one;
      rendered.push(one.xml);
    }
    var originalCount = host.slots.length;
    var layoutChanged = draft.slots.length !== originalCount;
    if (!layoutChanged) {
      for (i = 0; i < draft.slots.length; i += 1) {
        if (draft.slots[i].originIndex !== i) layoutChanged = true;
      }
    }
    if (!layoutChanged) {
      for (i = 0; i < draft.slots.length; i += 1) {
        var slot = draft.slots[i];
        var original = host.slots[i];
        if (!original) continue;
        if (rendered[i] !== original.raw) {
          ops.push({ start: original.start, end: original.end, text: rendered[i] });
        }
      }
    } else {
      if (host.itemsInnerStart == null || host.itemsSelfClosing) {
        return { ok: false, error: "no-inventory" };
      }
      var rebuilt = rebuildInventory(doc, draft, rendered);
      if (!rebuilt.ok) return rebuilt;
      ops.push({ start: host.itemsInnerStart, end: host.itemsInnerEnd, text: rebuilt.xml });
    }
    if (draft.slots.length !== originalCount) {
      var maxLeaf = host.leaves.maxItems;
      if (!maxLeaf) return { ok: false, error: "no-max-items" };
      if ([12, 24, 36].indexOf(draft.slots.length) < 0) return { ok: false, error: "bad-expand" };
      ops.push({ start: maxLeaf.start, end: maxLeaf.end, text: String(draft.slots.length) });
    }

    var applied = SV.applyOps(doc.xml, ops);
    if (!applied.ok) return applied;
    return { ok: true, xml: applied.xml, changes: ops.length };
  }

  function encodeDocument(doc, xml) {
    var body;
    if (doc.encoding === "utf-16le") {
      var units = new Uint8Array(xml.length * 2);
      for (var i = 0; i < xml.length; i += 1) {
        var code = xml.charCodeAt(i);
        units[i * 2] = code & 255;
        units[i * 2 + 1] = code >> 8;
      }
      body = units;
    } else {
      body = new TextEncoder().encode(xml);
    }
    if (!doc.bom) return body;
    if (doc.encoding === "utf-16le") {
      var out16 = new Uint8Array(2 + body.length);
      out16[0] = 0xff;
      out16[1] = 0xfe;
      out16.set(body, 2);
      return out16;
    }
    var out = new Uint8Array(3 + body.length);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  function makeDraft(doc) {
    var host = doc.chars.host;
    var draft = {
      fields: doc.fields.map(function (field) {
        var leaf = host.leaves[field.key];
        return {
          key: field.key,
          type: field.type,
          label: field.label,
          min: field.min,
          max: field.max,
          value: leaf ? leaf.value : ""
        };
      }),
      skills: SKILLS.map(function (skill, index) {
        var xpLeaf = host.xp[index] || null;
        var levelLeaf = host.leaves[skill.level] || null;
        var xpValue = xpLeaf ? xpLeaf.value : "";
        var derived = xpValue && /^-?\d+$/.test(xpValue) ? String(levelFromXp(Number(xpValue))) : "";
        return {
          key: skill.key,
          label: skill.label,
          hint: skill.hint || "",
          xpLeaf: xpLeaf,
          levelLeaf: levelLeaf,
          xp: xpValue,
          level: levelLeaf ? levelLeaf.value : derived
        };
      }).filter(function (skill) {
        return skill.xpLeaf;
      }),
      slots: host.slots.map(function (slot) {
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
          mode: "keep",
          addSpec: null,
          catalog: slot.catalog,
          category: slot.category,
          qualityOk: slot.qualityOk,
          raw: slot.raw,
          originIndex: 0,
          appended: false
        };
      })
    };
    return finishDraft(draft);
  }

  function finishDraft(draft) {
    draft.slots.forEach(function (slot, index) { slot.originIndex = index; });
    return draft;
  }

  SV.FIELDS = FIELDS;
  SV.SKILLS = SKILLS;
  SV.levelFromXp = levelFromXp;
  SV.seasonLabel = seasonLabel;
  SV.farmLabel = farmLabel;
  SV.parseBuffer = parseBuffer;
  SV.parseXml = parseXml;
  SV.exportDocument = exportDocument;
  SV.encodeDocument = encodeDocument;
  SV.makeDraft = makeDraft;
  SV.lookupItem = lookupItem;
  SV.displayName = displayName;
  SV.catalogIndex = catalogIndex;
  SV.buildInsertedItem = buildInsertedItem;
  SV.expandDraft = expandDraft;
  SV.resizeDraft = resizeDraft;
  SV.moveSlot = moveSlot;
  SV.catalogSupportsQuality = catalogSupportsQuality;
  SV.supportsQuality = supportsQuality;
})(typeof globalThis !== "undefined" ? globalThis : this);
