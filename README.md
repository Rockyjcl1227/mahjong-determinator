# Mahjong Determinator

[![Live Demo](https://img.shields.io/badge/Live%20Demo-在线体验-000000?logo=vercel&logoColor=white)](https://mahjong-determinator.vercel.app)

[🎮 在线试玩](https://akagi-arena-mleague-ai.jcl666.chatgpt.site) · [📦 GitHub 源码](https://github.com/Rockyjcl1227/mahjong-determinator)

> 本项目采用 AGPL-3.0 许可证。公开部署修改版本时，请同时向使用者提供对应源代码。

一个可玩的四人立直麻将网页游戏。玩家可以完成整场 M.LEAGUE 规则东南战，对阵三家独立运行的麻将 AI，并选择显示实时 AI 舍牌建议或让 AI 托管自家。

## 直接运行

线上生产环境已部署至 Vercel：[https://mahjong-determinator.vercel.app](https://mahjong-determinator.vercel.app)。

本地运行需要 Node.js 20 或更高版本：

```bash
npm install
npm start
```

然后打开 `http://127.0.0.1:4173`。

## 网页游戏包含

- 完整四人摸打状态机与 136 张牌山；
- 吃、碰、大明杠、暗杠、加杠、抢杠；
- 立直、一发、荣和、自摸、流局、听牌罚符和连庄；
- 常规役、役满、符数、番数、宝牌、赤宝牌和里宝牌计分；
- 三家独立规则搜索 AI；
- 三家 AI 的当前判断、最近选择与思考状态直接显示在牌桌上；
- 玩家手牌 AI 首选舍牌、备选、向听、受入和危险度提示；
- 标准立直麻将牌面素材，包含赤五、字牌与牌背；
- AI 托管模式，可观看完整四 AI 半庄；
- 浏览器本地自动保存：刷新或重新打开会按同一洗牌种子和玩家操作恢复到原半庄，也可主动新开；
- 终局顺位、素点与 M.LEAGUE point 结算；
- 同点时共享顺位点，流局终局的供托按起家顺序分配余数。

## M.LEAGUE 配置

规则配置参考 M.LEAGUE 官方公开竞赛规则：

- 东南战，南四局结束，不设和牌止或听牌止；
- 25,000 点起始，30,000 点返还；
- 顺位点 `+50 / +10 / -10 / -30`；
- 赤五万、赤五筒、赤五索各一枚；
- 食断、后付、一发、里宝牌、杠宝牌；
- 头跳，不采用途中流局、流局满贯或击飞结束；
- 亲家和牌或荒牌流局听牌时连庄；
- 切上满贯；非役满牌型最高三倍满；役满可复合，但不采用特殊双倍役满。

官方规则：<https://m-league.jp/about/>

线下裁判判断、罚牌、黄牌和错行等人为赛场罚则不属于网页自动牌局范围。

## AI 的真实边界

当前网页对手来自成熟的规则搜索 AI，能够计算向听、受入、预期打点、副露、立直和对立直防守。三个对手拥有各自独立的牌局状态，但暂时使用同一套搜索算法，并不是三个已经分别训练完成的神经网络。

当前续局信息保存在同一浏览器的 `localStorage`，不需要账号，不会上传服务器。清理站点数据、换浏览器或换设备后不会同步；账号云存档是后续阶段的能力。

项目中的 `training/` 是另一条真实训练管线，用来学习天凤高手动作与三家隐藏手牌分布。训练检查点需要先通过校准和实战评测，之后再替换网页中的规则搜索策略；当前页面没有虚假标注为“神经网络已上线”。

## 测试

```bash
npm test
```

测试覆盖牌效率与防守基线、M.LEAGUE 规则开关、赤牌摸切、同点顺位结算，并会让四家 AI 自动完成一场完整东南战，确认能够正常终局。

Python 训练测试：

```bash
.venv/bin/python -m unittest discover -s test -p 'test_*.py' -v
```

## 训练与牌谱

- `training/prepare_dataset.py`：把 pymahjong 公开离线数据转换为内存映射分片；
- `training/train.py`：联合训练三家隐藏手牌信念头与 47 动作策略头；
- `training/continuous.py`：发现新分片后断点续训；
- `training/collect_mleague.py`：限速、缓存、去重地采集公开页面内嵌的天凤编辑器 JSON；大规模使用前仍需确认数据授权。

第三方组件的来源与许可见 `THIRD_PARTY_NOTICES.md`。
