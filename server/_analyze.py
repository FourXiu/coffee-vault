import sqlite3, json, time
conn = sqlite3.connect("/home/a651568441/docker/coffee/data/coffee.db")
conn.row_factory = sqlite3.Row
cols = [r[1] for r in conn.execute("PRAGMA table_info(brew_records)")]
print("COLS", cols)
rows = [dict(r) for r in conn.execute("SELECT * FROM brew_records ORDER BY timestamp")]
print("COUNT", len(rows))
# 关键字段非空统计
for k in ["ambientTemp","ambientHumidity","doseGrams","yieldGrams","extractionSeconds","grindSetting","basketType","waterTemp","preInfusionSeconds","drinkType","timestamp"]:
    vals = [r.get(k) for r in rows if r.get(k) not in (None, "")]
    print(k, "nonnull", len(vals), "sample", vals[:5])
json.dump(rows, open("/tmp/brew_export.json","w"), ensure_ascii=False)
