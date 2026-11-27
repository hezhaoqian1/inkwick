# 双人协作约定

本项目由两个 agy 同时开发，各自在自己的 git worktree 和分支上工作，通过 `main` 集成。

| | 斗场组（core） | 牌局组（cards） |
|---|---|---|
| 目录 | `D:\oss-labs\inkwick` | `D:\oss-labs\inkwick-cards`（git worktree） |
| 分支 | `dev-core` | `dev-cards` |
| 开发服务器端口 | 16773 | 16774 |
| 负责的代码 | `src/sim/core/`（RNG、时间步、实体、事件总线）、`src/sim/combat/`（移动、冲刺、武器、敌人、波次、Boss）、`src/render/`、`src/audio/`、`src/scenes/`、`tools/sim/`、构建配置与 `package.json` | `src/sim/cards/`（牌组、牌型判定、计分、灯芯、门派、蜡封、诀谱）、`src/sim/shop/`、`src/sim/meta/`、`src/ui/`（HUD、手牌、夜市、计分动画）、`src/data/`（内容数据表）、`docs/BALANCE.md` |

## 规则

1. **只改自己负责的目录**。需要对方配合的地方，写到 `docs/SYNC.md`。
2. **共享接口** `src/sim/contracts.ts` 双方都可以改，但改之前先在 `docs/SYNC.md` 说明改了什么、为什么改。
3. **提交**：只 `git add` 自己的具体路径；不要用 `git add -A` 或 `git commit -a`；不要对对方的文件做 stash、checkout、reset。小步提交，每个提交保证测试全绿。
4. **集成**：斗场组大约每 30–45 分钟把 `dev-cards` 合并进 `dev-core`，测试全绿后把 `main` 快进到这个点。牌局组每开始一个新任务前，先把 `main` 合并进 `dev-cards`。
5. **`docs/SYNC.md`**：只追加，每条写上时间和署名（斗场组 / 牌局组）。每次心跳都看一眼对方有没有留言。
6. **资源**：本机内存紧张，重活（全量测试、构建、模拟器大批量跑）同一时间只跑一个，测试并发 ≤2；开发服务器和浏览器用完就关。
