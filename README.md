# 生活记录

[打开生活记录](https://loganhhhh-abc.github.io/life-log/) · [旧版整日表单](https://github.com/Loganhhhh-abc/life-log/issues/new?template=daily.yml) · [记录一次跑步](https://github.com/Loganhhhh-abc/life-log/issues/new?template=run.yml)

手机和电脑共用同一份记录。首页负责填写和回看，GitHub Issue 保存原始提交，GitHub Actions 更新统计网站。此仓库公开，可在 GitHub 确认前检查准备发布的文字。

## 每天怎么用

1. 在首页选日期，点 **记一项**。早上可以只填起床时间。如果还想记别的，点 **再加一项**。点 **去 GitHub 确认**，在打开的草稿里提交 Issue。
2. 晚上可选同一日期补心情。已填写的不同字段合并到同一行，同一字段以编号较大的有效 Issue 为准。留空保留之前的值。`0` 是实际数量，「否」是明确的未完成。
3. 每次跑步单独提交一份跑步记录，同一天可以有多次。要订正某次跑步，在 GitHub 编辑原来的 Issue；新建表单会增加一次跑步。
4. **记任务** 只需一句标题。任务清单列出所有待办，早先的待办也能看见。打开任务的 Issue，选择 **Close as completed**，下次更新后它会出现在 **已做**。选择 **Not planned** 后归入 **已取消**，重新打开后回到 **待办**。
5. **写日记** 只需正文，每次提交都保留为独立的一篇。在 **记录明细 → 日记** 中按日期回看。同日追加文字不会覆盖前一篇。长正文可以复制后粘贴到 GitHub。
6. 提交后可在仓库 Actions 查看更新进度。发布成功后刷新网站即可看到变化。新页面兼容已有的每日和跑步 Issue。旧版整日表单保留最初的固定字段。

## 管理记录项

打开网站的 **设置 → 在 GitHub 管理记录项**，编辑仓库根目录的 [fields.json](fields.json)。每个对象对应一个每日记录项，保存到默认分支并等待 Pages 更新后，新的配置会同时用于手机录入、历史明细和自选图。

| 想做的改动 | 操作 |
| --- | --- |
| 新增习惯 | 在数组中追加一项，给它一个新的 `id`。数量可以选整数，打卡可以选「是 / 否」。 |
| 改显示名称 | 只改 `label`，保留 `id`。新旧记录会显示在同一指标下。 |
| 停用「麦当劳」 | 给 `mcdonalds` 对象加上 `"active": false`。新表单隐藏该项，已填内容仍在明细、归档图和 CSV 中。 |
| 恢复 | 把 `active` 改回 `true`，原有历史会继续衔接。 |

例如，要记录每日阅读页数，在数组中加入这个对象。用逗号与相邻对象分隔。

```json
{"id":"reading_pages","label":"阅读页数","type":"integer","min":0,"unit":"页","aggregate":"sum"}
```

`id` 使用小写字母开头，可接小写字母、数字、下划线。`type` 可取 `time`、`integer`、`number`、`choice` 或 `text`。选项类需提供 `options` 数组。数值的每周统计默认取已填日期的均值，`"aggregate":"sum"` 会计算周总量。改变指标含义或计量单位时，新增一个 ID 并停用旧项，可以保留两套历史口径。直接移除定义也会保留历史值和 CSV 列，此时历史明细以原 ID 显示。

## 看图与导出

在 **趋势与分布** 选择指标和日期范围。数值或时刻用折线看变化，缺填日期断开；分类数据用横条比较各选项的天数；记录日历区分已填写和空白。日历里填零或选「否」也算有记录。每周视图按指标汇总数量，或统计填写过的天数。可选择每日跑步里程和配对后的睡眠时长。

| 用途 | 下载格式 |
| --- | --- |
| 放大、排版或继续编辑图形 | SVG 矢量图 |
| 发消息、贴文档，保留清晰文字 | PNG 无损图片 |
| 需要照片格式的兼容性 | JPEG 图片 |
| 网页中展示较小的图片 | WebP 图片 |
| 自己核算或重新分析 | 从页首分别下载每日、跑步、任务、日记 CSV |

## 数据与口径

- `data/daily.csv` 存每日记录，`data/runs.csv` 存每次跑步，`data/tasks.csv` 和 `data/journal.csv` 分别存任务与日记。任务记录日和关闭日分列存储，关闭日换算为北京时间。汇总程序会根据 Issues 重新生成四份 CSV。
- 统计只采纳个人仓库所有者提交的表单。公开仓库的表单正文、备注、CSV 和提交历史都可公开阅读。
- 跨午夜的睡眠按次日计算。起床目标默认 06:30，刚好达到目标计为达标。起床达标率只统计填写了起床时间的日子。
- 一周从周一开始。“不玩日守住率”用守住天数除以已记录的不玩日天数。玩日超过四天时标记提示。复习完成率只纳入填写了“是”或“否”的日子。
- 走路时间按运动总时长减跑步时长计算。配速使用运动总时长，包含走路时间；跨多次跑步的平均配速按总用时除以总距离计算。
- 每日与跑步表均使用当地日历日期。没有足够数据的比率或平均值留空。
- 文字前缀可能被电子表格识别为公式时，导出会添加保护用的单引号。网页明细沿用这一显示方式，原文保存在 Issue。

## 设计参考

| 项目 | 在本项目中的应用 |
| --- | --- |
| [Loop Habit Tracker 的记录状态](https://github.com/iSoron/uhabits/blob/dev/uhabits-core/src/commonMain/kotlin/org/isoron/uhabits/core/models/Entry.kt) | 区分漏记和明确未做，未填写的日期不进入完成率分母。 |
| [Nomie 的日志和 tracker](https://github.com/open-nomie/nomie6-oss#how-nomie-works) | 一条日志可有自由文字和不同数量的指标。这里允许只写日记、只记一项或按需追加，字段身份与显示名称分开。 |
| [Tasks.org 的快速收件箱](https://tasks.org/docs/cloud_email/) | 一句话可成为任务标题，手机录入不强制填写项目和说明。 |
| [ActivityWatch 的用户界面](https://docs.activitywatch.net/en/latest/features/user-interface.html) | 将汇总视图和逐条时间记录分开，保留能回到单条来源的入口。 |
| [Obsidian Tracker 的视图示例](https://github.com/pyrochlore/obsidian-tracker) | 按字段含义选择趋势、分布或月历，留出缺填的日期。 |
| [Plotly.js 的图片导出](https://plotly.com/javascript/static-image-export/) | 同一幅图可按使用场景导出像素或矢量文件，图内带有标题和统计期间。本站直接用浏览器生成。 |

## 在 GitHub 发布

使用支持 Issues 和 Actions 的个人公开仓库，将本项目完整放在默认分支 `main` 的根目录，包括 `.github` 目录。在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。在 **Actions → 更新生活记录与网站 → Run workflow** 运行一次。首次部署成功后，Pages 设置和工作流部署结果会给出网站网址。

网站由 HTML、CSS 和 JavaScript 构成。GitHub 托管的工作流使用自带的 Python 和临时授权生成 CSV、发布静态页面。更换图表或迁移数据都可以在自己的仓库中完成。
