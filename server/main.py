import os
import json
import sqlite3
import time
import uuid
import shutil
import mimetypes
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime

from database import get_db, init_db, DATA_DIR, PHOTO_DIR, DEFAULT_SETTINGS

init_db()

ROAST_LABELS = {"LIGHT": "浅烘", "MEDIUM_LIGHT": "中浅烘", "MEDIUM": "中烘", "MEDIUM_DARK": "中深烘", "DARK": "深烘"}
BASKET_DEFAULT = {"LIGHT": 19.5, "MEDIUM_LIGHT": 19.5, "MEDIUM": 19.0, "MEDIUM_DARK": 18.5, "DARK": 18.5}
STATIC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web", "dist"))
AMBIENT_FILE = os.path.join(DATA_DIR, "coffee-ambient-readings.json")
_AMBIENT_LOCK = threading.Lock()


def row_to_dict(row):
    return dict(row) if row else None


def photo_name(value):
    if not value:
        return ""
    return os.path.basename(str(value).replace("\\", "/"))


def now_ms():
    return int(time.time() * 1000)


def round_shots(value):
    """浓缩份数统一四舍五入保留两位小数。"""
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not (n > 0):
        return 0.0
    return int(n * 100 + 0.5) / 100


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


def _ha_get(url, token, timeout=3):
    """调用 Home Assistant REST API，返回解析后的 JSON。"""
    import urllib.request
    req = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _ha_float(state):
    try:
        return round(float(state), 1)
    except (TypeError, ValueError):
        return None


def load_ambient_readings():
    """读取 NAS 上保存的温湿度读数记录文件；兼容纯数组或带元信息的对象。"""
    if not os.path.isfile(AMBIENT_FILE):
        return {"version": 1, "updatedAt": 0, "readings": []}
    try:
        with open(AMBIENT_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            data = {"version": 1, "updatedAt": 0, "readings": data}
        readings = [r for r in data.get("readings", []) if isinstance(r, dict)]
        return {"version": 1, "updatedAt": data.get("updatedAt", 0), "readings": readings}
    except Exception:
        return {"version": 1, "updatedAt": 0, "readings": []}


def _merge_ambient_readings(readings):
    """按 timestamp 去重合并、升序排序，只保留含有效读数的条目。"""
    by_ts = {}
    for r in readings:
        try:
            ts = int(r.get("timestamp") or 0)
        except (TypeError, ValueError):
            continue
        if ts <= 0:
            continue
        t, h = _ha_float(r.get("ambientTemp")), _ha_float(r.get("ambientHumidity"))
        if t is None and h is None:
            continue
        prev = by_ts.get(ts) or {}
        by_ts[ts] = {
            "timestamp": ts,
            "ambientTemp": t if t is not None else prev.get("ambientTemp"),
            "ambientHumidity": h if h is not None else prev.get("ambientHumidity"),
        }
    return [by_ts[k] for k in sorted(by_ts)]


def _write_ambient_file(data):
    tmp = AMBIENT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, AMBIENT_FILE)


def record_ambient_reading(timestamp_ms, ambient):
    """把一次从 HA 拉取到的温湿度读数追加存入 NAS 读数文件（按时间戳去重）。"""
    t, h = ambient.get("ambientTemp"), ambient.get("ambientHumidity")
    if t is None and h is None:
        return
    with _AMBIENT_LOCK:
        data = load_ambient_readings()
        data["readings"].append({
            "timestamp": int(timestamp_ms or now_ms()),
            "ambientTemp": t,
            "ambientHumidity": h,
        })
        data["readings"] = _merge_ambient_readings(data["readings"])
        data["updatedAt"] = now_ms()
        _write_ambient_file(data)


def upload_ambient_readings(readings):
    """把上传的读数文件与 NAS 现有读数合并（按时间戳去重）。"""
    with _AMBIENT_LOCK:
        data = load_ambient_readings()
        data["readings"] = _merge_ambient_readings(data["readings"] + list(readings))
        data["updatedAt"] = now_ms()
        _write_ambient_file(data)
    return data


def _ha_history_value(base, token, entity, target_ms, start_ms, end_ms):
    """查询某实体在 [start_ms, end_ms] 内最接近 target_ms 的有效数值状态。"""
    from datetime import timezone
    def iso(ms):
        # 用 Z 结尾，避免 +00:00 的 '+' 在 URL 查询串里被当成空格导致 400
        return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    url = (f"{base}/api/history/period/{iso(start_ms)}"
           f"?filter_entity_id={urllib.parse.quote(entity)}"
           f"&end_time={iso(end_ms)}&minimal_response")
    groups = _ha_get(url, token)
    states = groups[0] if groups and isinstance(groups[0], list) else []
    best, best_diff = None, None
    for s in states:
        val = _ha_float(s.get("state"))
        if val is None:
            continue
        changed = s.get("last_changed") or s.get("last_updated")
        if not changed:
            continue
        try:
            ts = datetime.fromisoformat(changed.replace("Z", "+00:00")).timestamp() * 1000
        except ValueError:
            continue
        diff = abs(ts - target_ms)
        if best_diff is None or diff < best_diff:
            best_diff, best = diff, val
    return best


