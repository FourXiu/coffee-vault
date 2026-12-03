import os
import json
import sqlite3
import time
import uuid
import shutil
import mimetypes
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime

from database import get_db, init_db, DATA_DIR, PHOTO_DIR, DEFAULT_SETTINGS

init_db()

ROAST_LABELS = {"LIGHT": "浅烘", "MEDIUM_LIGHT": "中浅烘", "MEDIUM": "中烘", "MEDIUM_DARK": "中深烘", "DARK": "深烘"}
BASKET_DEFAULT = {"LIGHT": 19.5, "MEDIUM_LIGHT": 19.5, "MEDIUM": 19.0, "MEDIUM_DARK": 18.5, "DARK": 18.5}
STATIC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web", "dist"))


def row_to_dict(row):
    return dict(row) if row else None


def photo_name(value):
    if not value:
        return ""
    return os.path.basename(str(value).replace("\\", "/"))


def now_ms():
    return int(time.time() * 1000)


def add_deletion(conn, kind, entity_id, at=None):
    conn.execute("INSERT INTO sync_deletions(kind,entityId,deletedAt) VALUES(?,?,?)",
                 (kind, int(entity_id), at or now_ms()))


def days_between(ms1, ms2):
    try:
        d1 = datetime.fromtimestamp(ms1 / 1000).date()
        d2 = datetime.fromtimestamp(ms2 / 1000).date()
        return max(0, (d2 - d1).days)
    except Exception:
        return 0


class ApiError(Exception):
    def __init__(self, code, message):
        self.code = code
        self.message = message


# ================= 业务逻辑 =================

def get_settings():
    with get_db() as conn:
        result = dict(DEFAULT_SETTINGS)
        for row in conn.execute("SELECT key, value FROM settings"):
            try:
                result[row["key"]] = json.loads(row["value"])
            except Exception:
                pass
    return result


def save_settings(payload):
    with get_db() as conn:
        for k, v in payload.items():
            conn.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                         (k, json.dumps(v, ensure_ascii=False)))
    return {"saved": True}


def list_beans():
    with get_db() as conn:
        result = []
        for r in conn.execute("SELECT * FROM beans ORDER BY createdAt DESC"):
            bean = row_to_dict(r)
            bean["components"] = [row_to_dict(c) for c in conn.execute(
                "SELECT * FROM bean_components WHERE beanId=? ORDER BY id", (bean["id"],))]
            bean["batches"] = [row_to_dict(b) for b in conn.execute(
                "SELECT * FROM batches WHERE beanId=? ORDER BY roastDate DESC", (bean["id"],))]
            result.append(bean)
        return result


def list_batches():
    with get_db() as conn:
        return [row_to_dict(r) for r in conn.execute("SELECT * FROM batches ORDER BY roastDate DESC")]


def get_bean(bean_id):
    with get_db() as conn:
        bean = row_to_dict(conn.execute("SELECT * FROM beans WHERE id=?", (bean_id,)).fetchone())
        if not bean:
            raise ApiError(404, "豆子不存在")
        components = [row_to_dict(r) for r in conn.execute("SELECT * FROM bean_components WHERE beanId=? ORDER BY id", (bean_id,))]
        batches = [row_to_dict(r) for r in conn.execute("SELECT * FROM batches WHERE beanId=? ORDER BY roastDate DESC", (bean_id,))]
    return {"bean": bean, "components": components, "batches": batches}


