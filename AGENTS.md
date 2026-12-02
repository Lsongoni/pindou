# AGENTS.md

给在本仓库工作的 AI agent 的项目说明。**先读完再动手。**

---

## 这是什么

一个纯前端的「图片转拼豆图纸」网页应用，部署在 GitHub Pages，主要在 iPhone 上使用（iPad / 桌面也已适配）。

**在线地址**：https://lsongoni.github.io/pindou/
**仓库**：https://github.com/Lsongoni/pindou

---

## 一、最重要的约束

### 1. 没有任何后端，也不要有

GitHub Pages 只能托管静态文件。所有功能（生成、编辑、拼豆进度）都跑在浏览器里，数据存 `localStorage`。

**要加新功能时，先确认能否纯前端实现。** 绝大多数需求都可以，包括图片处理、状态保存、图纸编辑。真正需要后端的只有「多设备同步」「多人协作」这类，目前没有这类需求。

### 2. 没有构建步骤

直接写 ES Module，浏览器原生加载。没有 webpack / vite / npm install。

不要引入打包工具或 `package.json` 依赖——那会破坏「改完推上去就生效」的简单性。

### 3. 不经允许不要推送

用户经常要求「先不部署」。改动完成后**只在本地 commit**，等用户明确说「推送」「部署」再 `git push`。

推送前必须确认：
```powershell
git status -sb          # 确认工作区干净
node --check src/app.js # 语法检查
```

### 4. 手机端布局不能动

`< 900px` 是主力使用场景（iPhone）。改样式时**先用 393px 宽度验证**，确认没有横向溢出、按钮可点。

---

## 二、代码结构

```
index.html              433 行   页面骨架 + 所有弹层
manifest.webmanifest             PWA 配置
src/
  app.js               1841 行   交互层：状态、事件、取色、撤销
  engine.js             720 行   算法：降采样、CIEDE2000 配色、去背景
  render.js             463 行   画布渲染 + 长图导出
  play.js               878 行   拼豆模式（全屏看图、标记、缩放）
  palette.js            531 行   色卡数据（脚本生成，勿手改）
  style.css            2079 行   全部样式（含响应式与主题）
_data/                          开发脚本，不参与部署
  serve.js                      本地预览服务器
  gen-palette.js                重新生成 palette.js
  gen-icons.js                  生成 PWA 图标
  verify-algo.mjs               算法正确性验证
  alfonse.json / mard291.json   色卡原始数据
```

### 模块职责边界

| 模块 | 该放什么 | 不该放什么 |
|---|---|---|
| `engine.js` | 纯计算，不碰 DOM | 任何 `document` / 事件 |
| `render.js` | 画到一个给定 ctx | 全局状态、事件 |
| `play.js` | 拼豆模式的全部逻辑 | 主界面状态 |
| `app.js` | 编排、状态、事件 | 底层算法细节 |

`play.js` 通过 `createPlayMode({ getState, els, toast })` 注入依赖，不直接 import app 的东西。

---

## 三、核心数据流

```
用户选图
  → rasterize()        画进离屏 canvas，最长边限制 1400px
  → downsample()       按目标网格做区域加权平均
  → applyAdjust()      亮度/对比度/饱和度
  → floodBackground()  从四边 BFS 找「真正的外部背景」
  → nearestIndex()     逐格 CIEDE2000 找最近色号
  → cleanEdges()       交界处混合色归队，消除灰边
  → removeIsolated()   清除 < 3 格的孤立碎块
  → limitColors()      若超颜色上限，把最少用的色并入最近邻
  → summarize()        统计用色与数量
  → pattern = { grid, cols, rows, counts, usedColors, total }
```

`grid` 是 `Int16Array`，长度 `cols × rows`，值为**调色板索引**，`-1` 表示空豆（不放豆）。

---

## 四、几个容易踩的坑

### 1. 颜色匹配必须用 CIEDE2000，不能用 RGB 距离

RGB 欧氏距离在肤色、低饱和区域偏差明显。现有实现在 `engine.js` 的 `nearestIndex`，用了两阶段搜索（Lab 粗筛 24 个候选 + CIEDE2000 精排）。

改动后跑 `node _data/verify-algo.mjs`，它会用 Sharma(2005) 的 8 组标准数据验证。

### 2. 去背景必须做连通性扩散

**不能只按颜色判断「是白的就挖掉」**——人物内部被描边围住的白色（脸、高光）会被误删。必须是「从图片四边 BFS，只清和外界连通的那片」。

这是用户实际报告过的 bug，改之前想清楚。

### 3. 画布像素量必须恒定

主画布渲染基准 `BASE_CELL = 18`，总像素上限 `MAX_CANVAS_PIXELS = 12e6`。

**不要在缩放时重新分配画布**。历史教训：早期按缩放级别重设 canvas，104 列 × 40 倍 × dpr3 时达到 **1.5 亿像素**，超过 iOS Safari 上限（约 1670 万），画布直接空白——用户看到的就是「放大后图和色号都没了」。

现在缩放走 CSS `transform`，GPU 合成，不重绘。

### 4. 文字字重不要写 800/900

系统中文字体（苹方、思源黑）没有 800/900，浏览器会合成**伪粗体**，笔画粘连发糊。

现有代码统一用 600/700。改用网络字体也不行——试过 DotGothic16，它不含简体中文，且只有 400 一个字重。

