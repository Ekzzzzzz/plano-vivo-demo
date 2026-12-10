# plano-vivo · 演示

[Español](README.md) · [English](README.en.md) · **简体中文** · [Português](README.pt.md)

面向房地产项目的实时地块地图。本**公开演示**使用虚构开发商“Verdal Inmobiliaria”及其虚构项目“Ciudad Verdal”。地图上的土地、价格和人物均为虚构。

| 首页 | 地图与地块详情 | 3D 沙盘 | 销售管理后台 |
|---|---|---|---|
| ![手机端首页](docs/capturas/portada-movil.webp) | ![带付款计算器的地块详情](docs/capturas/cotizador-movil.webp) | ![3D 沙盘](docs/capturas/maqueta-movil.webp) | ![Excel 导入预览](docs/capturas/panel-excel-vista-previa.webp) |

更多手机端与桌面端的 2× 截图见 [`docs/capturas/`](docs/capturas/)。

## 功能

- **实时地块地图**展示在售、已预订和已售状态及各状态的地块数。可按价格、面积、转角位置和是否正对公园筛选，可按街区和地块编号搜索，还可查看配套地点和开发分期。
- **地块详情**包括带尺寸的图纸、总价和每平方米价格。**付款计算器**通过首付和分期期限滑块即时估算月供。使用**分享**功能可生成直达地块的链接。
- **3D 沙盘**采用建筑模型风格：立体街区和地块、带人行道和林荫中央隔离带的街道、绿树成荫的公园、广场、入口门岗和配套设施，侧光投影，远处有天空和群山，并支持飞行视角浏览。沙盘按需加载。
- **为演示生成的周边环境**，出现在地图、3D 沙盘和首页中：项目位于一座不断发展的城市边缘，周边有住宅街区、林荫大道、商业、学校、公园以及带绿岸的水面，群山为背景。全部由代码生成，未使用卫星影像。
- 可从地块详情页**预约看地**。
- **销售管理后台**支持登录、修改状态和价格、导入 Excel（逐行校验并提供预览）、上传图片和查看看地预约。公开地图会在几秒内反映修改。

## 网站语言

公开网站默认使用西班牙语。语言选择器会在浏览器中记住您的选择。链接中若包含 `?lang=en`、`?lang=zh` 或 `?lang=pt`，以链接指定的语言为准。各语言的首页和地块均有独立网址，如 `/zh/` 和 `/zh/lote/S1-A-7/`。所有价格均以秘鲁索尔计价。

添加语言时，将 `web/src/textos/idiomas/es.ts` 复制为以语言代码命名的文件，并翻译其中的文案。填写在选择器中显示的语言名称及 `Intl` 区域设置。构建时会自动发现该文件，测试会将其文案键和占位参数与西班牙语参考版本进行比较。

## 技术架构

| 部分 | 技术 |
|---|---|
| 公开网站 | TypeScript、Vite 和 MapLibre GL，无前端框架 |
| 管理后台 | TypeScript 和 Vite，使用无外部依赖的自研 Excel 读写工具 |
| 函数 | Cloudflare Pages Functions（TypeScript） |
| 数据库 | PostgreSQL（生产环境使用 Supabase），启用行级安全策略，保存函数支持并发控制 |
| 项目图纸 | 使用 Python 和 Node 将 SVG/DXF 转换为 GeoJSON 并完成地理配准 |
| 底图与地形 | 演示所用底图与地形根据 Copernicus DEM 生成，详见 [CREDITOS.md](CREDITOS.md) |

访客读取由边缘函数发布的 JSON。该接口支持 `ETag` 和 `304` 响应，访客无需直接访问数据库。

## 本地运行

需要 Node 24、Python 3.14 和 Google Chrome（用于测量和截图）。

```sh
npm ci
npm run demo            # 网站 http://localhost:8080 · 后台 /admin/（演示账号：asesora@verdal.demo / verdal-demo）
npm test                # 运行所有测试
npm run demo:medir      # 测量后台修改反映到公开地图所需的时间（docs/medicion-actualizacion.md）
npm run demo:capturas   # 浏览网站与后台，将 2× 截图保存到 docs/capturas/
```

## 在 Cloudflare Pages 上的演示

`npm run build:pages` 会生成 `dist/pages`。演示后台把修改、照片和看地预约保存在每位访客自己的浏览器中。[Cloudflare Pages 配置与测试](docs/cloudflare-pages.md)（西班牙语）。

## 性能测量

- **后台修改到公开地图更新的用时**（本地）。[docs/medicion-actualizacion.md](docs/medicion-actualizacion.md)
- **手机在 4G 网络下的首次加载。** [docs/medicion-carga.md](docs/medicion-carga.md)

## 当前状态

- 上述功能均可在**本地**运行，使用嵌入式 PostgreSQL 17 及 Supabase 和 Pages 模拟器。
- 部署到 Supabase 和 Cloudflare Pages 时，管理后台和函数只需更换 URL 和密钥。仍需实现将数据库各版本推送到边缘的**发布服务**，并测量生产环境的更新时间。[borde/README.md](borde/README.md)

素材来源和许可证见 [CREDITOS.md](CREDITOS.md)。
