# 生活记录

[打开统计网站](https://loganhhhh-abc.github.io/life-log/) · [填写每日记录](https://github.com/Loganhhhh-abc/life-log/issues/new?template=daily.yml) · [记录一次跑步](https://github.com/Loganhhhh-abc/life-log/issues/new?template=run.yml)

手机和电脑共用的生活记录网站，使用 GitHub Pages 展示图表，用 GitHub 表单填写数据。网站使用《生活记录.xlsx》的字段与统计口径；仓库初始只包含空表头。

## 每天怎么用

1. 在网站上选日期，打开每日记录表单。入睡时间填这次起床前那一晚的时间，整晚睡眠归到起床当天。心情填 1 到 5 分。
2. 早晚可以分别提交。同一天会合并成一行，后一次提交中有值的字段会更新。留空可以稍后补填，背词填 `0` 表示确认当天背了零个。
3. 每次跑步单独提交一份跑步记录，同一天可以有多次。要订正某次跑步，在 GitHub 编辑原来的 Issue；新建表单会增加一次跑步。
4. 提交后在仓库 Actions 查看更新进度。发布成功后刷新网站，就能在手机或电脑上看到统计。两个 CSV 文件均可下载后用 Excel 打开。

## 数据与口径

- `data/daily.csv` 存每日记录；`data/runs.csv` 存每次跑步。GitHub Issues 保留原始提交。通过表单更新记录，汇总程序会重新生成这两个 CSV。
- 统计只采纳个人仓库所有者提交的表单。公开仓库的表单正文、备注、CSV 和提交历史都可公开阅读。
- 跨午夜的睡眠按次日计算。起床目标默认 06:30，刚好达到目标计为达标。起床达标率只统计填写了起床时间的日子。
- 一周从周一开始。“不玩日守住率”用守住天数除以已记录的不玩日天数。玩日超过四天时标记提示。复习完成率只纳入填写了“是”或“否”的日子。
- 走路时间按运动总时长减跑步时长计算。配速使用运动总时长，包含走路时间；跨多次跑步的平均配速按总用时除以总距离计算。
- 每日与跑步表均使用当地日历日期。没有足够数据的比率或平均值留空。

## 在 GitHub 发布

使用支持 Issues 和 Actions 的个人公开仓库，将本项目完整放在默认分支 `main` 的根目录，包括 `.github` 目录。在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。在 **Actions → 更新生活记录与网站 → Run workflow** 运行一次。首次部署成功后，Pages 设置和工作流部署结果会给出网站网址。

网站由 HTML、CSS 和 JavaScript 构成。GitHub 托管的工作流使用自带的 Python 和临时授权生成 CSV、发布静态页面。更换图表或迁移数据都可以在自己的仓库中完成。