def save_bean(bean_id, payload):
    at = now_ms()
    process_method = "" if payload.get("isBlend") else payload.get("processMethod", "")
    ensure_options("roaster", [payload.get("roaster", "")])
    ensure_options("varietal", [payload.get("varietal", "")])
    if not payload.get("isBlend"):
        ensure_options("processMethod", [process_method])
    for component in payload.get("components", []):
        ensure_options("varietal", [component.get("varietal", "")])
        ensure_options("processMethod", [component.get("processMethod", "")])
    with get_db() as conn:
        if bean_id:
            conn.execute("UPDATE beans SET name=?,roaster=?,roastLevel=?,origin=?,varietal=?,processMethod=?,recommendedRestDays=?,isBlend=?,imagePath=?,updatedAt=? WHERE id=?",
                         (payload.get("name", ""), payload.get("roaster", ""), payload.get("roastLevel", "MEDIUM"),
                          payload.get("origin", ""), payload.get("varietal", ""), process_method,
                          int(payload.get("recommendedRestDays", 0) or 0),
                          int(payload.get("isBlend", False)), payload.get("imagePath", ""), at, bean_id))
            for row in conn.execute("SELECT id FROM bean_components WHERE beanId=?", (bean_id,)):
                add_deletion(conn, "component", row["id"], at)
            conn.execute("DELETE FROM bean_components WHERE beanId=?", (bean_id,))
        else:
            cur = conn.execute("INSERT INTO beans(name,roaster,roastLevel,origin,varietal,processMethod,recommendedRestDays,isBlend,imagePath,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                               (payload.get("name", ""), payload.get("roaster", ""), payload.get("roastLevel", "MEDIUM"),
                                payload.get("origin", ""), payload.get("varietal", ""), process_method,
                                int(payload.get("recommendedRestDays", 0) or 0),
                                int(payload.get("isBlend", False)), payload.get("imagePath", ""), at, at))
            bean_id = cur.lastrowid
        for c in payload.get("components", []):
            conn.execute("INSERT INTO bean_components(beanId,name,origin,varietal,processMethod,roastLevel,updatedAt) VALUES(?,?,?,?,?,?,?)",
                         (bean_id, "", c.get("origin", ""), c.get("varietal", ""), c.get("processMethod", ""), c.get("roastLevel", "MEDIUM"), at))
    return {"id": bean_id}


def delete_bean(bean_id):
    at = now_ms()
    with get_db() as conn:
        for row in conn.execute("SELECT id FROM bean_components WHERE beanId=?", (bean_id,)):
            add_deletion(conn, "component", row["id"], at)
        for row in conn.execute("SELECT id FROM batches WHERE beanId=?", (bean_id,)):
            add_deletion(conn, "batch", row["id"], at)
        add_deletion(conn, "bean", bean_id, at)
        conn.execute("DELETE FROM beans WHERE id=?", (bean_id,))
    return {"deleted": True}


def meta_values(sql):
    with get_db() as conn:
        return [r[0] for r in conn.execute(sql)]


def list_options(category=None):
    with get_db() as conn:
        if category:
            return [row_to_dict(r) for r in conn.execute(
                "SELECT * FROM options WHERE category=? ORDER BY sortOrder,id", (category,))]
        return [row_to_dict(r) for r in conn.execute(
            "SELECT * FROM options ORDER BY category,sortOrder,id")]


def option_values(category):
    return [o["label"] or o["value"] for o in list_options(category)]


def ensure_options(category, values):
    values = [v for v in (values or []) if v]
    if not values:
        return
    with get_db() as conn:
        existing = {r["value"] for r in conn.execute("SELECT value FROM options WHERE category=?", (category,))}
        order = conn.execute("SELECT COALESCE(MAX(sortOrder),0) FROM options WHERE category=?", (category,)).fetchone()[0]
        at = now_ms()
        for value in values:
            if value in existing:
                continue
            existing.add(value)
            order += 1
            conn.execute(
                "INSERT INTO options(category,value,label,color,defaultDose,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
                (category, value, value, "", 0, 0, order, at))


def save_options_bulk(payload):
    category = payload.get("category", "")
    items = payload.get("items", [])
    deleted = payload.get("deletedIds", [])
    at = now_ms()
    try:
        with get_db() as conn:
            for oid in deleted:
                if conn.execute("SELECT 1 FROM options WHERE id=?", (oid,)).fetchone():
                    add_deletion(conn, "option", oid, at)
                    conn.execute("DELETE FROM options WHERE id=?", (oid,))
            for index, item in enumerate(items):
                is_default = bool(item.get("isDefault"))
                if is_default:
                    conn.execute("UPDATE options SET isDefault=0 WHERE category=?", (category,))
                fields = (category, item.get("value", ""), item.get("label") or item.get("value", ""),
                          item.get("color", ""), float(item.get("defaultDose") or 0),
                          1 if is_default else 0, index, at)
                oid = item.get("id")
                if oid:
                    conn.execute("UPDATE options SET category=?,value=?,label=?,color=?,defaultDose=?,isDefault=?,sortOrder=?,updatedAt=? WHERE id=?",
                                 fields + (oid,))
                else:
                    conn.execute("INSERT INTO options(category,value,label,color,defaultDose,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
                                 fields)
    except sqlite3.IntegrityError:
        raise ApiError(400, "选项值重复，请检查")
    return {"saved": True}


