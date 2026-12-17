#!/usr/bin/env python3
"""Build js/catalog.js from public 1.6.15 item tables and zh-CN names.

Display names are for the page only. The editor writes item ids and the
internal English names, never the Chinese labels.
"""
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "js" / "catalog.js"
DATA = "https://raw.githubusercontent.com/juliaramosguedes/stardew-data/main/data/en-US/"
IDS = "https://raw.githubusercontent.com/MateusAquino/stardewids/main/dist/"

NON_STACK_IDS = {"79", "842", "911"}
NON_STACK_CATS = {-22, -96}


def get(url):
    with urllib.request.urlopen(url, timeout=60) as resp:
        return resp.read()


def load_json(url):
    return json.loads(get(url))


def zh_map(filename):
    rows = load_json(IDS + filename)
    out = {}
    for row in rows:
        names = row.get("names") or {}
        zh = names.get("data-zh-CN") or ""
        if zh:
            out[str(row["id"])] = zh
    return out


def max_stack(kind, item_id, category, obj_type):
    if kind != "o":
        return 1
    if str(item_id) in NON_STACK_IDS:
        return 1
    if category in NON_STACK_CATS or obj_type == "Ring":
        return 1
    return 999


def add(items, kind, item_id, zh, name, price=0, cat=0, obj_type="", ed=-300, sprite=None, extra=None):
    if not zh:
        return False
    rec = {
        "k": kind,
        "id": str(item_id),
        "zh": zh,
        "name": name or zh,
        "price": int(price or 0),
        "cat": int(cat or 0),
        "type": obj_type or "",
        "ed": int(ed if ed is not None else -300),
        "sprite": int(sprite) if sprite is not None else None,
        "max": max_stack(kind, item_id, int(cat or 0), obj_type or ""),
    }
    if extra:
        rec.update(extra)
    items.append(rec)
    return True


