# 06: 登记 Agent 并只读扫描

**What to build:** 在这台电脑登记 Agent 之后，Skill 页能看到该槽位里的 skill，并标出来源。扫描只读，不往目录里写。外部和只在本机默认折起。Cursor 会标明它还会读取通用 Agent。

**Blocked by:** 01: 打开就看到空的提示词页

**Status:** resolved

- [x] 预置目录里已经有内容的，才被拿出来登记；空目录或不存在的不自动出现
- [x] 可以手填显示名、目录，以及可管理或只读，从而登记一个没有预置的 Agent
- [x] 一个槽位时，点 Agent 就是点那个目录；多个槽位列在该 Agent 下面
- [x] 槽位里的 skill 标成只在本机或外部；锁文件里有名字的算外部
- [x] 外部和只在本机两组默认折叠，并能按当前目录过滤名称
- [x] Cursor 的登记写明还会读取通用 Agent；同名出现在这两个会被一起读到的槽位时有标记
- [x] 项目里的 skill、编辑器自带 skill 不在默认扫描里
- [x] 扫描之后槽位目录的内容不变

## Comments

预置建议、登记和只读扫描在 `agenttools-core` 的 `agent.rs`，Skill 页只渲染返回值。空目录和缺失目录不会进档案。锁文件 `skills-lock.json` 里的名字标为外部。扫描测试核对了槽位字节不变。`cargo test -p agenttools-core` 报 18 通过。