def default_dose_for_level(conn, level, settings):
    row = conn.execute("SELECT defaultDose FROM options WHERE category='roastLevel' AND value=?", (level,)).fetchone()
    if row and row["defaultDose"]:
        return float(row["defaultDose"])
    key = {"LIGHT": "doseLight", "MEDIUM_LIGHT": "doseLight", "MEDIUM": "doseMedium",
           "MEDIUM_DARK": "doseDark", "DARK": "doseDark"}.get(level, "doseMedium")
    return float(settings.get(key, 19.0))


def save_batch(batch_id, payload):
    at = now_ms()
    with get_db() as conn:
        grams = float(payload.get("initialGrams", 0))
        if batch_id:
            old = conn.execute("SELECT * FROM batches WHERE id=?", (batch_id,)).fetchone()
            if not old:
                raise ApiError(404, "批次不存在")
            remaining = max(0.0, min(grams, old["remainingGrams"] + grams - old["initialGrams"]))
            conn.execute("UPDATE batches SET roastDate=?,initialGrams=?,remainingGrams=?,purchaseChannel=?,updatedAt=? WHERE id=?",
                         (payload.get("roastDate", old["roastDate"]), grams, remaining, payload.get("purchaseChannel", ""), at, batch_id))
        else:
            cur = conn.execute("INSERT INTO batches(beanId,roastDate,initialGrams,remainingGrams,purchaseChannel,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)",
                               (payload.get("beanId"), payload.get("roastDate", at), grams, grams,
                                payload.get("purchaseChannel", ""), at, at))
            batch_id = cur.lastrowid
    return {"id": batch_id}


def delete_batch(batch_id):
    at = now_ms()
    with get_db() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM brew_records WHERE batchId=?", (batch_id,))]
        for rid in ids:
            for row in conn.execute("SELECT id FROM photos WHERE recordId=?", (rid,)):
                add_deletion(conn, "photo", row["id"], at)
            add_deletion(conn, "record", rid, at)
        add_deletion(conn, "batch", batch_id, at)
        conn.execute("DELETE FROM brew_records WHERE batchId=?", (batch_id,))
        conn.execute("DELETE FROM batches WHERE id=?", (batch_id,))
    return {"deleted": True}


def batch_info(batch_id):
    with get_db() as conn:
        batch = conn.execute("SELECT * FROM batches WHERE id=?", (batch_id,)).fetchone()
        if not batch:
            raise ApiError(404, "批次不存在")
        bean = conn.execute("SELECT roastLevel FROM beans WHERE id=?", (batch["beanId"],)).fetchone()
        latest = conn.execute("SELECT doseGrams FROM brew_records WHERE batchId=? ORDER BY timestamp DESC LIMIT 1", (batch_id,)).fetchone()
        shots = conn.execute("SELECT COUNT(*) FROM brew_records WHERE batchId=?", (batch_id,)).fetchone()[0]
        settings = dict(DEFAULT_SETTINGS)
        for row in conn.execute("SELECT key,value FROM settings"):
            try:
                settings[row["key"]] = json.loads(row["value"])
            except Exception:
                pass
        level = bean["roastLevel"] if bean else "MEDIUM"
        default_dose = default_dose_for_level(conn, level, settings)
    if latest and latest["doseGrams"]:
        dose = float(latest["doseGrams"])
        basis = f"按上次 {dose:g}g"
    else:
        dose = default_dose
        basis = f"按烘焙度默认 {dose:g}g"
    cups = int(batch["remainingGrams"] / dose) if dose > 0 else 0
    age = days_between(batch["roastDate"], int(time.time() * 1000))
    finished = batch["remainingGrams"] <= 0.05
    status = "已喝完" if finished else "可用"
    return {"remainingGrams": batch["remainingGrams"], "estimatedCups": cups, "estimateBasis": basis,
            "actualShots": shots, "ageDays": age, "isFinished": finished, "statusLabel": status}


