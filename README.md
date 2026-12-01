# 羽毛球对阵生成器

智能匹配 · 公平对战 · 一键分享。纯前端 + Cloudflare Workers KV，免运维。

## 功能

- **随机双打**：自动生成双打对阵，保证每人对局数一致。
- **混合双打**：支持男女人数不等的场景，自动放松配对约束（不出现男双 vs 女双）。
- **单打轮转**：单打循环赛模式。
- **连续出场优化**：默认重排对局顺序，使任一选手连续出场不超过 3 场（兼顾体力）。
- **实时统计**：比分录入、胜负排名、净胜分统计。
- **单双打比赛分组**：支持单打/双打模式切换，两套名单会分别保留；可配置 4–32 个参赛项、2–8 个小组和每组晋级席位。
- **灵活小组赛与淘汰赛**：按等级自动均衡分到 A/B/C/D… 组，生成组内单循环；点击生成后立即预排 4/8/16/32 强完整签位，小组排名确认后自动填入真实选手，非 2 的幂人数会自动安排轮空。
- **签表式比赛视图**：小组总览、淘汰赛对阵、比分录入、排名与冠亚季军集中在一张响应式签表中。
- **男女让分配置**：可开关性别让分，设置每差 1 名女选手的让分和单场封顶，并在每场比赛旁实时提示。
- **签位图导出**：一键把完整小组签位与淘汰赛路径导出为高分辨率 PNG。
- **手动分组与签位编辑**：生成签表后即可点击“编辑分组与签位”，拖动或点选参赛项交换小组，也可调整首轮站位；保存后会重新生成小组赛程，并保留站位模板等待真实选手填入。
- **云同步分享**：点一下"开启云同步并分享"就把比赛存到云端并拿到分享链接；之后的改动自动同步。
- **历史记录**：首页"查看历史记录"集中管理开启过云同步或访问过的对局与比赛分组。
- **响应式设计**：适配手机和桌面端。

## 页面入口

```
index.html       ← 着陆页：三个大入口
  ├── generate.html  ← 生成新对阵
  ├── history.html   ← 查看对局/分组历史
  └── tournament.html ← 单双打灵活分组与淘汰签表

result.html      ← 对阵结果页（三种角色：local / owner / viewer）
```

## 文件结构

```
/
├── index.html              # 着陆页
├── generate.html           # 对阵生成器
├── history.html            # 对局/分组历史列表（从 KV 拉取）
├── tournament.html         # 单双打分组签表（配置、赛制规则与 KV 分享）
├── result.html             # 对阵结果页（含分享、云同步、访客视图）
├── css/
│   └── site.css            # 首页、生成、结果、历史页共享视觉系统
├── js/
│   ├── matching.js         # 匹配算法 + 连续出场约束重排
│   ├── lz-string.min.js    # URL 压缩（分享快照用）
│   ├── html2canvas.min.js  # 签位图 PNG 导出
│   ├── share.js            # 分享/云同步模块
│   ├── tournament-core.js  # 动态分组、排名、淘汰赛核心模型
│   └── tournament-page.js  # 签表页面状态与交互
├── api/
│   └── index.py            # Vercel API 与同源 KV 代理
├── tests/
│   ├── tournament-core.test.js
│   └── tournament-layout.test.js
├── cloudeflare_kv/
│   ├── worker.js           # Cloudflare Worker（KV REST API）
│   └── test.sh             # 接口调用示例
├── .nojekyll
└── vercel.json             # Vercel 部署配置（可选）
```

## 比赛分组配置

`tournament.html` 的配置模型保存在 `config` 字段：

```js
{
  format: 'singles' | 'doubles',
  entryCount: 16,
  groupCount: 4,
  qualifiersPerGroup: 2,
  candidateCount: 500
}
```

- `groups`、`groupMatches` 和 `rankingLocks` 使用动态组名 `A/B/C/D...`，不再写死 A/B 两组。
- 淘汰赛会按晋级总人数生成对应轮次；4 组 × 每组前 2 名对应 8 强签表。
- 旧版 `rulesVersion < 3` 的分享数据仍可加载，旧的 A/B 两组、前四晋级赛制会自动推断并迁移。
- `config.handicap` 保存让分开关、每名女选手分差和单场封顶。

## 连续出场约束算法

为了减轻体力负担，`Matching.generate()` 之后会对对局顺序做一次重排，目标是让任一选手的连续出场数 ≤ 3。

算法为"贪心 + 2-opt 修复"：

1. **贪心阶段**：每次从剩余对局里选一个"放进去不会让任何选手连续出场 > 3"的候选。若死锁则任选一个推进。
2. **2-opt 修复**：若仍存在违规窗口，尝试把违规位置与后面首个"不含同一人"的对局对换，最多 50 次迭代。

实测：典型 6~12 人、12~20 场的场景，100 次随机试验均能满足 ≤3 约束。4 人 k=8 这种数学不可避免的极端情况算法会"尽力"但仍返回违规结果。

点击"重排对局顺序"按钮可以再跑一次。

## 分享与云同步

### 角色

| 角色 | 进入条件 | 能力 |
|------|---------|------|
| **Local** | 从 `generate.html` 生成后到达 `result.html`（无 `#id`） | 全部编辑；点"开启云同步并分享"可保存到云端历史 |
| **Owner** | 打开自己创建的 `#id=xxx` 链接（本地 `localStorage` 标记过所有权） | 与 Local 一致；编辑自动 2.5s debounce 后同步到云端 |
| **Viewer** | 打开他人创建的分享链接 | 只读；有 `id` 时每 20s 自动轮询更新 |

### 链接格式

- 纯快照：`result.html#d=<LZString 压缩数据>`
- 云同步：`result.html#id=<短ID>&d=<快照>`（`d` 作为云端不可达时的兜底）

### 后端（Cloudflare Worker + KV）

- REST 接口：`GET / PUT / DELETE  /bad_match/<id>`
- 分组记录：`GET / PUT / DELETE /badminton_tournament/<id>`
- 分组记录会保存单双打配置、小组赛比分、确认后的排名、淘汰赛比分与晋级结果；旧分组链接会在打开时自动补齐新的赛程字段。
- 鉴权：`x-api-key` header
- Vercel 生产域名通过同源 `/api/kv/*` 代理访问 Worker，避免浏览器跨域拦截；GitHub Pages 继续直连 Worker。
- Key 白名单：仅 `bad_match/[a-z0-9]{6,32}`、`badminton_tournament/[a-z0-9]{6,32}` 格式
- 请求体上限：100 KB
- 部署：进入 `cloudeflare_kv/` 后 `wrangler deploy`（需先在 Cloudflare 控制台：绑定 KV namespace 为 `STORAGE`，设置 `API_KEY` secret）

### 免费额度说明

Cloudflare KV 免费档：读 100k/天，写 1k/天，存储 1GB。
debounce 设为 2.5s，正常使用一场比赛写入量通常在 10~30 次左右。

## 测试

```bash
node tests/tournament-core.test.js
node tests/tournament-layout.test.js
node tests/site-pages.test.js
```

## 部署

### GitHub Pages
1. 推送到 GitHub 仓库。
2. Settings → Pages，Source 选 `main` 分支、`/ (root)` 目录。
3. 保存等待部署。

### Vercel
直接导入仓库即可。

## 数据安全 & 隐私

- "我的历史"仅保存在本机 `localStorage` 里，没有账号概念——换浏览器/设备后不可见，但 KV 云端数据仍在（可通过分享链接再次访问）。
- API Key 是前端公开的；Worker 侧以 key 前缀白名单 + 体积上限做了基本防护。