### 5. `startInertia` 里不能调 `stopInertia`

`stopInertia` 会把 `vx/vy` 清零，导致惯性永远不生效。用 `cancelInertiaRaf`（只停动画帧）。

### 6. 触摸手势用 pointer 事件，不用 click

`play.js` 用 `pointerdown/move/up` 统一处理鼠标和触摸，靠 8px 位移阈值区分点击与拖动。**拖动不能触发标记。**

---

## 五、验证方式

### 本地预览

```bash
node _data/serve.js 8781
# 电脑：http://127.0.0.1:8781/
# 手机（同一 Wi-Fi）：http://<本机IP>:8781/
```

### 测试脚本

`_data/` 下保留了几个基于 Chrome DevTools Protocol 的测试脚本。它们依赖 Playwright 自带的 Chromium：

```
%USERPROFILE%\AppData\Local\ms-playwright\chromium-1255\chrome-win64\chrome.exe
```

| 脚本 | 验证内容 |
|---|---|
| `verify-algo.mjs` | 纯 Node 运行，CIEDE2000 标准用例 + 色卡自反命中 |
| `test-rwd2.js` | 四种视口（手机/iPad竖/iPad横/桌面）的基础功能回归 |
| `test-final-ui.js` | 主界面核心流程 + 关键元素配色 |
| `test-bg2.js` | 去背景：连通识别、自动识别背景色、手动吸色 |
| `test-anchor.js` | 拼豆模式缩放：锚点精度、惯性、跟手 |
| `test-revert.js` | 拼豆模式：坐标显示、与上一颗同色豆的距离 |

脚本模式：启动 headless Chrome → 连 CDP → 模拟设备 → 执行操作 → 断言。

**注意几个已知的测试陷阱**（写新脚本时避开）：

- 表达式用**单行字符串**拼接，不要嵌套模板字符串，否则 PowerShell 转义会出问题
- 断言点击坐标时，要按 `rect.width / cols` 换算，因为 `getBoundingClientRect` 返回的是 transform 后的尺寸
- 测惯性要用真实时间间隔（`sleep(16)`），不要在一个事件循环里连续 dispatch
- 用完的 Chrome 要 `proc.kill()`，profile 目录用 `os.tmpdir()` 下的临时名，避免污染

**不要把测试脚本跑在用户的日常 Chrome 上。** 曾经因为用 `Get-Process chrome | Stop-Process` 清理残留进程，把用户所有浏览器窗口都关掉了。只杀带 `ms-playwright` 路径的进程，或者干脆让脚本自己退出。

### 关键回归点

改完任何东西，至少验证：

1. 手机 393px 宽度下无横向溢出
2. 选图能出图，豆数正确
3. 改网格宽度能重新生成
4. 导出长图不为空
5. `node --check` 全部通过

---

## 六、当前功能清单

### 主界面

- **网格宽度** 8–120，高度同步，可锁定宽高比
- **颜色数量上限** 2–64（是上限，不是必须用满）
- **色卡** MARD 221 / 291 色可切换
- **色彩调节** 亮度 / 对比度 / 饱和度 + Floyd–Steinberg 抖动
- **去背景** 自动识别背景色，也可从图上手动吸色
- **手动选色** 点图例里的色号选中（可多选），「换成」可改色或合并
- **撤销 / 重做** 最多 30 步，改网格会清空
- **水平镜像**
- **逐格修改** 移动 / 画笔 / 填充 / 橡皮 / 吸管 / 镜像 / 撤销 / 重做 / 缩放
- **保存图纸** 导出带标尺、网格、色号、用色清单的长图

### 拼豆模式（`play.js`）

- 全屏看图，工具条默认收起
- 点格子标记已拼（变暗），进度存 `localStorage`
- 单色筛选：只看一个颜色，其余淡化到 14%
- 坐标显示：行列号 + 与上一颗同色豆的相对方位
- 缩放手感对齐 iOS 相册：1:1 跟手、锚点精确、双指平移、惯性、橡皮筋、双击缩放

---

## 七、色卡数据

MARD 221 色（默认）与 291 色，来自 [HansBug/pindou-color-data](https://github.com/HansBug/pindou-color-data)。

**221 是 9 个系列**：A1–A26、B1–B32、C1–C29、D1–D26、E1–E24、F1–F25、G1–G21、H1–H23、M1–M15。

**291 = 221 + 6 个新系列**：P(23)、Q(5)、R(28)、T(1)、Y(5)、ZG(8)。**注意不是编号延伸，是全新字母系列**——如果用户手上只有 221 色卡，不该用 291。

`palette.js` 由 `_data/gen-palette.js` 生成，**不要手改**。改数据要改 `_data/*.json` 再重新生成。

---

## 八、写给接手者

这个项目是经过多轮迭代逐步长出来的，有几处代码是在修 bug 过程中形成的，看起来可能绕，但都有原因（关键处有注释说明历史教训）。

**动手前建议**：

1. 先读 `README.md` 和本文件
2. 用 `node _data/serve.js 8781` 起服务，实际点一遍
3. 改动前先跑一次现有测试，确认基线是绿的

**改动的黄金法则**：小步、可回滚、每步验证。这个项目的历史里，凡是一次性大改的地方，都出过问题。