def _ambient_from_readings(target, max_diff_ms=30 * 60_000):
    """从 NAS 存档读数中按温湿度各自取最接近 target 的有效值（HA Recorder 无历史时回退）。"""
    readings = load_ambient_readings().get("readings", [])
    best = {"ambientTemp": None, "ambientHumidity": None}
    best_diff = {"ambientTemp": None, "ambientHumidity": None}
    for r in readings:
        try:
            ts = int(r.get("timestamp") or 0)
        except (TypeError, ValueError):
            continue
        diff = abs(ts - target)
        if diff > max_diff_ms:
            continue
        for field in ("ambientTemp", "ambientHumidity"):
            val = r.get(field)
            if val is None:
                continue
            if best_diff[field] is None or diff < best_diff[field]:
                best_diff[field], best[field] = diff, val
    return best if (best["ambientTemp"] is not None or best["ambientHumidity"] is not None) else None


def query_ambient(timestamp_ms=None):
    """从 Home Assistant 查询室内温湿度。

    不传 timestamp 或接近当前时刻 -> 取实时状态；
    传历史时间戳 -> 取该时刻最接近的历史状态（HA Recorder 历史）。
    恒返回 dict，失败不抛异常，避免影响记录保存。
    """
    cfg = get_settings()
    base = str(cfg.get("haUrl") or "").strip().rstrip("/")
    token = str(cfg.get("haToken") or "").strip()
    temp_entity = str(cfg.get("haTempEntity") or "").strip()
    hum_entity = str(cfg.get("haHumidityEntity") or "").strip()
    if not (base and token and (temp_entity or hum_entity)):
        return {"configured": False, "ambientTemp": None, "ambientHumidity": None}
    result = {"configured": True, "ambientTemp": None, "ambientHumidity": None, "source": "ha"}
    try:
        target = int(timestamp_ms) if timestamp_ms else now_ms()
        if abs(target - now_ms()) <= 60_000:
            # 实时：直接读实体当前状态
            states = {}
            for entity in {temp_entity, hum_entity} - {""}:
                try:
                    states[entity] = _ha_get(f"{base}/api/states/{urllib.parse.quote(entity)}", token)
                except Exception:
                    pass
            result["ambientTemp"] = _ha_float(states.get(temp_entity, {}).get("state")) if temp_entity else None
            result["ambientHumidity"] = _ha_float(states.get(hum_entity, {}).get("state")) if hum_entity else None
        else:
            # 历史：查目标时刻前后各 15 分钟，取最接近的一条
            start, end = target - 15 * 60_000, target + 15 * 60_000
            if temp_entity:
                result["ambientTemp"] = _ha_history_value(base, token, temp_entity, target, start, end)
            if hum_entity:
                result["ambientHumidity"] = _ha_history_value(base, token, hum_entity, target, start, end)
    except Exception as e:
        result["error"] = str(e)
    # HA Recorder 无该时刻历史时，回退到 NAS 存档读数（如从米家云补拉的历史）
    if result.get("ambientTemp") is None and result.get("ambientHumidity") is None:
        archived = _ambient_from_readings(target if "target" in locals() else now_ms())
        if archived:
            result["ambientTemp"] = archived.get("ambientTemp")
            result["ambientHumidity"] = archived.get("ambientHumidity")
            result["source"] = "archive"
    if (result.get("ambientTemp") is not None or result.get("ambientHumidity") is not None) \
            and result.get("source") != "archive":
        record_ambient_reading(target if "target" in locals() else now_ms(), result)
    return result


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
    category = str(payload.get("category", "") or "").strip()
    if not category:
        raise ApiError(400, "选项分类不能为空")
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
                recipe = str(item.get("recipe", "") or "").strip() if category == "drinkType" else ""
                recipe_items = item.get("recipeItems", []) if category == "drinkType" else []
                if isinstance(recipe_items, str):
                    try: recipe_items = json.loads(recipe_items or "[]")
                    except Exception: recipe_items = []
                fields = (category, item.get("value", ""), item.get("label") or item.get("value", ""),
                          item.get("color", ""), float(item.get("defaultDose") or 0), recipe,
                          json.dumps(recipe_items, ensure_ascii=False), 1 if is_default else 0, index, at)
                oid = item.get("id")
                if oid:
                    conn.execute("UPDATE options SET category=?,value=?,label=?,color=?,defaultDose=?,recipe=?,recipeItems=?,isDefault=?,sortOrder=?,updatedAt=? WHERE id=?",
                                 fields + (oid,))
                else:
                    conn.execute("INSERT INTO options(category,value,label,color,defaultDose,recipe,recipeItems,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?)",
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


def list_ingredients():
    with get_db() as conn:
        return [row_to_dict(r) for r in conn.execute("SELECT * FROM ingredients ORDER BY kind,id")]

def ingredient_history(raw, current):
    try:
        history = json.loads(raw or "[]")
        if not isinstance(history, list):
            history = []
    except Exception:
        history = []
    history = [x for x in history if isinstance(x, dict) and x.get("effectiveAt") is not None]
    if not history:
        history = [{"name": current["name"], "price": current["price"],
                    "volumeMl": current["volumeMl"], "effectiveAt": 0}]
    return history


def ingredient_at(history, timestamp):
    eligible = [x for x in history if int(x.get("effectiveAt") or 0) <= timestamp]
    return max(eligible or history, key=lambda x: int(x.get("effectiveAt") or 0))


def update_record_ingredient_snapshots(conn, ingredient_id, history, effective_at, at):
    """只回写生效时间及以后的记录；更早记录保留原有价格快照。"""
    for row in conn.execute("SELECT * FROM brew_records WHERE timestamp>=?", (effective_at,)).fetchall():
        items = json.loads(row["ingredientsJson"] or "[]")
        changed = False
        for item in items if isinstance(items, list) else []:
            if int(item.get("ingredientId") or 0) == ingredient_id:
                snapshot = ingredient_at(history, row["timestamp"])
                item.update(name=snapshot["name"], price=snapshot["price"], volumeMl=snapshot["volumeMl"])
                changed = True
        if not changed and row["ingredientId"] != ingredient_id:
            continue
        snapshot = ingredient_at(history, row["timestamp"])
        first = next((x for x in items if int(x.get("ingredientId") or 0) == ingredient_id), None) if isinstance(items, list) else None
        conn.execute("""UPDATE brew_records SET ingredientsJson=?, ingredientName=?, ingredientPrice=?,
                        ingredientVolumeMl=?, updatedAt=? WHERE id=?""",
                     (json.dumps(items, ensure_ascii=False), snapshot["name"], snapshot["price"],
                      snapshot["volumeMl"], at, row["id"]))


def save_ingredients(items):
    at = now_ms()
    with get_db() as conn:
        previous = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM ingredients")}
        next_ids = {int(item.get("id") or 0) for item in items} - {0}
        for removed_id in set(previous) - next_ids:
            conn.execute("INSERT INTO sync_deletions(kind,entityId,deletedAt) VALUES('ingredient',?,?)", (removed_id, at))
            conn.execute("DELETE FROM ingredients WHERE id=?", (removed_id,))
        for item in items:
            name = str(item.get("name", "")).strip()
            kind = str(item.get("kind", "")).strip() or "其他"
            if not name:
                continue
            volume = float(item.get("volumeMl", 0) or 0)
            price = float(item.get("price", 0) or 0)
            if volume <= 0 or price < 0:
                raise ApiError(400, "原料瓶装容量需大于 0，单价不能为负数")
            iid = int(item.get("id") or 0)
            old = previous.get(iid)
            changed = old and (old["name"] != name or old["price"] != price or old["volumeMl"] != volume)
            effective_at = int(item.get("changeEffectiveAt") or 0)
            history = ingredient_history(old.get("priceHistory", "[]"), old) if old else []
            history_changed = False
            if old and item.get("priceHistory") is not None:
                try:
                    submitted = json.loads(item["priceHistory"]) if isinstance(item["priceHistory"], str) else item["priceHistory"]
                    if isinstance(submitted, list):
                        cleaned = []
                        for entry in submitted:
                            if not isinstance(entry, dict):
                                continue
                            at_value = int(entry.get("effectiveAt") or 0)
                            entry_price = float(entry.get("price") or 0)
                            entry_volume = float(entry.get("volumeMl") or 0)
                            entry_name = str(entry.get("name") or "").strip()
                            if not entry_name or entry_price < 0 or entry_volume <= 0 or at_value < 0:
                                raise ApiError(400, "价格变更记录需填写品牌、有效容量、有效价格和正确的生效时间")
                            cleaned.append({"name": entry_name, "price": entry_price,
                                            "volumeMl": entry_volume, "effectiveAt": at_value})
                        normalized = sorted(cleaned, key=lambda x: x["effectiveAt"])
                        history_changed = normalized != history
                        if history_changed:
                            history = normalized
                            effective_at = min(x["effectiveAt"] for x in history)
                except ApiError:
                    raise
                except Exception:
                    raise ApiError(400, "价格变更记录格式不正确")
            if changed:
                if effective_at <= 0:
                    raise ApiError(400, f"修改原料「{name}」的品牌或价格时，请填写生效时间")
                history = [x for x in history if int(x.get("effectiveAt") or 0) != effective_at]
                history.append({"name": name, "price": price, "volumeMl": volume, "effectiveAt": effective_at})
                history.sort(key=lambda x: int(x.get("effectiveAt") or 0))
                history_changed = True
            if history_changed:
                update_record_ingredient_snapshots(conn, iid, history, effective_at, at)
            if history:
                latest = ingredient_at(history, at)
                name, price, volume = latest["name"], float(latest["price"]), float(latest["volumeMl"])
            if not iid:
                cur = conn.execute("INSERT INTO ingredients(name,kind,volumeMl,price,priceHistory,updatedAt) VALUES(?,?,?,?,?,?)",
                                   (name, kind, volume, price, "[]", at))
            else:
                conn.execute("INSERT OR REPLACE INTO ingredients(id,name,kind,volumeMl,price,priceHistory,updatedAt) VALUES(?,?,?,?,?,?,?)",
                             (iid, name, kind, volume, price, json.dumps(history, ensure_ascii=False), at))
    return list_ingredients()

def save_batch(batch_id, payload):
    at = now_ms()
    with get_db() as conn:
        grams = float(payload.get("initialGrams", 0))
        purchase_price = max(0.0, float(payload.get("purchasePrice", 0) or 0))
        explicit_ppg = max(0.0, float(payload.get("pricePerGram", 0) or 0))
        ppg = explicit_ppg if explicit_ppg > 0 else (purchase_price / grams if grams > 0 else 0.0)
        if batch_id:
            old = conn.execute("SELECT * FROM batches WHERE id=?", (batch_id,)).fetchone()
            if not old:
                raise ApiError(404, "批次不存在")
            remaining = max(0.0, min(grams, old["remainingGrams"] + grams - old["initialGrams"]))
            conn.execute("UPDATE batches SET roastDate=?,initialGrams=?,remainingGrams=?,purchaseChannel=?,purchasePrice=?,pricePerGram=?,updatedAt=? WHERE id=?",
                         (payload.get("roastDate", old["roastDate"]), grams, remaining, payload.get("purchaseChannel", ""), purchase_price, ppg, at, batch_id))
        else:
            cur = conn.execute("INSERT INTO batches(beanId,roastDate,initialGrams,remainingGrams,purchaseChannel,purchasePrice,pricePerGram,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)",
                               (payload.get("beanId"), payload.get("roastDate", at), grams, grams,
                                payload.get("purchaseChannel", ""), purchase_price, ppg, at, at))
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
            try: d["ingredients"] = json.loads(d.get("ingredientsJson") or "[]")
            except Exception: d["ingredients"] = []
            if not d["ingredients"] and d.get("ingredientId"):
                d["ingredients"] = [{"ingredientId": d["ingredientId"], "amountMl": d.get("ingredientMl") or 0,
                    "name": d.get("ingredientName"), "kind": d.get("ingredientKind"),
                    "volumeMl": d.get("ingredientVolumeMl"), "price": d.get("ingredientPrice")}]
            d["espressoShots"] = round_shots(d.get("espressoShots"))
            if d.get("concentrateGrams") is None and d.get("yieldGrams"):
                d["concentrateGrams"] = round(d["espressoShots"] * float(d["yieldGrams"]), 2)
            result.append(d)
    return result


def get_record(record_id):
    with get_db() as conn:
        record = row_to_dict(conn.execute("SELECT * FROM brew_records WHERE id=?", (record_id,)).fetchone())
        if not record:
            raise ApiError(404, "记录不存在")
        photos = [row_to_dict(r) for r in conn.execute("SELECT * FROM photos WHERE recordId=? ORDER BY id", (record_id,))]
        try: record["ingredients"] = json.loads(record.get("ingredientsJson") or "[]")
        except Exception: record["ingredients"] = []
        if not record["ingredients"] and record.get("ingredientId"):
            record["ingredients"] = [{"ingredientId": record["ingredientId"], "amountMl": record.get("ingredientMl") or 0,
                "name": record.get("ingredientName"), "kind": record.get("ingredientKind"),
                "volumeMl": record.get("ingredientVolumeMl"), "price": record.get("ingredientPrice")}]
        record["espressoShots"] = round_shots(record.get("espressoShots"))
        if record.get("concentrateGrams") is None and record.get("yieldGrams"):
            record["concentrateGrams"] = round(record["espressoShots"] * float(record["yieldGrams"]), 2)
    return {"record": record, "photos": photos}


RECORD_FIELDS = ["batchId", "timestamp", "doseGrams", "grindSetting", "basketType", "waterTemp", "extractionSeconds",
                 "yieldGrams", "preInfusionSeconds", "pressure", "agingDaysAtBrew", "drinkType", "espressoShots",
                 "concentrateGrams", "ingredientsJson",
                 "waterMl", "isColdWater", "milkMl", "milkType", "ingredientId", "ingredientMl",
                 "ingredientName", "ingredientKind", "ingredientVolumeMl", "ingredientPrice",
                 "milkFrothed", "syrup", "iceGrams", "totalMl",
                 "customIngredients", "hasRatings", "ambientTemp", "ambientHumidity",
                 "acidity", "sweetness", "bitterness", "body", "aroma", "overall", "tastingNote", "favorite", "updatedAt"]
RECORD_DEFAULTS = {
    "batchId": 0, "timestamp": 0, "doseGrams": 0.0, "grindSetting": "", "basketType": "",
    "extractionSeconds": 0, "yieldGrams": 0.0, "agingDaysAtBrew": 0, "drinkType": "OTHER",
    "espressoShots": 1, "ingredientsJson": "[]", "customIngredients": "", "hasRatings": 1,
    "acidity": 0, "sweetness": 0, "bitterness": 0, "body": 0,
    "aroma": 0, "overall": 0, "tastingNote": "", "favorite": 0, "updatedAt": 0,
}
RATING_FIELDS = ("acidity", "sweetness", "bitterness", "body", "aroma", "overall")


def save_record(record_id, payload):
    at = now_ms()
    ensure_options("basketType", [payload.get("basketType", "")])
    ensure_options("milkType", [payload.get("milkType", "")])
    # 修改记录时间时必须按新时间重新查询温湿度；新建或未提供温湿度时也自动查询。
    old_ts = None
    if record_id:
        with get_db() as conn:
            row = conn.execute("SELECT timestamp FROM brew_records WHERE id=?", (record_id,)).fetchone()
            old_ts = row["timestamp"] if row else None
    new_ts = int(payload.get("timestamp") or at)
    ts_changed = old_ts is not None and old_ts != new_ts
    if ts_changed or (payload.get("ambientTemp") is None and payload.get("ambientHumidity") is None):
        ambient = query_ambient(new_ts)
        payload = dict(payload)
        payload["ambientTemp"] = ambient.get("ambientTemp")
        payload["ambientHumidity"] = ambient.get("ambientHumidity")
    with get_db() as conn:
        batch = conn.execute("SELECT * FROM batches WHERE id=?", (payload.get("batchId"),)).fetchone()
        if not batch:
            raise ApiError(400, "批次不存在")
        old = conn.execute("SELECT * FROM brew_records WHERE id=?", (record_id,)).fetchone() if record_id else None
        if record_id and not old:
            raise ApiError(404, "记录不存在")
        # 新记录或明确更换原料时，固化保存时的原料型号、容量和单价。
        # 编辑旧记录且原料未变时，保留原快照，不受原料表后续调价影响。
        ingredient_id = payload.get("ingredientId")
        if ingredient_id:
            ingredient = conn.execute("SELECT * FROM ingredients WHERE id=?", (ingredient_id,)).fetchone()
            same_ingredient = old is not None and old["ingredientId"] == ingredient_id and payload.get("ingredientPrice") is not None
            if ingredient and not same_ingredient:
                payload = dict(payload)
                payload.update(ingredientName=ingredient["name"], ingredientKind=ingredient["kind"],
                               ingredientVolumeMl=ingredient["volumeMl"], ingredientPrice=ingredient["price"])
            elif not same_ingredient:
                payload = dict(payload)
                payload.update(ingredientName=None, ingredientKind=None,
                               ingredientVolumeMl=None, ingredientPrice=None)
        else:
            payload = dict(payload)
            payload.update(ingredientName=None, ingredientKind=None,
                           ingredientVolumeMl=None, ingredientPrice=None)
        payload = dict(payload)
        items = payload.get("ingredients")
        if items is None:
            try: items = json.loads(payload.get("ingredientsJson") or "[]")
            except Exception: items = []
        if not isinstance(items, list): items = []
        try: old_items = json.loads(old["ingredientsJson"] or "[]") if old else []
        except Exception: old_items = []
        old_by_id = {str(x.get("ingredientId")): x for x in old_items if isinstance(x, dict)}
        normalized = []
        for item in items:
            if not isinstance(item, dict): continue
            iid = item.get("ingredientId")
            amount = float(item.get("amountMl") or 0)
            if not iid or amount <= 0: continue
            ingredient = conn.execute("SELECT * FROM ingredients WHERE id=?", (iid,)).fetchone()
            previous = old_by_id.get(str(iid)) if old and not ts_changed else None
            snapshot = ingredient_at(ingredient_history(ingredient["priceHistory"], ingredient), new_ts) if ingredient else None
            normalized.append({
                "ingredientId": int(iid), "amountMl": amount,
                "name": previous.get("name") if previous else (snapshot["name"] if snapshot else (ingredient["name"] if ingredient else str(item.get("name") or ""))),
                "kind": previous.get("kind") if previous else (ingredient["kind"] if ingredient else str(item.get("kind") or "其他")),
                "volumeMl": previous.get("volumeMl") if previous else (snapshot["volumeMl"] if snapshot else (ingredient["volumeMl"] if ingredient else float(item.get("volumeMl") or 0))),
                "price": previous.get("price") if previous else (snapshot["price"] if snapshot else (ingredient["price"] if ingredient else float(item.get("price") or 0))),
            })
        payload["ingredientsJson"] = json.dumps(normalized, ensure_ascii=False)
        first = normalized[0] if normalized else None
        payload.update(ingredientId=first["ingredientId"] if first else None,
                       ingredientMl=first["amountMl"] if first else None,
                       ingredientName=first["name"] if first else None,
                       ingredientKind=first["kind"] if first else None,
                       ingredientVolumeMl=first["volumeMl"] if first else None,
                       ingredientPrice=first["price"] if first else None)
        if payload.get("concentrateGrams") is not None and float(payload.get("yieldGrams") or 0) > 0:
            payload["espressoShots"] = round_shots(float(payload["concentrateGrams"]) / float(payload["yieldGrams"]))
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
            elif f == "espressoShots":
                v = round_shots(v)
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


# ================= 萃取建议（纯本地统计，不联网、不调用大模型） =================

RATING_DIMS = [
    ("acidity", "酸质"), ("sweetness", "甜度"), ("bitterness", "苦度"),
    ("body", "醇厚度"), ("aroma", "香味强度"), ("overall", "总评"),
]


def _avg(values):
    return round(sum(values) / len(values), 2) if values else 0.0


def _fmt(value, digits=1):
    try:
        return (("%." + str(digits) + "f") % float(value)).rstrip("0").rstrip(".") or "0"
    except Exception:
        return "0"


def _ratio_str(value):
    text = "%.2f" % float(value)
    return text[:-1] if text.endswith("0") else text


def _ratio(row):
    dose = float(row["doseGrams"] or 0)
    return float(row["yieldGrams"] or 0) / dose if dose > 0 else 0.0


def _compare_buckets(rows, value_of, buckets):
    """按分桶比较平均总评；每桶至少 2 杯、至少 2 个桶、差距 >= 0.2 分才算有结论"""
    groups = []
    for label, test in buckets:
        vals = [r["overall"] for r in rows if test(value_of(r)) and (r["overall"] or 0) > 0]
        if len(vals) >= 2:
            groups.append({"label": label, "avg": _avg(vals), "count": len(vals)})
    if len(groups) < 2:
        return None
    groups.sort(key=lambda g: -g["avg"])
    if groups[0]["avg"] - groups[-1]["avg"] < 0.2:
        return None
    return {"best": groups[0], "worst": groups[-1], "groups": groups}


def get_advice(bean_id=None):
    with get_db() as conn:
        rows = [dict(r) for r in conn.execute("""
            SELECT r.id, r.timestamp, r.doseGrams, r.grindSetting, r.basketType, r.waterTemp,
                   r.extractionSeconds, r.yieldGrams, r.preInfusionSeconds, r.pressure,
                   r.agingDaysAtBrew, r.drinkType, r.hasRatings,
                   r.acidity, r.sweetness, r.bitterness, r.body, r.aroma, r.overall,
                   r.tastingNote, r.favorite,
                   bat.id AS batchId, bat.roastDate, bat.remainingGrams,
                   bn.id AS beanId, bn.name AS beanName, bn.roastLevel, bn.recommendedRestDays
            FROM brew_records r
            JOIN batches bat ON bat.id = r.batchId
            JOIN beans bn ON bn.id = bat.beanId
            ORDER BY r.timestamp DESC
        """)]
        beans = [dict(r) for r in conn.execute("SELECT id, name, roastLevel FROM beans ORDER BY name")]

    if not rows:
        return {"available": False, "message": "还没有萃取记录，先记一杯再来要建议", "beans": beans}

    try:
        target = int(bean_id) if bean_id else None
    except (TypeError, ValueError):
        target = None
    if target is None:
        target = rows[0]["beanId"]

    bean_rows = [r for r in rows if r["beanId"] == target]
    rated = [r for r in bean_rows if r["hasRatings"] and (r["overall"] or 0) > 0]
    bean = next((b for b in beans if b["id"] == target), None) or {}
    bean_name = bean.get("name") or "未知豆子"

    result = {
        "available": bool(rated), "beanId": target, "beanName": bean_name,
        "roastLevel": bean.get("roastLevel") or "MEDIUM", "beans": beans,
        "totalRecords": len(bean_rows), "ratedRecords": len(rated), "insights": [],
    }
    if not rated:
        result["message"] = "这支豆还没有带评分的记录，先记几杯并打分，建议会更准"
        return result

    best = max(rated, key=lambda r: (r["overall"], r["timestamp"]))
    dose = float(best["doseGrams"] or 0)
    yield_g = float(best["yieldGrams"] or 0)
    active = [r for r in bean_rows if (r["remainingGrams"] or 0) > 0.05]
    active_row = max(active, key=lambda r: r["roastDate"] or 0) if active else best
    age_days = days_between(active_row["roastDate"], now_ms()) if active_row["roastDate"] else 0
    result["recipe"] = {
        "beanName": bean_name, "batchId": best["batchId"], "fromRecordId": best["id"],
        "activeBatchId": active_row["batchId"], "remainingGrams": active_row["remainingGrams"],
        "doseGrams": dose, "grindSetting": best["grindSetting"] or "",
        "basketType": best["basketType"] or "", "waterTemp": best["waterTemp"],
        "extractionSeconds": best["extractionSeconds"], "yieldGrams": yield_g,
        "ratio": round(_ratio(best), 2), "preInfusionSeconds": best["preInfusionSeconds"],
        "pressure": best["pressure"], "drinkType": best["drinkType"],
        "agingDaysAtBrew": best["agingDaysAtBrew"], "ageDays": age_days,
        "overall": best["overall"], "tastingNote": best["tastingNote"] or "",
        "estimatedCups": int((active_row["remainingGrams"] or 0) / dose) if dose > 0 else 0,
    }

    insights = result["insights"]
    if len(rated) < 3:
        insights.append({"kind": "warn", "title": "样本还少",
                         "detail": "只有 %d 杯带评分的记录，下面的对比可能只有一两杯支撑，仅供参考。记到 5 杯以上会稳很多。" % len(rated)})
    else:
        insights.append({"kind": "data", "title": "建议依据",
                         "detail": "来自这支豆 %d 次萃取中的 %d 次带评分记录；历史最高总评 %s 分。" % (
                             len(bean_rows), len(rated), _fmt(best["overall"]))})

    groups = _compare_buckets(rated, lambda r: r["extractionSeconds"] or 0, [
        ("25 秒以内", lambda v: v < 25), ("25–29 秒", lambda v: 25 <= v < 30),
        ("30–34 秒", lambda v: 30 <= v < 35), ("35 秒以上", lambda v: v >= 35)])
    if groups:
        b, w = groups["best"], groups["worst"]
        insights.append({"kind": "data", "title": "萃取时间",
                         "detail": "%s：%d 杯平均 %s 分；%s：%d 杯平均 %s 分，相差 %s 分。下次优先落在「%s」区间。" % (
                             b["label"], b["count"], _fmt(b["avg"], 2),
                             w["label"], w["count"], _fmt(w["avg"], 2),
                             _fmt(b["avg"] - w["avg"], 2), b["label"])})

    groups = _compare_buckets(rated, _ratio, [
        ("1:1.8 以内", lambda v: v < 1.8), ("1:1.8–2.2", lambda v: 1.8 <= v <= 2.2),
        ("1:2.2 以上", lambda v: v > 2.2)])
    if groups:
        b, w = groups["best"], groups["worst"]
        insights.append({"kind": "data", "title": "粉液比",
                         "detail": "%s：%d 杯平均 %s 分；%s：%d 杯平均 %s 分。当前最佳配方是 1:%s。" % (
                             b["label"], b["count"], _fmt(b["avg"], 2),
                             w["label"], w["count"], _fmt(w["avg"], 2), _ratio_str(result["recipe"]["ratio"]))})

    groups = _compare_buckets(rated, lambda r: r["agingDaysAtBrew"] or 0, [
        ("养豆 5 天内", lambda v: v <= 5), ("6–13 天", lambda v: 6 <= v <= 13),
        ("14 天以上", lambda v: v >= 14)])
    if groups:
        b, w = groups["best"], groups["worst"]
        insights.append({"kind": "data", "title": "养豆天数",
                         "detail": "%s：%d 杯平均 %s 分；%s：%d 杯平均 %s 分。这批豆现在养了 %d 天。" % (
                             b["label"], b["count"], _fmt(b["avg"], 2),
                             w["label"], w["count"], _fmt(w["avg"], 2), age_days)})

    global_rated = [r for r in rows if r["hasRatings"] and (r["overall"] or 0) > 0]
    dim_avgs = {label: _avg([r[key] or 0 for r in rated]) for key, label in RATING_DIMS[:5]}
    weakest = min(dim_avgs, key=dim_avgs.get)
    label_to_key = {label: key for key, label in RATING_DIMS}
    global_dim = _avg([r[label_to_key[weakest]] or 0 for r in global_rated])
    insights.append({"kind": "data", "title": "风味短板",
                     "detail": "这支豆的%s平均 %s 分，是五个维度里最低的；你在所有豆子上的%s平均是 %s 分。" % (
                         weakest, _fmt(dim_avgs[weakest], 2), weakest, _fmt(global_dim, 2))})

    recent, earlier = rated[:3], rated[3:6]
    if len(recent) >= 2 and len(earlier) >= 2:
        a, b = _avg([r["overall"] for r in recent]), _avg([r["overall"] for r in earlier])
        head = "最近 %d 杯平均 %s 分，之前 %d 杯平均 %s 分" % (
            len(recent), _fmt(a, 2), len(earlier), _fmt(b, 2))
        if a - b >= 0.3:
            text = head + "，高了 %s 分，当前方向是对的，先别动参数。" % _fmt(a - b, 2)
        elif b - a >= 0.3:
            text = head + "，低了 %s 分，建议先检查磨豆刻度和豆子状态，别急着大改配方。" % _fmt(b - a, 2)
        else:
            text = head + "，基本持平，表现稳定。"
        insights.append({"kind": "data", "title": "近期趋势", "detail": text})

    rec_days = bean.get("recommendedRestDays") or 0
    if rec_days and age_days < rec_days:
        insights.append({"kind": "info", "title": "养豆期提醒",
                         "detail": "这批豆现在养了 %d 天，你给它设的建议养豆期是 %d 天，还差 %d 天。" % (
                             age_days, rec_days, rec_days - age_days)})

    insights.append({"kind": "tip", "title": "想再调一点（经验建议，非数据结论）",
                     "detail": "偏薄/偏酸可试着把时间加 2 秒或粉液比提到 1:2.2；偏苦偏干则反过来缩短 2 秒或降到 1:1.9。一次只动一个变量，才能在下一次记录里看出效果。"})
    return result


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
            "ingredients": [row_to_dict(r) for r in conn.execute("SELECT * FROM ingredients ORDER BY id")],
            "records": [dict(d, espressoShots=round_shots(d.get("espressoShots")))
                        for d in (row_to_dict(r) for r in conn.execute("SELECT * FROM brew_records"))],
            "photos": photos,
            "options": [row_to_dict(r) for r in conn.execute("SELECT * FROM options ORDER BY sortOrder,id")],
            "deletions": [row_to_dict(r) for r in conn.execute("SELECT kind,entityId,deletedAt FROM sync_deletions ORDER BY id")],
            "settings": [row_to_dict(r) for r in conn.execute("SELECT * FROM settings")],
        }