def list_records():
    with get_db() as conn:
        result = []
        for r in conn.execute("SELECT * FROM brew_records ORDER BY timestamp DESC"):
            d = row_to_dict(r)
            batch = conn.execute("SELECT * FROM batches WHERE id=?", (d["batchId"],)).fetchone()
            bean = conn.execute("SELECT name,roastLevel FROM beans WHERE id=?", (batch["beanId"],)).fetchone() if batch else None
            d["beanName"] = bean["name"] if bean else "未知豆子"
            d["beanRoastLevel"] = bean["roastLevel"] if bean else "MEDIUM"
            d["agingDays"] = days_between(batch["roastDate"], d["timestamp"]) if batch else d["agingDaysAtBrew"]
            result.append(d)
    return result


def get_record(record_id):
    with get_db() as conn:
        record = row_to_dict(conn.execute("SELECT * FROM brew_records WHERE id=?", (record_id,)).fetchone())
        if not record:
            raise ApiError(404, "记录不存在")
        photos = [row_to_dict(r) for r in conn.execute("SELECT * FROM photos WHERE recordId=? ORDER BY id", (record_id,))]
    return {"record": record, "photos": photos}


RECORD_FIELDS = ["batchId", "timestamp", "doseGrams", "grindSetting", "basketType", "waterTemp", "extractionSeconds",
                 "yieldGrams", "preInfusionSeconds", "pressure", "agingDaysAtBrew", "drinkType", "espressoShots",
                 "waterMl", "isColdWater", "milkMl", "milkType", "milkFrothed", "syrup", "iceGrams", "totalMl",
                 "customIngredients", "hasRatings",
                 "acidity", "sweetness", "bitterness", "body", "aroma", "overall", "tastingNote", "favorite", "updatedAt"]
RECORD_DEFAULTS = {
    "batchId": 0, "timestamp": 0, "doseGrams": 0.0, "grindSetting": "", "basketType": "",
    "extractionSeconds": 0, "yieldGrams": 0.0, "agingDaysAtBrew": 0, "drinkType": "OTHER",
    "espressoShots": 1, "customIngredients": "", "hasRatings": 1,
    "acidity": 0, "sweetness": 0, "bitterness": 0, "body": 0,
    "aroma": 0, "overall": 0, "tastingNote": "", "favorite": 0, "updatedAt": 0,
}
RATING_FIELDS = ("acidity", "sweetness", "bitterness", "body", "aroma", "overall")


def save_record(record_id, payload):
    at = now_ms()
    ensure_options("basketType", [payload.get("basketType", "")])
    ensure_options("milkType", [payload.get("milkType", "")])
    with get_db() as conn:
        batch = conn.execute("SELECT * FROM batches WHERE id=?", (payload.get("batchId"),)).fetchone()
        if not batch:
            raise ApiError(400, "批次不存在")
        old = conn.execute("SELECT * FROM brew_records WHERE id=?", (record_id,)).fetchone() if record_id else None
        if record_id and not old:
            raise ApiError(404, "记录不存在")
        new_dose = float(payload.get("doseGrams") or 0)
        aging = days_between(batch["roastDate"], payload.get("timestamp", at))
        has_ratings = bool(payload.get("hasRatings", True))
        vals = []
        for f in RECORD_FIELDS:
            v = payload.get(f)
            if v is None and f in RECORD_DEFAULTS:
                v = RECORD_DEFAULTS[f]
            if f == "agingDaysAtBrew":
                v = aging
            elif f == "updatedAt":
                v = at
            elif f in ("isColdWater", "milkFrothed", "favorite", "hasRatings"):
                v = int(bool(v))
            elif not has_ratings and f in RATING_FIELDS:
                v = 0
            vals.append(v)
        cols = ",".join(RECORD_FIELDS)
        marks = ",".join("?" for _ in RECORD_FIELDS)

        if old:
            old_batch = conn.execute("SELECT * FROM batches WHERE id=?", (old["batchId"],)).fetchone()
            if old_batch:
                refunded = min(float(old_batch["initialGrams"] or 0),
                               float(old_batch["remainingGrams"] or 0) + float(old["doseGrams"] or 0))
                conn.execute("UPDATE batches SET remainingGrams=?,updatedAt=? WHERE id=?", (refunded, at, old_batch["id"]))
            for row in conn.execute("SELECT id FROM photos WHERE recordId=?", (record_id,)):
                add_deletion(conn, "photo", row["id"], at)
        batch = conn.execute("SELECT * FROM batches WHERE id=?", (payload.get("batchId"),)).fetchone()

        if old:
            conn.execute(f"UPDATE brew_records SET {','.join(f'{f}=?' for f in RECORD_FIELDS)} WHERE id=?", vals + [record_id])
            conn.execute("DELETE FROM photos WHERE recordId=?", (record_id,))
            new_id = record_id
        else:
            cur = conn.execute(f"INSERT INTO brew_records({cols}) VALUES({marks})", vals)
            new_id = cur.lastrowid

        conn.execute("UPDATE batches SET remainingGrams=?,updatedAt=? WHERE id=?",
                     (max(0.0, float(batch["remainingGrams"] or 0) - new_dose), at, batch["id"]))
        for p in payload.get("photos", []):
            conn.execute("INSERT INTO photos(recordId,path,updatedAt) VALUES(?,?,?)", (new_id, p, at))
    return {"id": new_id}