def main():
    objects = load_json(DATA + "objects.json")["objects"]
    big = load_json(DATA + "bigcraftables.json")["bigCraftables"]
    tools = load_json(DATA + "tools.json")["tools"]
    weapons = load_json(DATA + "weapons.json")["weapons"]
    boots = load_json(DATA + "boots.json")["boots"]
    hats = load_json(DATA + "hats.json")["hats"]
    furniture = load_json(DATA + "furniture.json")["furniture"]
    clothing = load_json(DATA + "clothing.json")
    zh_objects = zh_map("objects.json")
    zh_big = zh_map("big-craftables.json")
    zh_tools = zh_map("tools.json")
    zh_weapons = zh_map("weapons.json")
    zh_boots = zh_map("boots.json")
    zh_hats = zh_map("hats.json")
    zh_furniture = zh_map("furniture.json")
    zh_shirts = zh_map("shirts.json")
    zh_pants = zh_map("pants.json")

    items = []
    missed = []

    def take(kind, item_id, zh, name, **kwargs):
        if not add(items, kind, item_id, zh, name, **kwargs):
            missed.append((kind, str(item_id), name))

    for row in objects:
        take(
            "o",
            row["id"],
            zh_objects.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=row.get("category") or 0,
            obj_type=row.get("type") or "Basic",
            ed=row.get("edibility") if row.get("edibility") is not None else -300,
            sprite=row.get("spriteIndex") if row.get("spriteIndex") is not None else (int(row["id"]) if str(row["id"]).isdigit() else None),
        )
    for row in big:
        take(
            "bc",
            row["id"],
            zh_big.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=-9,
            obj_type="Crafting",
            ed=-300,
            sprite=row.get("spriteIndex"),
        )
    tool_class = {
        "Axe": "Axe",
        "Hoe": "Hoe",
        "Pickaxe": "Pickaxe",
        "WateringCan": "WateringCan",
        "FishingRod": "FishingRod",
        "Pan": "Pan",
        "MilkPail": "MilkPail",
        "Shears": "Shears",
        "Wand": "Wand",
    }

    def classify_tool(item_id):
        if "TrashCan" in item_id or item_id == "Lantern":
            return None
        if item_id == "ReturnScepter":
            return "Wand"
        for suffix, cls in (
            ("WateringCan", "WateringCan"),
            ("Pickaxe", "Pickaxe"),
            ("Axe", "Axe"),
            ("Hoe", "Hoe"),
            ("Pan", "Pan"),
        ):
            if item_id.endswith(suffix):
                return cls
        if item_id.endswith("Rod") or item_id == "BambooPole":
            return "FishingRod"
        return tool_class.get(item_id)

    rod_slots = {
        "BambooPole": 0,
        "TrainingRod": 0,
        "FiberglassRod": 1,
        "IridiumRod": 2,
        "AdvancedIridiumRod": 2,
    }
    for row in tools:
        cls = classify_tool(row["id"])
        if not cls:
            continue
        extra = {"xsi": cls, "up": max(0, int(row.get("upgradeLevel") or 0))}
        if row["id"] in rod_slots:
            extra["slots"] = rod_slots[row["id"]]
        take(
            "tool",
            row["id"],
            zh_tools.get(str(row["id"]), ""),
            row.get("name") or row["id"],
            price=0,
            cat=-99,
            sprite=row.get("spriteIndex"),
            extra=extra,
        )
    for row in weapons:
        wtype = int(row.get("type") or 0)
        take(
            "weapon",
            row["id"],
            zh_weapons.get(str(row["id"]), ""),
            row.get("name") or "",
            price=0,
            cat=-98,
            sprite=row.get("spriteIndex"),
            extra={
                "xsi": "Slingshot" if wtype == 4 else "MeleeWeapon",
                "wtype": wtype,
                "wmin": int(row.get("minDamage") or 0),
                "wmax": int(row.get("maxDamage") or 0),
                "wspeed": row.get("speed") or 0,
                "wknock": row.get("knockback") or 0,
                "wcrit": row.get("critChance") or 0,
                "wmult": row.get("critMultiplier") or 0,
            },
        )
    for row in hats:
        take(
            "hat",
            row["id"],
            zh_hats.get(str(row["id"]), ""),
            row.get("name") or "",
            cat=-95,
            sprite=row.get("spriteIndex") if row.get("spriteIndex") is not None else int(row["id"]),
            extra={"hair": bool(row.get("showRealHair"))},
        )
    for row in boots:
        take(
            "boots",
            row["id"],
            zh_boots.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=-97,
            sprite=int(row["id"]) if str(row["id"]).isdigit() else None,
            extra={"defn": int(row.get("defense") or 0), "imm": int(row.get("immunity") or 0)},
        )
    furn_type = {
        "chair": 0,
        "bench": 1,
        "couch": 2,
        "armchair": 3,
        "dresser": 4,
        "long table": 5,
        "painting": 6,
        "lamp": 7,
        "decor": 8,
        "other": 9,
        "bookcase": 10,
        "table": 11,
        "rug": 12,
        "window": 13,
        "fireplace": 14,
        "bed": 15,
        "torch": 16,
        "sconce": 17,
    }
    for row in furniture:
        kind_name = str(row.get("type") or "other").lower()
        take(
            "furniture",
            row["id"],
            zh_furniture.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=-24,
            extra={
                "furn": furn_type.get(kind_name, 8),
                "rot": int(row.get("rotations") or 1),
                "tw": int(row.get("tileSizeX") or 1),
                "th": int(row.get("tileSizeY") or 1),
            },
        )
    for row in clothing.get("shirts", []):
        take(
            "shirt",
            row["id"],
            zh_shirts.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=-100,
            sprite=row.get("spriteIndex"),
            extra={"clothes": 0},
        )
    for row in clothing.get("pants", []):
        take(
            "pants",
            row["id"],
            zh_pants.get(str(row["id"]), ""),
            row.get("name") or "",
            price=row.get("sellPrice") or 0,
            cat=-100,
            sprite=row.get("spriteIndex"),
            extra={"clothes": 1},
        )

    # Official zh-CN is sometimes a Latin brand. Count CJK coverage for the report.
    cjk = re.compile(r"[\u4e00-\u9fff]")
    no_cjk = [it for it in items if not cjk.search(it["zh"])]
    print(f"items {len(items)} missed {len(missed)} no_cjk {len(no_cjk)}")
    if missed[:20]:
        print("missed sample", missed[:20])
    if no_cjk[:15]:
        print("no cjk sample", [(it["k"], it["id"], it["zh"]) for it in no_cjk[:15]])
    # Official zh-CN leaves some node and secret ids in Latin. The page still
    # needs a Chinese label; the internal name written to saves is unchanged.
    display_overrides = {
        ("o", "2"): "钻石矿石",
        ("o", "4"): "红宝石矿石",
        ("o", "6"): "翡翠矿石",
        ("o", "8"): "紫水晶矿石",
        ("o", "10"): "黄玉矿石",
        ("o", "12"): "绿宝石矿石",
        ("o", "14"): "海蓝宝石矿石",
        ("o", "25"): "蚌壳矿石",
        ("o", "44"): "宝石矿石",
        ("o", "46"): "神秘矿石",
        ("o", "48"): "积雪矿石",
        ("o", "50"): "积雪矿石",
        ("o", "52"): "积雪矿石",
        ("o", "54"): "积雪矿石",
        ("o", "56"): "积雪矿石",
        ("o", "58"): "积雪矿石",
        ("o", "75"): "晶球矿石",
        ("o", "76"): "冰封晶球矿石",
        ("o", "77"): "岩浆晶球矿石",
        ("o", "95"): "放射性矿石",
        ("o", "290"): "铁矿石",
        ("o", "319"): "冰晶",
        ("o", "320"): "冰晶",
        ("o", "321"): "冰晶",
        ("o", "742"): "海莉遗失的手镯",
        ("o", "751"): "铜矿石",
        ("o", "764"): "金矿石",
        ("o", "765"): "铱矿石",
        ("o", "816"): "化石矿石",
        ("o", "817"): "化石矿石",
        ("o", "818"): "粘土矿石",
        ("o", "819"): "万象晶球矿石",
        ("o", "843"): "灰烬碎片矿石",
        ("o", "844"): "灰烬碎片矿石",
        ("o", "849"): "铜矿石",
        ("o", "850"): "铁矿石",
        ("o", "930"): "未知物品",
        ("o", "DriedFruit"): "干制水果",
        ("o", "DriedMushrooms"): "干制蘑菇",
        ("o", "SmokedFish"): "熏鱼",
        ("bc", "155"): "神秘雕像",
        ("bc", "221"): "物品底座",
        ("hat", "92"): "未知帽子",
        ("furniture", "CCFishTank"): "社区中心鱼缸",
        ("furniture", "J"): "字母装饰",
        ("furniture", "UFO"): "飞碟",
    }
    for it in items:
        forced = display_overrides.get((it["k"], it["id"]))
        if forced:
            it["zh"] = forced
    needed = {
        ("o", "24"),
        ("o", "388"),
        ("o", "771"),
        ("o", "92"),
        ("o", "390"),
        ("tool", "Axe"),
        ("tool", "Hoe"),
        ("tool", "WateringCan"),
        ("tool", "Pickaxe"),
        ("weapon", "47"),
        ("furniture", "1364"),
    }
    have = {(it["k"], it["id"]) for it in items}
    missing_needed = sorted(needed - have)
    print("missing needed", missing_needed)
    if missing_needed:
        raise SystemExit("catalog is missing items required to name the real save")

    payload = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
    OUT.write_text(
        "/* 物品显示名。写入存档时只用 id 和内部名称，不用这里的中文。 */\n"
        "(function (root) {\n"
        '  root.SV = root.SV || {};\n'
        "  root.SV.CATALOG = "
        + payload
        + ";\n"
        "  root.SV.CATALOG_VERSION = \"1.6.15\";\n"
        "})(typeof globalThis !== \"undefined\" ? globalThis : this);\n",
        encoding="utf-8",
    )
    print("wrote", OUT, "bytes", OUT.stat().st_size)


if __name__ == "__main__":
    main()
