const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");
const puppeteer = require("puppeteer-core");

const root = path.resolve(__dirname, "..");
const mainSrc = process.argv[2];
const infoSrc = process.argv[3];
const pageUrl = process.argv[4] || "http://127.0.0.1:8765/index.html";
const shots = process.env.SHOTS || "/workspace/stardew-shots";
const work = "/tmp/stardew-e2e/copies";
const outDir = "/tmp/stardew-e2e/out";
const chrome = process.env.CHROME || "/usr/bin/google-chrome";

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function loadSv() {
  ["js/xml.js", "js/catalog.js", "js/model.js"].forEach(function (file) {
    vm.runInThisContext(fs.readFileSync(path.join(root, file), "utf8"), { filename: file });
  });
  return globalThis.SV;
}

async function setValue(page, selector, value) {
  await page.$eval(selector, function (el, next) {
    el.value = next;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function shot(page, name, selector) {
  if (selector) {
    await page.$eval(selector, function (el) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    });
    await new Promise(function (resolve) { setTimeout(resolve, 150); });
  }
  const file = path.join(shots, name);
  await page.screenshot({ path: file });
  console.log("shot", file);
}

function waitForDownload(dir, timeout) {
  const start = Date.now();
  return new Promise(function (resolve, reject) {
    function tick() {
      const names = fs.readdirSync(dir).filter(function (name) {
        return !name.endsWith(".crdownload") && !name.endsWith(".tmp");
      });
      if (names.length) return resolve(path.join(dir, names[0]));
      if (Date.now() - start > timeout) {
        return reject(new Error("下载没有出现：" + fs.readdirSync(dir).join(",")));
      }
      setTimeout(tick, 200);
    }
    tick();
  });
}


async function selectSlot(page, index) {
  await page.click('#bag-grid .bag-cell[data-index="' + index + '"]');
  await page.waitForFunction(function (i) {
    var d = document.getElementById("slot-detail");
    return d && d.getAttribute("data-detail-index") === String(i);
  }, {}, index);
}

async function slotStack(page, index) {
  await selectSlot(page, index);
  return page.$eval('[data-slot="' + index + '"][data-part="stack"]', function (el) { return el.value; });
}

async function gridInfo(page) {
  return page.evaluate(function () {
    var cells = Array.prototype.slice.call(document.querySelectorAll("#bag-grid .bag-cell"));
    var tops = [];
    cells.forEach(function (c) {
      var t = Math.round(c.getBoundingClientRect().top);
      if (!tops.some(function (x) { return Math.abs(x - t) < 3; })) tops.push(t);
    });
    var grid = document.getElementById("bag-grid");
    var sprites = cells.filter(function (c) { return c.getAttribute("data-empty") === "0"; }).map(function (c) {
      var s = c.querySelector(".sprite");
      if (!s) return { index: c.getAttribute("data-index"), ok: false };
      var cs = getComputedStyle(s);
      return { index: c.getAttribute("data-index"), ok: cs.backgroundImage.indexOf("items.png") >= 0 && !s.hasAttribute("data-fallback"), pos: cs.backgroundPosition };
    });
    var img = new Image();
    return new Promise(function (resolve) {
      img.onload = function () { done(img.naturalWidth > 0); };
      img.onerror = function () { done(false); };
      img.src = "img/items.png";
      function done(loaded) {
        resolve({
          count: cells.length,
          cols: grid.getAttribute("data-cols"),
          rowCount: tops.length,
          domOrder: cells.map(function (c) { return Number(c.getAttribute("data-index")); }),
          visualOrder: cells.slice().sort(function (a, b) {
            var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            if (Math.abs(ra.top - rb.top) > 3) return ra.top - rb.top;
            return ra.left - rb.left;
          }).map(function (c) { return Number(c.getAttribute("data-index")); }),
          names: cells.map(function (c) { return c.querySelector("h3").textContent; }),
          ids: cells.map(function (c) { var n = c.querySelector(".bag-id"); return n ? n.textContent : ""; }),
          sprites: sprites,
          atlasLoaded: loaded,
          scrollable: (function () { var b = document.querySelector(".bag-scroll"); return b.scrollWidth > b.clientWidth; })()
        });
      }
    });
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async function () {
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(shots, { recursive: true });
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const mainCopy = path.join(work, path.basename(mainSrc));
  const infoCopy = path.join(work, path.basename(infoSrc));
  fs.copyFileSync(mainSrc, mainCopy);
  fs.copyFileSync(infoSrc, infoCopy);
  const before = { main: sha256(mainSrc), info: sha256(infoSrc) };
  const bad = path.join(work, "not-a-save.txt");
  fs.writeFileSync(bad, "this is not a stardew save");

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    protocolTimeout: 180000,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--allow-file-access-from-files",
      "--font-render-hinting=none"
    ]
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  page.on("pageerror", function (err) { console.log("PAGEERROR", String(err)); });
  page.on("console", function (msg) {
    if (msg.type() === "error") console.log("CONSOLE", msg.text());
  });
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });

  await page.goto(pageUrl, { waitUntil: "networkidle0" });
  const title = await page.$eval("h1", function (el) { return el.textContent; });
  assert(title === "星露谷物语存档编辑器", "首页标题不对：" + title);
  const catalogCount = await page.evaluate(function () {
    return window.SV && window.SV.CATALOG ? window.SV.CATALOG.length : 0;
  });
  assert(catalogCount > 2000, "物品目录没有加载：" + catalogCount);
  await shot(page, "e2e-01-home.png");

  const input = await page.$("#file-input");
  await input.uploadFile(bad);
  await page.waitForSelector("#file-error:not(.hidden)");
  const badText = await page.$eval("#file-error", function (el) { return el.textContent; });
  assert(badText.indexOf("不是存档原文") >= 0, "错误提示不对：" + badText);
  await shot(page, "e2e-02-bad-file.png", "#file-error");

  await input.uploadFile(mainCopy, infoCopy);
  await page.waitForSelector("#field-money", { timeout: 120000 });
  const opened = await page.evaluate(function () {
    function fact(label) {
      var nodes = document.querySelectorAll(".fact");
      for (var i = 0; i < nodes.length; i += 1) {
        if (nodes[i].querySelector("span").textContent === label) {
          return nodes[i].querySelector("b").textContent;
        }
      }
      return "";
    }
    return {
      money: document.getElementById("field-money").value,
      name: document.getElementById("field-name").value,
      farm: document.getElementById("field-farmName").value,
      fav: document.getElementById("field-favoriteThing").value,
      earned: document.getElementById("field-totalMoneyEarned").value,
      xp: document.getElementById("xp-foraging").value,
      level: document.getElementById("lv-foraging").value,
      slots: Array.prototype.map.call(document.querySelectorAll("#bag-grid .bag-cell h3"), function (el) {
        return el.textContent;
      }),
      facts: {
        date: fact("日期"),
        version: fact("游戏版本"),
        farmType: fact("农场类型"),
        id: fact("存档编号"),
        name: fact("角色名字"),
        farm: fact("农场名称")
      },
      tabs: Array.prototype.map.call(document.querySelectorAll("#file-tabs button"), function (el) {
        return el.textContent;
      })
    };
  });
  console.log("opened", JSON.stringify(opened, null, 2));
  assert(opened.money === "905", "金钱不是 905");
  assert(opened.name === "Ann", "角色名被改了");
  assert(opened.fav === "Apple", "最爱的东西被改了");
  assert(opened.earned === "463", "累计收入不对");
  assert(opened.xp === "131", "采集经验不对");
  assert(opened.level === "1", "采集等级不对");
  const wood0 = await slotStack(page, 7);
  assert(wood0 === "63", "木材数量不对：" + wood0);
  assert(opened.slots.indexOf("木材") >= 0, "木材没有中文名");
  assert(opened.slots.indexOf("斧头") >= 0, "斧头没有中文名");
  assert(opened.slots.filter(function (name) { return name === "空格"; }).length === 2, "空格数量不对");
  assert(opened.facts.version === "1.6.15", "版本不对");
  assert(opened.facts.id === "416411351", "存档编号不对");
  assert(opened.facts.farmType === "标准农场", "农场类型不对");
  assert(opened.facts.date.indexOf("春天") >= 0 && opened.facts.date.indexOf("4") >= 0, "日期不对：" + opened.facts.date);
  assert(opened.facts.name === "Ann", "摘要名字不对");
  assert(opened.facts.farm === opened.farm, "摘要农场名不一致");
  assert(opened.tabs.length === 2, "没有同时打开两个文件");
  await shot(page, "e2e-03-summary.png", ".facts");
  await shot(page, "e2e-04-inventory.png", "#slot-list");
  const grid = await gridInfo(page);
  console.log("grid", JSON.stringify(grid));
  assert(grid.count === 12 && grid.cols === "4" && grid.rowCount === 3, "背包不是 3 排 × 4 列：" + JSON.stringify({ count: grid.count, cols: grid.cols, rows: grid.rowCount }));
  assert(JSON.stringify(grid.domOrder) === JSON.stringify(grid.visualOrder), "格子视觉顺序与存档顺序不一致");
  assert(grid.atlasLoaded, "图集没有加载");
  assert(grid.sprites.length === 10 && grid.sprites.every(function (x) { return x.ok; }), "有物品没有显示图片：" + JSON.stringify(grid.sprites));
  assert(grid.ids[0] === "ID Axe" && grid.ids[7] === "ID 388", "格子上的物品 ID 不对：" + JSON.stringify(grid.ids));
  await selectSlot(page, 7);
  const detailId = await page.$eval("#detail-id", function (el) { return el.textContent; });
  assert(detailId === "物品 ID：388", "详情里的物品 ID 不对：" + detailId);
  await shot(page, "bag-desktop-detail-wood.png", "#slot-list");

  const tabs = await page.$$("#file-tabs button");
  await tabs[1].click();
  await page.waitForFunction(function () {
    return document.querySelector(".role").textContent.indexOf("SaveGameInfo") >= 0;
  });
  const infoView = await page.evaluate(function () {
    return {
      money: document.getElementById("field-money").value,
      name: document.getElementById("field-name").value,
      season: document.querySelector(".fact b") ? document.body.innerText : ""
    };
  });
  assert(infoView.money === "905", "摘要文件金钱不对");
  assert(infoView.name === "Ann", "摘要文件名字不对");
  assert(infoView.season.indexOf("春天") >= 0, "摘要季节不对");
  await shot(page, "e2e-05-savegameinfo.png", ".facts");
  const mainTab = await page.$$("#file-tabs button");
  await mainTab[0].click();
  await page.waitForFunction(function () {
    return document.querySelector(".role").textContent.indexOf("这是主存档") >= 0;
  });

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await selectSlot(page, 0);
  await shot(page, "bag-mobile-inventory.png", "#slot-list");
  const mobileGrid = await gridInfo(page);
  assert(mobileGrid.rowCount === 3 && mobileGrid.cols === "4", "手机宽度下不是三排");
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });

  await setValue(page, "#field-money", "2500");
  await setValue(page, "#xp-foraging", "380");
  await selectSlot(page, 7);
  await setValue(page, '[data-slot="7"][data-part="stack"]', "100");
  const levelAfter = await page.$eval("#lv-foraging", function (el) { return el.value; });
  assert(levelAfter === "2", "改经验后等级没有同步：" + levelAfter);
  await page.$eval("#add-search", function (el) {
    el.value = "防风草";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForSelector('[data-add-key="o:24"]');
  await page.click('[data-add-key="o:24"]');
  await setValue(page, "#add-qty", "10");
  await page.click("#add-btn");
  await page.waitForFunction(function () {
    var names = Array.prototype.map.call(document.querySelectorAll("#bag-grid .bag-cell h3"), function (el) {
      return el.textContent;
    });
    return names.indexOf("防风草") >= 0;
  });
  const pending = await page.evaluate(function () {
    return {
      money: document.getElementById("field-money").value,
      name: document.getElementById("field-name").value,
      farm: document.getElementById("field-farmName").value,
      fav: document.getElementById("field-favoriteThing").value,
      changes: document.getElementById("change-list").innerText,
      slots: Array.prototype.map.call(document.querySelectorAll("#bag-grid .bag-cell h3"), function (el) {
        return el.textContent;
      })
    };
  });
  console.log("pending", pending.changes);
  assert(pending.money === "2500", "金钱输入没有留下");
  assert(pending.name === "Ann" && pending.farm === opened.farm && pending.fav === "Apple", "未编辑的名字被改了");
  assert(pending.changes.indexOf("2500") >= 0, "变更列表没有金钱");
  assert(pending.changes.indexOf("380") >= 0, "变更列表没有经验");
  assert(pending.changes.indexOf("100") >= 0, "变更列表没有木材");
  assert(pending.changes.indexOf("防风草") >= 0, "变更列表没有新物品");
  assert(pending.slots.filter(function (name) { return name === "空格"; }).length === 1, "新增后空格数量不对");
  await page.evaluate(function () {
    var nodes = document.querySelectorAll("#bag-grid .bag-cell h3");
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i].textContent === "防风草") nodes[i].scrollIntoView({ block: "center" });
    }
  });
  await selectSlot(page, 10);
  const addedGrid = await gridInfo(page);
  console.log("addedGrid", JSON.stringify({ names: addedGrid.names, ids: addedGrid.ids, rows: addedGrid.rowCount }));
  assert(addedGrid.names[10] === "防风草" && addedGrid.ids[10] === "ID 24", "新增物品没有出现在第 11 格或没有 ID");
  assert(addedGrid.sprites.every(function (x) { return x.ok; }), "新增后有物品没有图片");
  await shot(page, "bag-desktop-added-parsnip.png", "#slot-list");
  await shot(page, "e2e-08-changes.png", "#change-list");

  const client = await page.createCDPSession();
  try {
    await client.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: outDir,
      eventsEnabled: true
    });
  } catch (err) {
    console.log("Browser.setDownloadBehavior failed", String(err));
    await client.send("Page.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: outDir
    });
  }
  await page.click("#download-btn");
  const downloaded = await waitForDownload(outDir, 20000);
  console.log("downloaded", downloaded, fs.statSync(downloaded).size);

  const SV = loadSv();
  const original = fs.readFileSync(mainCopy);
  const edited = fs.readFileSync(downloaded);
  const parsed = SV.parseBuffer(original, path.basename(mainCopy));
  const again = SV.parseBuffer(edited, path.basename(downloaded));
  assert(parsed.ok && again.ok, "下载文件无法解析");
  const playerClose = parsed.xml.indexOf("</player>");
  const outClose = again.xml.indexOf("</player>");
  assert(playerClose > 0 && parsed.xml.slice(playerClose) === again.xml.slice(outClose), "玩家数据之后的世界内容变了");
  assert((parsed.xml.match(/防风草/g) || []).length === (again.xml.match(/防风草/g) || []).length, "原文里的防风草次数变了");
  assert(!again.xml.includes("<name>防风草</name>"), "中文物品名被写进存档");
  assert(again.xml.includes("<name>Parsnip</name>"), "没有写入 Parsnip");
  assert(again.chars.host.leaves.name.value === "Ann", "下载后名字变了");
  assert(again.chars.host.leaves.farmName.value === opened.farm, "下载后农场名变了");
  assert(again.chars.host.leaves.favoriteThing.value === "Apple", "下载后最爱的东西变了");
  assert(again.chars.host.leaves.money.value === "2500", "下载后金钱不对");
  assert(again.chars.host.leaves.totalMoneyEarned.value === "463", "累计收入被改了");
  assert(again.chars.host.xp[2].value === "380", "采集经验没有写入");
  assert(again.chars.host.leaves.foragingLevel.value === "2", "采集等级没有写入");
  assert(again.chars.host.slots[7].itemId === "388" && again.chars.host.slots[7].stack === "100", "木材数量没有写入");
  assert(again.chars.host.slots[10].name === "Parsnip" && again.chars.host.slots[10].stack === "10", "新物品位置或数量不对");
  assert(again.chars.host.slots[10].zh === "防风草", "新物品中文名不对");
  assert(again.chars.host.slots[10].itemId === "24", "新物品编号不对");
  assert(edited[0] === 0xef && edited[1] === 0xbb && edited[2] === 0xbf, "下载文件丢了 BOM");
  const identity = SV.exportDocument(parsed, SV.makeDraft(parsed));
  assert(Buffer.compare(Buffer.from(SV.encodeDocument(parsed, identity.xml)), original) === 0, "未修改导出不再等于原文件");

  await page.goto(pageUrl, { waitUntil: "networkidle0" });
  const input2 = await page.$("#file-input");
  await input2.uploadFile(downloaded);
  await page.waitForSelector("#field-money");
  const reloaded = await page.evaluate(async function () {
    return {
      money: document.getElementById("field-money").value,
      name: document.getElementById("field-name").value,
      farm: document.getElementById("field-farmName").value,
      fav: document.getElementById("field-favoriteThing").value,
      earned: document.getElementById("field-totalMoneyEarned").value,
      xp: document.getElementById("xp-foraging").value,
      level: document.getElementById("lv-foraging").value,
      wood: "", addedStack: "",
      slots: Array.prototype.map.call(document.querySelectorAll("#bag-grid .bag-cell h3"), function (el) {
        return el.textContent;
      }),
      changes: document.getElementById("change-list").innerText,
      version: document.body.innerText.indexOf("1.6.15") >= 0
    };
  });
  reloaded.wood = await slotStack(page, 7);
  reloaded.addedStack = await slotStack(page, 10);
  const reGrid = await gridInfo(page);
  console.log("reGrid", JSON.stringify({ names: reGrid.names, ids: reGrid.ids, rows: reGrid.rowCount, order: reGrid.visualOrder }));
  assert(reGrid.rowCount === 3 && reGrid.names[10] === "防风草" && reGrid.ids[10] === "ID 24", "重新打开后格子不对");
  assert(reGrid.sprites.every(function (x) { return x.ok; }), "重新打开后有物品没有图片");
  console.log("reloaded", JSON.stringify(reloaded));
  assert(reloaded.money === "2500", "重新打开后金钱丢失");
  assert(reloaded.name === "Ann" && reloaded.farm === opened.farm && reloaded.fav === "Apple", "重新打开后名字变了");
  assert(reloaded.earned === "463", "重新打开后累计收入变了");
  assert(reloaded.xp === "380" && reloaded.level === "2", "重新打开后采集技能丢失");
  assert(reloaded.wood === "100", "重新打开后木材数量丢失");
  assert(reloaded.addedStack === "10", "重新打开后新物品数量丢失");
  assert(reloaded.slots[10] === "防风草", "重新打开后新物品中文名丢失：" + reloaded.slots[10]);
  assert(reloaded.slots.filter(function (name) { return name === "空格"; }).length === 1, "重新打开后空格不对");
  assert(reloaded.changes.indexOf("还没有修改") >= 0, "重新打开后仍显示待写入修改");
  assert(reloaded.version, "重新打开后看不到版本");
  await page.evaluate(function () {
    document.getElementById("slot-list").scrollIntoView({ block: "center" });
  });
  await shot(page, "bag-reloaded.png", "#slot-list");

  const filePage = await browser.newPage();
  await filePage.setViewport({ width: 1280, height: 900 });
  const fileUrl = "file://" + path.join(root, "index.html");
  await filePage.goto(fileUrl, { waitUntil: "load" });
  const local = await filePage.evaluate(function () {
    return {
      title: document.querySelector("h1") ? document.querySelector("h1").textContent : "",
      catalog: window.SV && window.SV.CATALOG ? window.SV.CATALOG.length : 0
    };
  });
  assert(local.title === "星露谷物语存档编辑器" && local.catalog > 2000, "直接打开 index.html 失败：" + JSON.stringify(local));
  await filePage.$("#file-input").then(function (el) { return el.uploadFile(mainCopy); });
  await filePage.waitForSelector("#field-money", { timeout: 120000 });
  const localMoney = await filePage.$eval("#field-money", function (el) { return el.value; });
  const localName = await filePage.$eval("#field-name", function (el) { return el.value; });
  assert(localMoney === "905" && localName === "Ann", "直接打开网页后读不到原存档");
  await filePage.screenshot({ path: path.join(shots, "e2e-10-file-open.png") });
  console.log("shot", path.join(shots, "e2e-10-file-open.png"));

  const after = { main: sha256(mainSrc), info: sha256(infoSrc) };
  assert(after.main === before.main && after.info === before.info, "上传的原始文件被改动了");
  console.log("E2E OK", JSON.stringify({
    before: before,
    after: after,
    farm: opened.farm,
    downloaded: path.basename(downloaded),
    bytes: edited.length
  }));
  await browser.close();
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