def delete_record(record_id):
    at = now_ms()
    with get_db() as conn:
        record = conn.execute("SELECT * FROM brew_records WHERE id=?", (record_id,)).fetchone()
        if not record:
            raise ApiError(404, "记录不存在")
        batch = conn.execute("SELECT * FROM batches WHERE id=?", (record["batchId"],)).fetchone()
        for row in conn.execute("SELECT id FROM photos WHERE recordId=?", (record_id,)):
            add_deletion(conn, "photo", row["id"], at)
        add_deletion(conn, "record", record_id, at)
        conn.execute("DELETE FROM photos WHERE recordId=?", (record_id,))
        conn.execute("DELETE FROM brew_records WHERE id=?", (record_id,))
        if batch:
            conn.execute("UPDATE batches SET remainingGrams=?,updatedAt=? WHERE id=?",
                         (min(batch["initialGrams"], batch["remainingGrams"] + record["doseGrams"]), at, batch["id"]))
    return {"deleted": True}


def get_stats():
    with get_db() as conn:
        records = [row_to_dict(r) for r in conn.execute("SELECT * FROM brew_records ORDER BY timestamp ASC")]
        batch_bean = {r["id"]: r["beanId"] for r in conn.execute("SELECT id, beanId FROM batches")}
        beans = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM beans")}
        photos = [row_to_dict(r) for r in conn.execute("SELECT * FROM photos ORDER BY id DESC")]
    rated = [r for r in records if r.get("hasRatings", 1)]
    trend = [r["overall"] for r in rated]
    dims = {}
    for key, label in [("acidity", "酸质"), ("sweetness", "甜度"), ("bitterness", "苦度"), ("body", "醇厚度"), ("aroma", "香味强度"), ("overall", "总评")]:
        vals = [r[key] for r in rated]
        dims[label] = round(sum(vals) / len(vals), 2) if vals else 0
    grouped = {}
    for r in records:
        bid = batch_bean.get(r["batchId"], 0)
        grouped.setdefault(bid, []).append(r)
    bean_stats = []
    for bid, rs in grouped.items():
        rated_rs = [r for r in rs if r.get("hasRatings", 1)]
        def avg(key):
            return round(sum(x[key] for x in rated_rs) / len(rated_rs), 2) if rated_rs else 0
        bean_stats.append({
            "beanId": bid, "beanName": beans.get(bid, "未知豆子"), "count": len(rs), "ratedCount": len(rated_rs),
            "avgAcidity": avg("acidity"), "avgSweetness": avg("sweetness"),
            "avgBitterness": avg("bitterness"), "avgBody": avg("body"),
            "avgAroma": avg("aroma"), "avgOverall": avg("overall"),
        })
    bean_stats.sort(key=lambda x: -x["avgOverall"])
    return {"trend": trend, "dims": dims, "beanStats": bean_stats,
            "photoUrls": [f"/photos/{photo_name(p['path'])}" if photo_name(p["path"]) else "" for p in photos],
            "totalRecords": len(records), "ratedRecords": len(rated)}


