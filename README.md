# 咖啡记录（网页版）

与 Android App 功能一致的网页版，部署到飞牛 NAS 上，手机/电脑浏览器均可使用，支持添加到主屏幕（PWA）。

## 功能

- 豆子档案：名称、烘焙商（填+选）、烘焙度、产地、豆种（填+选）、拼配组成豆、图片
- 批次管理：烘焙日期、初始克数、购买渠道（填+选）、剩余克数自动扣减、养豆天数、剩余次数估算
- 萃取记录：粉碗型号（填+选）、萃取参数、成品配比、六项半星评分、最多 3 张照片
- 记录筛选：按豆子、饮品类型、收藏筛选，备注搜索，一键复用上次配方
- 统计：评分趋势、各维度平均、按豆子表现、照片墙
- 数据：SQLite 数据库存在数据卷中，支持导出/导入备份

## 部署到飞牛 NAS

1. 在飞牛 NAS 上开启 Docker 功能，创建文件夹 `/docker/coffee`
2. 把本项目所有文件上传到该文件夹
3.  SSH 登录 NAS，进入该目录，执行：

```bash
cd /docker/coffee
docker compose up -d --build
```

4. 浏览器访问 `http://NAS的IP:8765`

数据保存在 `./data/` 目录（数据库 `coffee.db` + 照片 `photos/`），卸载容器不会删除。建议用飞牛的定时快照或备份任务备份该目录。

## 本地开发

```bash
# 后端
cd server && pip install -r requirements.txt && python main.py

# 前端（另一个终端）
cd web && npm install && npm run dev
```

访问 `http://localhost:5173`。

## 端口修改

编辑 `docker-compose.yml` 中的 `8765:8000`，把左边改成你想用的端口。
