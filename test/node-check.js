const fs = require("fs");
const vm = require("vm");
const path = require("path");

function load(file) {
  const code = fs.readFileSync(file, "utf8");
  vm.runInThisContext(code, { filename: file });
}

const root = path.resolve(__dirname, "..");
load(path.join(root, "js/xml.js"));
load(path.join(root, "js/catalog.js"));
load(path.join(root, "js/model.js"));

const SV = globalThis.SV;
const mainPath = process.argv[2];
const infoPath = process.argv[3];
const original = fs.readFileSync(mainPath);
const parsed = SV.parseBuffer(original, path.basename(mainPath));
if (!parsed.ok) {
  console.error("PARSE FAIL", parsed);
  process.exit(1);
}
const summary = parsed.summary;
const host = parsed.chars.host;
console.log(JSON.stringify({
  role: parsed.role,
  name: summary.name,
  farm: summary.farmName,
  money: summary.money,
  fav: summary.favoriteThing,
  season: summary.season,
  day: summary.day,
  year: summary.year,
  farmType: summary.whichFarm,
  version: summary.gameVersion,
  id: summary.saveId,
  slots: host.slots.length,
  xp: host.xp.map((x) => x.value),
  zh: host.slots.map((s) => s.zh + (s.nil ? "" : ":" + s.stack))
}, null, 2));

const draft0 = SV.makeDraft(parsed);
const same = SV.exportDocument(parsed, draft0);
if (!same.ok || same.xml !== parsed.xml) {
  console.error("identity export changed the file", same.ok, same.xml && same.xml.length, parsed.xml.length);
  process.exit(1);
}
const sameBytes = SV.encodeDocument(parsed, same.xml);
if (Buffer.compare(Buffer.from(sameBytes), original) !== 0) {
  console.error("identity bytes differ", sameBytes.length, original.length);
  process.exit(1);
}

const draft = SV.makeDraft(parsed);
draft.fields.find((f) => f.key === "money").value = "2500";
const foraging = draft.skills.find((s) => s.key === "foraging");
foraging.xp = "380";
foraging.level = "2";
const wood = draft.slots[7];
if (wood.itemId !== "388") {
  console.error("slot 7 is not wood", wood.itemId, wood.name);
  process.exit(1);
}
wood.stack = "100";
const parsnip = SV.CATALOG.find((item) => item.k === "o" && item.id === "24");
const empty = draft.slots.findIndex((slot) => slot.nil);
draft.slots[empty].mode = "add";
draft.slots[empty].addSpec = { item: parsnip, qty: 10, quality: 0 };

const exported = SV.exportDocument(parsed, draft);
if (!exported.ok) {
  console.error("export failed", exported);
  process.exit(1);
}
const playerClose = parsed.xml.indexOf("</player>");
const outClose = exported.xml.indexOf("</player>");
const suffixA = parsed.xml.slice(playerClose);
const suffixB = exported.xml.slice(outClose);
if (suffixA !== suffixB) {
  console.error("world suffix changed", suffixA.length, suffixB.length);
  process.exit(1);
}
if (exported.xml.includes("<name>防风草</name>")) {
  console.error("Chinese item name was written into the save");
  process.exit(1);
}
if (!exported.xml.includes("<name>Parsnip</name>") || !exported.xml.includes("<stack>10</stack>")) {
  console.error("new item missing");
  process.exit(1);
}
const again = SV.parseXml(exported.xml);
if (!again.ok) {
  console.error("reparse failed", again);
  process.exit(1);
}
const againHost = again.chars.host;
const checks = {
  name: againHost.leaves.name.value,
  farm: againHost.leaves.farmName.value,
  fav: againHost.leaves.favoriteThing.value,
  money: againHost.leaves.money.value,
  earned: againHost.leaves.totalMoneyEarned.value,
  xp2: againHost.xp[2].value,
  level: againHost.leaves.foragingLevel.value,
  wood: againHost.slots[7].stack,
  added: againHost.slots[empty].name + " x" + againHost.slots[empty].stack,
  addedZh: againHost.slots[empty].zh,
  nils: againHost.slots.filter((s) => s.nil).length
};
console.log("after", checks);
const expect = {
  name: "Ann",
  farm: summary.farmName,
  fav: "Apple",
  money: "2500",
  earned: "463",
  xp2: "380",
  level: "2",
  wood: "100",
  added: "Parsnip x10",
  addedZh: "防风草",
  nils: 1
};
for (const key of Object.keys(expect)) {
  if (checks[key] !== expect[key]) {
    console.error("mismatch", key, checks[key], expect[key]);
    process.exit(1);
  }
}
if ((exported.xml.match(/防风草/g) || []).length !== (parsed.xml.match(/防风草/g) || []).length) {
  console.error("防风草 count changed");
  process.exit(1);
}

if (infoPath) {
  const info = SV.parseBuffer(fs.readFileSync(infoPath), path.basename(infoPath));
  if (!info.ok) {
    console.error("info parse", info);
    process.exit(1);
  }
  console.log("info", info.role, info.summary.name, info.summary.money, info.chars.host.slots.length, info.summary.seasonLabel);
  const infoSame = SV.exportDocument(info, SV.makeDraft(info));
  if (infoSame.xml !== info.xml) {
    console.error("info identity failed");
    process.exit(1);
  }
}
console.log("NODE CHECK OK");