def export_data():
    with get_db() as conn:
        beans = []
        for r in conn.execute("SELECT * FROM beans"):
            d = row_to_dict(r)
            d["imagePath"] = photo_name(d.get("imagePath"))
            beans.append(d)
        photos = []
        for r in conn.execute("SELECT * FROM photos"):
            d = row_to_dict(r)
            name = photo_name(d.get("path"))
            d["path"] = name
            d["fileName"] = name
            photos.append(d)
        return {
            "version": 3, "exportedAt": int(time.time() * 1000),
            "beans": beans,
            "components": [row_to_dict(r) for r in conn.execute("SELECT * FROM bean_components")],
            "batches": [row_to_dict(r) for r in conn.execute("SELECT * FROM batches")],
            "records": [row_to_dict(r) for r in conn.execute("SELECT * FROM brew_records")],
            "photos": photos,
            "options": [row_to_dict(r) for r in conn.execute("SELECT * FROM options ORDER BY sortOrder,id")],
            "deletions": [row_to_dict(r) for r in conn.execute("SELECT kind,entityId,deletedAt FROM sync_deletions ORDER BY id")],
            "settings": [row_to_dict(r) for r in conn.execute("SELECT * FROM settings")],
        }


def import_data(payload):
    with get_db() as conn:
        for table in ("photos", "brew_records", "bean_components", "batches", "beans", "options", "sync_deletions"):
            conn.execute(f"DELETE FROM {table}")
        for b in payload.get("beans", []):
            image = photo_name(b.get("imagePath") or b.get("imageFileName") or "")
            conn.execute("INSERT INTO beans(id,name,roaster,roastLevel,origin,varietal,processMethod,recommendedRestDays,isBlend,imagePath,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                         (b.get("id"), b.get("name", ""), b.get("roaster", ""), b.get("roastLevel", "MEDIUM"),
                          b.get("origin", ""), b.get("varietal", ""), b.get("processMethod", ""),
                          int(b.get("recommendedRestDays", 0) or 0),
                          int(b.get("isBlend", False)), image, b.get("createdAt", 0), b.get("updatedAt", 0)))
        for c in payload.get("components", []):
            conn.execute("INSERT INTO bean_components(id,beanId,name,origin,varietal,processMethod,roastLevel,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
                         (c.get("id"), c.get("beanId"), "", c.get("origin", ""), c.get("varietal", ""),
                          c.get("processMethod", ""), c.get("roastLevel", "MEDIUM"), c.get("updatedAt", 0)))
        for b in payload.get("batches", []):
            conn.execute("INSERT INTO batches(id,beanId,roastDate,initialGrams,remainingGrams,purchaseChannel,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
                         (b.get("id"), b.get("beanId"), b.get("roastDate", 0), b.get("initialGrams", 0), b.get("remainingGrams", 0),
                          b.get("purchaseChannel", ""), b.get("createdAt", 0), b.get("updatedAt", 0)))
        for r in payload.get("records", []):
            vals = [r.get("id")]
            has_ratings = bool(r.get("hasRatings", True))
            for f in RECORD_FIELDS:
                v = r.get(f)
                if v is None and f in RECORD_DEFAULTS:
                    v = RECORD_DEFAULTS[f]
                if f in ("isColdWater", "milkFrothed", "favorite", "hasRatings"):
                    v = int(bool(v))
                elif not has_ratings and f in RATING_FIELDS:
                    v = 0
                vals.append(v)
            fields = ["id"] + RECORD_FIELDS
            conn.execute(f"INSERT INTO brew_records({','.join(fields)}) VALUES({','.join('?' for _ in fields)})", vals)
        for p in payload.get("photos", []):
            name = photo_name(p.get("path") or p.get("fileName") or "")
            conn.execute("INSERT INTO photos(id,recordId,path,updatedAt) VALUES(?,?,?,?)",
                         (p.get("id"), p.get("recordId"), name, p.get("updatedAt", 0)))
        for o in payload.get("options", []):
            conn.execute(            "INSERT INTO options(id,category,value,label,color,defaultDose,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)",
                         (o.get("id"), o.get("category", ""), o.get("value", ""), o.get("label") or o.get("value", ""),
                          o.get("color", ""), o.get("defaultDose", 0), int(bool(o.get("isDefault", False))),
                          o.get("sortOrder", 0), o.get("updatedAt", 0)))
        if payload.get("options"):
            conn.execute("INSERT INTO settings(key,value) VALUES('optionsSeeded','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        for d in payload.get("deletions", []):
            conn.execute("INSERT INTO sync_deletions(kind,entityId,deletedAt) VALUES(?,?,?)",
                         (d.get("kind", ""), d.get("entityId", 0), d.get("deletedAt", 0)))
        for s in payload.get("settings", []):
            conn.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                         (s.get("key"), s.get("value", "")))
    return {"imported": True}


