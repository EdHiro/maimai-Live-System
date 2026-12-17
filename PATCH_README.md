# v3 增量补丁使用方法

适用于 `maimai_Auto_Live_handtracking_v2` 项目。

1. 先完整备份当前项目目录。
2. 解压本补丁。
3. 将补丁目录中的 `index.html`、`playfield.js`、`field-monitor.js`、`contacts.js` 复制到原项目根目录并覆盖。
4. `tests/` 目录用于回归验证，可覆盖原项目对应测试文件。
5. `POV_DEBOUNCE_V3.md` 记录了本次修改细节。
6. 重新启动本地服务，并在浏览器执行强制刷新，确保加载新的脚本版本。

如果不想手动覆盖文件，直接使用完整包 `maimai_Auto_Live_pov_debounce_v3.zip`。
