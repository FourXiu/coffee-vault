import sqlite3
import os
import json
from contextlib import contextmanager

DATA_DIR = os.environ.get("COFFEE_DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "data"))
DB_PATH = os.path.join(DATA_DIR, "coffee.db")
PHOTO_DIR = os.path.join(DATA_DIR, "photos")
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(PHOTO_DIR, exist_ok=True)

DEFAULT_SETTINGS = {
    "doseLight": 19.5,
    "doseMedium": 19.0,
    "doseDark": 18.5,
    # Home Assistant 环境温湿度接入（米家温湿度计经蓝牙网关上报到 HA）
    "haUrl": "",
    "haToken": "",
    "haTempEntity": "",
    "haHumidityEntity": "",
}

DEFAULT_OPTIONS = {
    "roastLevel": [
        ("LIGHT", "浅烘", "#E1B980", 19.5),
        ("MEDIUM_LIGHT", "中浅烘", "#C98A4B", 19.5),
        ("MEDIUM", "中烘", "#8D5524", 19.0),
        ("MEDIUM_DARK", "中深烘", "#6F3E20", 18.5),
        ("DARK", "深烘", "#3E2723", 18.5),
    ],
    "drinkType": [
        ("ESPRESSO", "浓缩", "", 0),
        ("AMERICANO", "美式", "", 0),
        ("LATTE", "拿铁", "", 0),
        ("FLAT_WHITE", "澳白", "", 0),
        ("CAPPUCCINO", "卡布奇诺", "", 0),
        ("ICED_AMERICANO", "冰美式", "", 0),
        ("ICED_LATTE", "冰拿铁", "", 0),
        ("OTHER", "其他", "", 0),
    ],
}

LEGACY_OPTION_FIELDS = {
    "roaster": ("beans", "roaster"),
    "varietal": ("beans", "varietal"),
    "processMethod": ("beans", "processMethod"),
    "purchaseChannel": ("batches", "purchaseChannel"),
    "basketType": ("brew_records", "basketType"),
    "milkType": ("brew_records", "milkType"),
}


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS beans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL DEFAULT '',
                roaster TEXT NOT NULL DEFAULT '',
                roastLevel TEXT NOT NULL DEFAULT 'MEDIUM',
                origin TEXT NOT NULL DEFAULT '',
                varietal TEXT NOT NULL DEFAULT '',
                processMethod TEXT NOT NULL DEFAULT '',
                recommendedRestDays INTEGER NOT NULL DEFAULT 0,
                isBlend INTEGER NOT NULL DEFAULT 0,
                imagePath TEXT NOT NULL DEFAULT '',
                createdAt INTEGER NOT NULL DEFAULT 0,
                updatedAt INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS bean_components (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                beanId INTEGER NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                origin TEXT NOT NULL DEFAULT '',
                varietal TEXT NOT NULL DEFAULT '',
                processMethod TEXT NOT NULL DEFAULT '',
                roastLevel TEXT NOT NULL DEFAULT 'MEDIUM',
                updatedAt INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(beanId) REFERENCES beans(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_components_bean ON bean_components(beanId);
            CREATE TABLE IF NOT EXISTS batches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                beanId INTEGER NOT NULL,
                roastDate INTEGER NOT NULL DEFAULT 0,
                initialGrams REAL NOT NULL DEFAULT 0,
                remainingGrams REAL NOT NULL DEFAULT 0,
                purchaseChannel TEXT NOT NULL DEFAULT '',
                purchasePrice REAL NOT NULL DEFAULT 0,
                pricePerGram REAL NOT NULL DEFAULT 0,
                createdAt INTEGER NOT NULL DEFAULT 0,
                updatedAt INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(beanId) REFERENCES beans(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_batches_bean ON batches(beanId);
            CREATE TABLE IF NOT EXISTS ingredients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL DEFAULT 'MILK',
                volumeMl REAL NOT NULL DEFAULT 0,
                price REAL NOT NULL DEFAULT 0,
                priceHistory TEXT NOT NULL DEFAULT '[]',
                updatedAt INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS brew_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                batchId INTEGER NOT NULL,
                timestamp INTEGER NOT NULL DEFAULT 0,
                doseGrams REAL NOT NULL DEFAULT 0,
                grindSetting TEXT NOT NULL DEFAULT '',
                basketType TEXT NOT NULL DEFAULT '',
                waterTemp REAL,
                extractionSeconds INTEGER NOT NULL DEFAULT 0,
                yieldGrams REAL NOT NULL DEFAULT 0,
                preInfusionSeconds INTEGER,
                pressure REAL,
                agingDaysAtBrew INTEGER NOT NULL DEFAULT 0,
                drinkType TEXT NOT NULL DEFAULT 'OTHER',
                espressoShots REAL NOT NULL DEFAULT 1,
                concentrateGrams REAL,
                ingredientsJson TEXT NOT NULL DEFAULT '[]',
                waterMl REAL,
                isColdWater INTEGER NOT NULL DEFAULT 0,
                milkMl REAL,
                milkType TEXT,
                ingredientId INTEGER,
                ingredientMl REAL,
                ingredientName TEXT,
                ingredientKind TEXT,
                ingredientVolumeMl REAL,
                ingredientPrice REAL,
                milkFrothed INTEGER NOT NULL DEFAULT 0,
                syrup TEXT,
                iceGrams REAL,
                totalMl REAL,
                customIngredients TEXT NOT NULL DEFAULT '',
                hasRatings INTEGER NOT NULL DEFAULT 1,
                acidity REAL NOT NULL DEFAULT 0,
                sweetness REAL NOT NULL DEFAULT 0,
                bitterness REAL NOT NULL DEFAULT 0,
                body REAL NOT NULL DEFAULT 0,
                aroma REAL NOT NULL DEFAULT 0,
                overall REAL NOT NULL DEFAULT 0,
                tastingNote TEXT NOT NULL DEFAULT '',
                ambientTemp REAL,
                ambientHumidity REAL,
                favorite INTEGER NOT NULL DEFAULT 0,
                backedUp INTEGER NOT NULL DEFAULT 0,
                updatedAt INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(batchId) REFERENCES batches(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_records_batch ON brew_records(batchId);
            CREATE TABLE IF NOT EXISTS photos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                recordId INTEGER NOT NULL,
                path TEXT NOT NULL DEFAULT '',
                updatedAt INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(recordId) REFERENCES brew_records(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_photos_record ON photos(recordId);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_deletions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                entityId INTEGER NOT NULL,
                deletedAt INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sync_deletions_entity ON sync_deletions(kind, entityId);
            CREATE TABLE IF NOT EXISTS options (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL DEFAULT '',
                value TEXT NOT NULL DEFAULT '',
                label TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '',
                defaultDose REAL NOT NULL DEFAULT 0,
                recipe TEXT NOT NULL DEFAULT '',
                recipeItems TEXT NOT NULL DEFAULT '[]',
                isDefault INTEGER NOT NULL DEFAULT 0,
                sortOrder INTEGER NOT NULL DEFAULT 0,
                updatedAt INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_options_category ON options(category, sortOrder, id);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_options_unique ON options(category, value);
        """)
        for table in ("beans", "bean_components", "batches", "brew_records", "photos"):
            try:
                conn.execute("ALTER TABLE %s ADD COLUMN updatedAt INTEGER NOT NULL DEFAULT 0" % table)
            except sqlite3.OperationalError:
                pass
        try:
            conn.execute("ALTER TABLE beans ADD COLUMN processMethod TEXT NOT NULL DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE bean_components ADD COLUMN processMethod TEXT NOT NULL DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE beans ADD COLUMN recommendedRestDays INTEGER NOT NULL DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE brew_records ADD COLUMN customIngredients TEXT NOT NULL DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE brew_records ADD COLUMN hasRatings INTEGER NOT NULL DEFAULT 1")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE options ADD COLUMN isDefault INTEGER NOT NULL DEFAULT 0")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE options ADD COLUMN recipe TEXT NOT NULL DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE brew_records ADD COLUMN ambientTemp REAL")
        except sqlite3.OperationalError:
            pass
        try:
            conn.execute("ALTER TABLE brew_records ADD COLUMN ambientHumidity REAL")
        except sqlite3.OperationalError:
            pass
        for table, column, definition in (
            ("batches", "purchasePrice", "REAL NOT NULL DEFAULT 0"),
            ("batches", "pricePerGram", "REAL NOT NULL DEFAULT 0"),
            ("brew_records", "ingredientId", "INTEGER"),
            ("brew_records", "ingredientMl", "REAL"),
            ("brew_records", "ingredientName", "TEXT"),
            ("brew_records", "ingredientKind", "TEXT"),
            ("brew_records", "ingredientVolumeMl", "REAL"),
            ("brew_records", "ingredientPrice", "REAL"),
            ("brew_records", "concentrateGrams", "REAL"),
            ("brew_records", "ingredientsJson", "TEXT NOT NULL DEFAULT '[]'"),
            ("options", "recipeItems", "TEXT NOT NULL DEFAULT '[]'"),
            ("ingredients", "priceHistory", "TEXT NOT NULL DEFAULT '[]'"),
        ):
            try:
                conn.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, column, definition))
            except sqlite3.OperationalError:
                pass
        # 旧记录没有原料价格快照：迁移时用当前已知价格补齐一次。
        # 之后修改原料价格只会影响新记录，不再回写历史记录。
        conn.execute("""UPDATE brew_records SET
            ingredientName=(SELECT name FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientKind=(SELECT kind FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientVolumeMl=(SELECT volumeMl FROM ingredients WHERE ingredients.id=brew_records.ingredientId),
            ingredientPrice=(SELECT price FROM ingredients WHERE ingredients.id=brew_records.ingredientId)
            WHERE ingredientId IS NOT NULL AND ingredientPrice IS NULL""")
        seed_options(conn)
        ensure_default_options(conn)


def ensure_default_options(conn):
    for category, value in (("drinkType", "AMERICANO"), ("roastLevel", "MEDIUM")):
        if conn.execute("SELECT 1 FROM options WHERE category=? AND isDefault=1", (category,)).fetchone():
            continue
        conn.execute("UPDATE options SET isDefault=1 WHERE category=? AND value=?", (category, value))


def seed_options(conn):
    if conn.execute("SELECT 1 FROM settings WHERE key='optionsSeeded'").fetchone():
        return
    at = int(__import__('time').time() * 1000)
    known = {(r["category"], r["value"]) for r in conn.execute("SELECT category, value FROM options")}

    def add(category, value, label="", color="", dose=0.0, order=0):
        if not value or (category, value) in known:
            return
        known.add((category, value))
        conn.execute(
            "INSERT INTO options(category,value,label,color,defaultDose,isDefault,sortOrder,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
            (category, value, label or value, color, dose,
             1 if (category, value) in (("drinkType", "AMERICANO"), ("roastLevel", "MEDIUM")) else 0,
             order, at),
        )

    for category, items in DEFAULT_OPTIONS.items():
        for index, (value, label, color, dose) in enumerate(items):
            add(category, value, label, color, dose, index)

    for category, (table, column) in LEGACY_OPTION_FIELDS.items():
        rows = conn.execute("SELECT DISTINCT %s AS v FROM %s WHERE %s!='' ORDER BY v" % (column, table, column))
        for index, row in enumerate(rows):
            add(category, row["v"], order=index)
    for category, column in (("varietal", "varietal"), ("processMethod", "processMethod")):
        rows = conn.execute("SELECT DISTINCT %s AS v FROM bean_components WHERE %s!='' ORDER BY v" % (column, column))
        for row in rows:
            add(category, row["v"])

    conn.execute("INSERT INTO settings(key,value) VALUES('optionsSeeded','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value")