# ================= HTTP 处理 =================

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send_json(self, data, status=200, headers=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def dispatch(self, method):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = urllib.parse.parse_qs(parsed.query)

        try:
            if method == "GET":
                return self.handle_get(path, query)
            if method == "POST":
                return self.handle_post(path)
            if method == "PUT":
                return self.handle_put(path)
            if method == "DELETE":
                return self.handle_delete(path)
        except ApiError as e:
            return self.send_json({"error": e.message}, e.code)
        except Exception as e:
            return self.send_json({"error": str(e)}, 500)

    def handle_get(self, path, query):
        if path == "/api/settings": return self.send_json({"data": get_settings()})
        if path == "/api/beans": return self.send_json({"data": list_beans()})
        if path.startswith("/api/beans/"):
            return self.send_json({"data": get_bean(int(path.split("/")[3]))})
        if path == "/api/options": return self.send_json({"data": list_options(query.get("category", [None])[0])})
        if path == "/api/meta/roasters": return self.send_json({"data": option_values("roaster")})
        if path == "/api/meta/varietals": return self.send_json({"data": option_values("varietal")})
        if path == "/api/meta/process-methods": return self.send_json({"data": option_values("processMethod")})
        if path == "/api/meta/purchase-channels": return self.send_json({"data": option_values("purchaseChannel")})
        if path == "/api/meta/basket-types": return self.send_json({"data": option_values("basketType")})
        if path == "/api/meta/milk-types": return self.send_json({"data": option_values("milkType")})
        if path == "/api/meta/ingredients": return self.send_json({"data": meta_values("SELECT DISTINCT customIngredients FROM brew_records WHERE customIngredients!='' ORDER BY customIngredients")})
        if path == "/api/batches": return self.send_json({"data": list_batches()})
        if path.startswith("/api/batches/") and path.endswith("/info"):
            return self.send_json({"data": batch_info(int(path.split("/")[3]))})
        if path == "/api/records": return self.send_json({"data": list_records()})
        if path.startswith("/api/records/"):
            return self.send_json({"data": get_record(int(path.split("/")[3]))})
        if path == "/api/stats": return self.send_json({"data": get_stats()})
        if path == "/api/photos":
            names = [n for n in os.listdir(PHOTO_DIR) if os.path.isfile(os.path.join(PHOTO_DIR, n))]
            return self.send_json({"data": sorted(names)})
        if path == "/api/export":
            data = export_data()
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", "attachment; filename=coffee-backup.json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/photos/"):
            name = urllib.parse.unquote(path[len("/photos/"):])
            file_path = os.path.join(PHOTO_DIR, os.path.basename(name))
            if not os.path.isfile(file_path):
                self.send_error(404); return
            ctype = mimetypes.guess_type(file_path)[0] or "image/jpeg"
            with open(file_path, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/api/"):
            self.send_json({"error": "not found"}, 404); return
        return self.serve_static(path)

    def handle_post(self, path):
        if path == "/api/settings": return self.send_json({"data": save_settings(self.read_json())})
        if path == "/api/beans": return self.send_json({"data": save_bean(None, self.read_json())})
        if path == "/api/batches": return self.send_json({"data": save_batch(None, self.read_json())})
        if path == "/api/records": return self.send_json({"data": save_record(None, self.read_json())})
        if path.startswith("/api/records/") and path.endswith("/favorite"):
            rid = int(path.split("/")[3])
            fav = int(bool(self.read_json().get("favorite", False)))
            with get_db() as conn:
                conn.execute("UPDATE brew_records SET favorite=?,updatedAt=? WHERE id=?", (fav, now_ms(), rid))
            return self.send_json({"data": {"saved": True}})
        if path == "/api/import": return self.send_json({"data": import_data(self.read_json())})
        if path == "/api/upload":
            content_type = self.headers.get("Content-Type", "")
            if "multipart/form-data" not in content_type:
                raise ApiError(400, "需要 multipart/form-data")
            boundary = content_type.split("boundary=")[1].split(";")[0].strip().strip('"').encode()
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            parts = body.split(b"--" + boundary)
            file_data = None
            filename = "upload.jpg"
            for part in parts:
                if b"Content-Disposition" in part and b'name="file"' in part:
                    header_end = part.find(b"\r\n\r\n")
                    header = part[:header_end].decode("utf-8", errors="ignore")
                    if 'filename="' in header:
                        filename = header.split('filename="')[1].split('"')[0]
                    file_data = part[header_end + 4:]
                    if file_data.endswith(b"\r\n"):
                        file_data = file_data[:-2]
                    break
            if file_data is None:
                raise ApiError(400, "没有找到文件")
            ext = os.path.splitext(filename)[1].lower() or ".jpg"
            name = uuid.uuid4().hex + ext
            with open(os.path.join(PHOTO_DIR, name), "wb") as f:
                f.write(file_data)
            return self.send_json({"data": {"path": name, "url": f"/photos/{name}"}})
        self.send_json({"error": "not found"}, 404)

    def handle_put(self, path):
        if path.startswith("/api/photos/"):
            name = os.path.basename(urllib.parse.unquote(path[len("/api/photos/"):]))
            if not name:
                raise ApiError(400, "文件名无效")
            length = int(self.headers.get("Content-Length", 0))
            with open(os.path.join(PHOTO_DIR, name), "wb") as f:
                f.write(self.rfile.read(length))
            return self.send_json({"data": {"name": name, "url": f"/photos/{name}"}})
        if path == "/api/settings": return self.send_json({"data": save_settings(self.read_json())})
        if path == "/api/options": return self.send_json({"data": save_options_bulk(self.read_json())})
        if path.startswith("/api/beans/"):
            return self.send_json({"data": save_bean(int(path.split("/")[3]), self.read_json())})
        if path.startswith("/api/batches/"):
            return self.send_json({"data": save_batch(int(path.split("/")[3]), self.read_json())})
        if path.startswith("/api/records/"):
            return self.send_json({"data": save_record(int(path.split("/")[3]), self.read_json())})
        self.send_json({"error": "not found"}, 404)

    def handle_delete(self, path):
        if path.startswith("/api/beans/"):
            return self.send_json({"data": delete_bean(int(path.split("/")[3]))})
        if path.startswith("/api/batches/"):
            return self.send_json({"data": delete_batch(int(path.split("/")[3]))})
        if path.startswith("/api/records/"):
            return self.send_json({"data": delete_record(int(path.split("/")[3]))})
        self.send_json({"error": "not found"}, 404)

    def serve_static(self, path):
        if not os.path.isdir(STATIC_DIR):
            body = b"<h1>Coffee Log API</h1><p>Frontend not built yet.</p>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        rel = path.lstrip("/") or "index.html"
        file_path = os.path.abspath(os.path.join(STATIC_DIR, rel))
        try:
            inside = os.path.commonpath([STATIC_DIR, file_path]) == STATIC_DIR
        except ValueError:
            inside = False
        if not inside or not os.path.isfile(file_path):
            file_path = os.path.join(STATIC_DIR, "index.html")
        ctype = mimetypes.guess_type(file_path)[0] or "application/octet-stream"
        with open(file_path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self): self.dispatch("GET")
    def do_POST(self): self.dispatch("POST")
    def do_PUT(self): self.dispatch("PUT")
    def do_DELETE(self): self.dispatch("DELETE")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"Coffee Log server on port {port}, data dir: {DATA_DIR}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
