import os, sys, json, time, requests

sys.path.insert(0, "/config/custom_components")
from xiaomi_miot.core import xiaomi_cloud as xc

base = "/config/.storage"
ce = json.load(open(os.path.join(base, "core.config_entries"), encoding="utf-8"))
cfg = next(e for e in ce["data"]["entries"] if e.get("domain") == "xiaomi_miot")["data"]

mic = xc.MiotCloud.__new__(xc.MiotCloud)
mic.ssecurity = cfg["ssecurity"]
mic.service_token = cfg["service_token"]
mic.user_id = str(cfg["user_id"])
mic.default_server = cfg.get("server_country") or "cn"
mic.sid = cfg.get("sid") or "xiaomiio"
mic.client_id = cfg.get("device_id") or mic.get_random_string(16)
mic.useragent = xc.UA % mic.client_id
mic.http_timeout = 10
mic.attrs = {}
mic.cookies = {}
mic.session = None
mic.locale = "zh_CN"
mic.timezone = "GMT+08:00"

def request(api, data):
    url = mic.get_api_url(api)
    params = {"data": xc.MiotCloud.json_encode(data)}
    params = mic.rc4_params("POST", url, params)
    headers = {"MIOT-ENCRYPT-ALGORITHM": "ENCRYPT-RC4",
               "Content-Type": "application/x-www-form-urlencoded",
               "User-Agent": mic.useragent}
    r = requests.post(url, data=params, headers=headers, cookies=mic.api_cookies(), timeout=12)
    text = r.text
    try:
        signed_nonce = mic.signed_nonce(params["_nonce"])
        text = xc.MiotCloud.decrypt_data(signed_nonce, text)
    except Exception as e:
        print("DECRYPT_ERR", e)
    if isinstance(text, (bytes, bytearray)):
        text = text.decode("utf-8", errors="replace")
    return text

raw = request("home/device_list", {"getVirtualModel": True, "getHuamiDevices": 1,
                                    "get_split_device": False, "support_smart_home": True})
try:
    d = json.loads(raw)
    lst = (d.get("result") or {}).get("list") or []
    print("TOTAL_DEVICES", len(lst))
    for dev in lst:
        if "miaomiaoce" in str(dev.get("model", "")):
            print("MATCH", dev.get("did"), dev.get("model"), dev.get("name"))
            did = str(dev.get("did"))
            now = int(time.time())
            print("  TEMP 7d:", request("user/get_user_device_data", {
                "did": did, "key": "3.1001", "type": "prop",
                "time_start": now - 7*86400, "time_end": now, "limit": 300})[:400])
            print("  HUMI 7d:", request("user/get_user_device_data", {
                "did": did, "key": "3.1002", "type": "prop",
                "time_start": now - 7*86400, "time_end": now, "limit": 300})[:400])
            print("  TEMP 60d:", request("user/get_user_device_data", {
                "did": did, "key": "3.1001", "type": "prop",
                "time_start": now - 60*86400, "time_end": now - 30*86400, "limit": 5})[:400])
except Exception as e:
    print("PARSE_ERR", e, raw[:300])
