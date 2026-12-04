> **Date / Revised**: 2026-12-03

# 词法检索回表未截断导致线上 30s 超时与诊断增强

## 1. 背景与现象

线上（`void-terminal.sorayama.moe`，hosted 模式，7.7 GiB RAM，只读 SQLite + SquashFS 快照 `agd-a311cd77d7da-ea3801a207f3`，1,560,947 文档 / 1,697,353 chunks）在 2026-12-03 的 11 次对话请求中失败 9 次，前端统一提示「暂时无法读取知识库，请稍后重试。」（`KNOWLEDGE_UNAVAILABLE`）。失败均发生在首次 `POST /v1/search` 触发 `knowledge.ts` 的 30s 超时后中止并回退预留额度；容器、内存（6.7 GiB 可用）、磁盘（48%）与 `/api/status` 均健康。

## 2. 根因分析

1. **回表前无候选截断**：`CatalogStore.search` 的 `token_matches` 子查询对最多 64 个 token 聚合 `GROUP BY chunk_id` 后直接 `CROSS JOIN chunks c CROSS JOIN documents d` 随机回表，再做长度归一化并 `LIMIT 200`。长问句或多轮追问拼接上下文易累积 10 万～25 万 postings，引发数万～十余万次随机 B-tree 回表。
2. **高频噪声词与二元残片**：`retrieval.py` 原中文停用词表仅 35 词，未覆盖常见问句虚词及切词残片（如 `为什`、`有什`、`是什`、`不是`、`没有`、`就是`、`知道`、`现在`、`已经`、`应该` 等），且查出 `frequencies` 后未对超高频低权重噪声词做剪枝。
3. **SquashFS 读放大与极小连接缓存**：18.7 GB 未压缩 SQLite 封装在 `zstd -6`、`128 KiB` 块大小的 SquashFS 镜像中，每次只读查询新建连接且沿用 SQLite 默认 2 MiB `cache_size`。
4. **可观测性缺口**：`knowledge()` 超时时未记录结构化慢请求/超时日志，且将 `TimeoutError` 与服务不可用混同为 `KNOWLEDGE_UNAVAILABLE`；`/v1/search` 服务端亦无慢查询告警日志。

## 3. 核心改动（无需重建 18 GB 不可变快照）

- **`services/knowledge/knowledge/store.py`**：
  - 在 `CatalogStore._connect` 对 `self.readonly` 连接设置 `PRAGMA cache_size=-65536`（64 MiB，不盲目开启大 `mmap_size`）。
  - 新增 `CatalogStore._prune_lexical_tokens`：在存在高区分度低频词时剪枝超高频噪声 token（≥10% DF 且 ≥200 postings，或多选词场景下 ≥1.5% DF 且 ≥10× 最稀疏选词频次）；当全部 token 均为高频词时完整保留，绝不剪空。
  - 在 `CatalogStore.search` 中对 `token_matches` 增加 `ORDER BY hits DESC, chunk_id LIMIT ?` 并按 `LEXICAL_CANDIDATE_STAGES = (2000, 10000, 25000)` 分阶段扩容：先取 Top-2000 回表过滤，仅当可能匹配 postings 超出当前上限且过滤结果不足目标阈值时才扩容，兼顾窄 `types` / 跨语言共用词召回与单次查询上界，同时保持 `tokens_covering_lookup` 索引计划、`'SELECT c.id, matched.hits'` 形态及 PostgreSQL 兼容。
- **`services/knowledge/knowledge/retrieval.py`**：
  - 扩充 `CHINESE_QUERY_STOPWORDS`，过滤常见问句虚词与二元切词残片（如 `为什`、`有什`、`是什`、`了什`、`我们`、`不是`、`没有`、`可以`、`就是`、`知道`、`现在`、`已经`、`应该`、`如果`、`但是`、`所以`、`因为` 等），不误伤角色与专有名词（如 `派蒙`）。
- **`services/knowledge/knowledge/catalog_router.py` & `app.py`**：
  - `CatalogRouter` 以 `threading.Lock` + 有界 `OrderedDict`（上限 8）缓存通过 `lstat`/非符号链接校验的只读 `CatalogStore` 实例，并在文件缺失或校验失败时淘汰缓存；`create_app` 在 `api.state.catalog_router` 上复用路由器实例。
  - `app.py` 在 `/v1/search` 为耗时 ≥ 2000ms 的请求记录 `Slow knowledge search duration_ms=... tokens=... returned=... total=...` 警告日志，不记录 query 原文或鉴权 token。
- **`apps/web/src/lib/server/knowledge.ts`**：
  - 对慢请求（≥ 2000ms）与超时/网络异常输出 JSON 结构化 `console.warn` 日志（仅含去除 query string 后的路径、耗时、超时上限、错误类型名，不记录 token、请求体或用户输入）。
  - 将内部 `AbortSignal.timeout` 触发的 `TimeoutError` 映射为 `AppError("TIMEOUT", ..., 503, true)`（前端对应“请求超时，请重试或缩小问题范围。”），非超时连接/503 故障继续返回 `KNOWLEDGE_UNAVAILABLE`。

## 4. 验证与边界

- **TDD 回归测试**：
  - `services/knowledge/tests/test_retrieval.py`：新增高频干扰长问句（修改前在 40 万 VM 步数上限内直接 `interrupted`，修改后稳定通过且命中 `tokens_covering_lookup` 与 `LIMIT 2000`）、窄 `types=['book']` 过滤分阶段扩容、跨语言共用词分阶段扩容、全高频词不剪空与中文虚词残片过滤 5 项测试。
  - `services/knowledge/tests/test_catalog_routing.py`：验证只读归档 `PRAGMA cache_size <= -32768` 与 `CatalogRouter` 线程安全复用/缺失淘汰。
  - `services/knowledge/tests/test_api.py`：验证 `/v1/search` 慢查询告警输出关键指标且不泄露 query 原文或 token。
  - `apps/web/tests/knowledge.test.ts`：验证超时映射为 `TIMEOUT`、非超时保持 `KNOWLEDGE_UNAVAILABLE`、慢请求告警及敏感信息脱敏。
- **全量测试结果**：
  - `services/knowledge` 全量 `pytest`：551 passed, 9 skipped, 19 subtests passed。
  - 独立临时 `pgvector/pgvector:pg17` 容器实测 `test_store_postgresql.py`：7/7 passed（验证后已移除容器）。
  - `npm run typecheck` 通过；Web 全量 `npm test`：37/37 文件，803 passed, 2 skipped（缺少本地可选地图数据）。
  - `eval` 评估器单测 10/10 passed，`scripts/test_catalog_*.py` 36/36 passed。
- **未在本次本地执行的边界**：
  - 当前开发机不含本地全量 `data/catalog.sqlite` 与生产 SSH 凭证，因此未在本地对 18 GB 完整快照运行 `scripts/evaluate-retrieval.py`；待部署到生产或挂载完整只读快照后，可直接用 `scripts/evaluate-retrieval.py` 对照基线（natural doc hit@10 76/84、excerpt hit 74/84、title 15/16）复测召回与 p50/p95/max 延迟。
  - 后续若需进一步降低新快照的 SquashFS 随机读放大，可在压测后评估调整 `scripts/catalog_refresh.py` 第 447 行的 `mksquashfs` 块大小（`-b 32768` 或 `16384`）及压缩算法（如 `lz4`），本次不改动已有归档。
