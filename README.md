# 小豆格 · PIXEL BEAD STUDIO

把任意图片一键转成 **MARD 色号拼豆图纸** 的纯前端网页。上传图片 → 自动生成 → 保存图纸，全程在本机浏览器完成，图片不会上传到任何服务器。

**在线使用：<https://lsongoni.github.io/pindou/>**

## 功能

- **两种色卡**：MARD 221 色（小红书 / 店内最常见的 A1–M15 体系，默认）与 MARD 291 色（完整版）
- **网格宽度**：8–80 列可调，锁定宽高比时按原图自动算行数
- **色彩调节**：亮度 / 对比度 / 饱和度，配 Floyd–Steinberg 抖动模拟过渡色
- **白底变空豆**：纯白背景留空不放豆，省豆且成品干净
- **双预览模式**：「图纸」看纯色格子、「豆子」看带孔圆豆的成品效果
- **保存图纸**：导出带标尺、网格、色号、用色清单的高清长图
- **导出清单**：CSV 购豆清单，含色号、HEX、数量、占比
- **移动端优先**：针对 iPhone 尺寸优化，可添加到主屏幕当 App 用

## 算法

颜色匹配用的是 **CIEDE2000** 色差公式（CIE 2000 标准），而不是简单的 RGB 欧氏距离——后者在视觉上偏差明显，尤其在肤色和低饱和区域。

流程是：

1. 图片画进离屏 canvas，最长边限制 1400px 控制内存
2. 按目标网格做**区域加权平均降采样**（box filter，按像素覆盖率逐格累加，比浏览器缩放更稳定）
3. 逐格转换到 **CIE Lab** 空间，用 CIEDE2000 在色卡里找最近色
4. 可选：Floyd–Steinberg 误差扩散抖动

匹配搜索做了两阶段优化：先用 Lab 欧氏距离粗筛出 24 个候选，再对候选跑 CIEDE2000 精排。221 色时每格只做 ~24 次昂贵计算而非 221 次，手机端也能即时响应。

正确性已验证：CIEDE2000 通过 Sharma (2005) 全部 8 组标准测试数据；221 色与 291 色的自反命中率均为 100%。

## 色卡数据

来自公开色卡数据仓库 [HansBug/pindou-color-data](https://github.com/HansBug/pindou-color-data)：

| 系列 | 来源目录 | 色数 |
| --- | --- | --- |
| MARD 221 色 | `mard-221-alfonse-doudou`（Alfonse + 豆豆工坊核对版） | 221 |
| MARD 291 色 | `mard-291-github`（完整版） | 291 |

221 色完全被 291 色覆盖。两套公开的 221 数据源之间有 77 个色值不一致，本项目采用社区推荐的 Alfonse 核对版。

> ⚠️ **HEX / RGB 都是屏幕参考值，与实物豆子存在色差。** 严谨对色请以手边实体色卡为准。

## 本地运行

纯静态站点，没有任何构建步骤和依赖。因为用了 ES Module，需要起个本地服务（不能直接双击 `index.html`）：

```bash
node _data/serve.js 8781
# 打开 http://127.0.0.1:8781/
```

或者任意静态服务器：

```bash
python -m http.server 8781
```

## 项目结构

```
index.html              页面骨架
manifest.webmanifest    PWA 配置
src/
  app.js                交互层
  engine.js             降采样 / CIEDE2000 匹配 / 抖动
  render.js             画布渲染与长图导出
  palette.js            色卡数据（由脚本生成）
  style.css             样式
icons/                  PWA 图标
_data/                  开发脚本（不参与部署）
  gen-palette.js        从原始色卡数据生成 palette.js
  gen-icons.js          生成 PWA 图标
  serve.js              本地预览服务器
  verify-algo.mjs       算法正确性验证
```

## 部署

推送到 `main` 分支后，在仓库 Settings → Pages 选择 **Deploy from a branch** → `main` / `root` 即可。`.nojekyll` 已包含，避免 GitHub 的 Jekyll 处理干扰。

## 许可

代码 MIT。色卡数据版权归原作者与数据仓库所有，仅作参考色值使用。
