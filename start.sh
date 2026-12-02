#!/bin/bash
cd /home/a651568441/docker/coffee
export COFFEE_DATA_DIR=/home/a651568441/docker/coffee/data
export TZ=Asia/Shanghai
export PORT=8765
pkill -f "server/main.py" 2>/dev/null || true
sleep 1
setsid python3 server/main.py > coffee.log 2>&1 < /dev/null &
disown
sleep 3
echo "=== log ==="
cat coffee.log
echo "=== process ==="
ps aux | grep "[m]ain.py"
echo "=== test ==="
curl -s -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:8765/api/settings
