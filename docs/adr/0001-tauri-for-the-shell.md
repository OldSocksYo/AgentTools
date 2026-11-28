# 外壳用 Tauri，编辑用网页里的源码编辑器

常驻程序要扫目录、算哈希、复制 skill、注册全局快捷键，并编辑带围栏代码的 Markdown。决定用 Tauri：这些本机动作放在 Rust 里，窗口是网页，编辑器是 CodeMirror 的源码模式。曾考虑 Slint 以换更小的内存，但没有现成的 Markdown 源码编辑，最后仍要嵌一个网页视图，Slint 的理由就不成立了。