def import_data(payload):
    # App 离线新建的记录没有温湿度，写回网页时按记录时间向 HA 补齐历史值；
    # 网络查询放在事务外，并限制条数与时间范围，避免拖慢同步或长时间持锁。
    records_in = payload.get("records", [])
    ambient_cache = {}
    fill_budget = 20
    for r in records_in:
        if r.get("ambientTemp") is None and r.get("ambientHumidity") is None and fill_budget > 0:
            ts = r.get("timestamp")
            if ts and 0 <= now_ms() - int(ts) <= 30 * 86400_000:
                ambient_cache[r.get("id")] = query_ambient(ts)
                fill_budget -= 1
    with get_db() as conn:
        for table in ("photos", "brew_records", "bean_components", "batches", "beans", "ingredients", "options", "sync_deletions"):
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
            conn.execute("INSERT INTO batches(id,beanId,roastDate,initialGrams,remainingGrams,purchaseChannel,purchasePrice,pricePerGram,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?)",
                         (b.get("id"), b.get("beanId"), b.get("roastDate", 0), b.get("initialGrams", 0), b.get("remainingGrams", 0),
                          b.get("purchaseChannel", ""), b.get("purchasePrice", 0), b.get("pricePerGram", 0), b.get("createdAt", 0), b.get("updatedAt", 0)))
        for ing in payload.get("ingredients", []):
            history = ing.get("priceHistory", "[]")
            if not isinstance(history, str):
                history = json.dumps(history, ensure_ascii=False)
            conn.execute("INSERT INTO ingredients(id,name,kind,volumeMl,price,priceHistory,updatedAt) VALUES(?,?,?,?,?,?,?)",
                         (ing.get("id"), ing.get("name", ""), ing.get("kind", "MILK"), ing.get("volumeMl", 0), ing.get("price", 0), history, ing.get("updatedAt", 0)))
        for r in records_in:
            vals = [r.get("id")]
            has_ratings = bool(r.get("hasRatings", True))
            ambient = ambient_cache.get(r.get("id"))
            for f in RECORD_FIELDS:
                v = r.get(f)
                if f == "ambientTemp" and ambient is not None:
                    v = ambient.get("ambientTemp")
                elif f == "ambientHumidity" and ambient is not None:
                    v = ambient.get("ambientHumidity")
                if v is None and f in RECORD_DEFAULTS:
                    v = RECORD_DEFAULTS[f]
                if f == "espressoShots":
                    v = round_shots(v)
                elif f in ("isColdWater", "milkFrothed", "favorite", "hasRatings"):
                    v = int(bool(v))
                elif not has_ratings and f in RATING_FIELDS:
                    v = 0
                vals.append(v)
            fields = ["id"] + RECORD_FIELDS
            conn.execute(f"INSERT INTO brew_records({','.join(fields)}) VALUES({','.join('?' for _ in fields)})", vals)
        # 兼容没有价格快照的旧备份：只补齐缺失值，不覆盖已有历史价格。
        conn.execute("""UPDATE brew_records SET
            ingredientName=(SELECT name FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientKind=(SELECT kind FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientVolumeMl=(SELECT volumeMl FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientPrice=(SELECT price FROM ingredients WHERE ingredients.id=brew_records.ingredientId)
            WHERE ingredientId IS NOT NULL AND ingredientPrice IS NULL""")
        for p in payload.get("photos", []):
            name = photo_name(p.get("path") or p.get("fileName") or "")
            conn.execute("INSERT INTO photos(id,recordId,path,updatedAt) VALUES(?,?,?,?)",
                         (p.get("id"), p.get("recordId"), name, p.get("updatedAt", 0)))
        for o in payload.get("options", []):
            recipe_items = o.get("recipeItems", "[]")
            if not isinstance(recipe_items, str): recipe_items = json.dumps(recipe_items, ensure_ascii=False)
            conn.execute("INSERT INTO options(id,category,value,label,color,defaultDose,recipe,recipeItems,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                         (o.get("id"), o.get("category", ""), o.get("value", ""), o.get("label") or o.get("value", ""),
                          o.get("color", ""), o.get("defaultDose", 0), o.get("recipe", "") if o.get("category") == "drinkType" else "",
                          recipe_items if o.get("category") == "drinkType" else "[]",
                          int(bool(o.get("isDefault", False))), o.get("sortOrder", 0), o.get("updatedAt", 0)))
        if payload.get("options"):
            conn.execute("INSERT INTO settings(key,value) VALUES('optionsSeeded','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        for d in payload.get("deletions", []):
            conn.execute("INSERT INTO sync_deletions(kind,entityId,deletedAt) VALUES(?,?,?)",
                         (d.get("kind", ""), d.get("entityId", 0), d.get("deletedAt", 0)))
        for s in payload.get("settings", []):
            conn.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                         (s.get("key"), s.get("value", "")))
        # 导入的记录带显式 id（App 离线新增的是负数），不会更新 sqlite_sequence；
        # 不对齐的话网页端下一次新增会拿到已被占用的 id，直接主键冲突。
        for table in ("beans", "bean_components", "batches", "brew_records", "photos", "ingredients", "options"):
            seq = conn.execute(
                "SELECT COALESCE(MAX(id), 0) FROM %s WHERE id > 0" % table).fetchone()[0]
            conn.execute("DELETE FROM sqlite_sequence WHERE name=?", (table,))
            if seq > 0:
                conn.execute("INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)", (table, seq))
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
        if path == "/api/ping": return self.send_json({"data": {"ok": True, "time": now_ms()}})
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
        if path == "/api/ingredients": return self.send_json({"data": list_ingredients()})
        if path == "/api/batches": return self.send_json({"data": list_batches()})
        if path.startswith("/api/batches/") and path.endswith("/info"):
            return self.send_json({"data": batch_info(int(path.split("/")[3]))})
        if path == "/api/records": return self.send_json({"data": list_records()})
        if path.startswith("/api/records/"):
            return self.send_json({"data": get_record(int(path.split("/")[3]))})
        if path == "/api/ambient":
            ts = query.get("timestamp", [None])[0]
            return self.send_json({"data": query_ambient(int(ts) if ts else None)})
        if path == "/api/ambient/readings":
            return self.send_json({"data": load_ambient_readings()})
        if path == "/api/ambient/readings/download":
            data = load_ambient_readings()
            body = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="coffee-ambient-readings.json"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/stats": return self.send_json({"data": get_stats()})
        if path == "/api/advice": return self.send_json({"data": get_advice(query.get("beanId", [None])[0])})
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
        if path == "/api/ambient/readings/upload":
            body = self.read_json()
            readings = body if isinstance(body, list) else body.get("readings", [])
            if not isinstance(readings, list):
                raise ApiError(400, "读数文件格式不正确")
            data = upload_ambient_readings(readings)
            return self.send_json({"data": {"count": len(data["readings"]), "updatedAt": data["updatedAt"]}})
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
        if path == "/api/ingredients": return self.send_json({"data": save_ingredients(self.read_json().get("items", []))})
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
            body = b"<h1>CoffeeVault API</h1><p>Frontend not built yet.</p>"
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
    print(f"CoffeeVault server on port {port}, data dir: {DATA_DIR}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
