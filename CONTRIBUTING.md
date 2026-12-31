# 开发课程助手模块

在仓库根目录用 Node.js 运行：

```sh
node scripts/create-module.mjs library 图书馆
```

命令创建 `modules/library/` 并更新注册表，不覆盖同名目录。重新加载未打包扩展，在全屏页左下角点击「图」，右键选择「设置」。示例不需要联网或新增权限。

## 从哪里开始

- 在 `page.html` 和 `page.js` 实现功能。页面在独立 iframe 中运行，窗口标题、拖动、最大化、设置和返回由宿主管理。不要假设能访问宿主页 DOM。
- 在 `options.html` 的 `[data-options-fragment]` 中放设置。标题用 `<a data-module-options-link="library">图书馆</a>`，复选框用 `<label data-checkbox="libraryEnabled" data-checked>启用</label>`。不加 `data-checked` 表示默认不选。卡片声明 `data-open-page="page.html"` 或 `data-open-page="chat.html"` 后，模板自动追加「打开」链接，名称可用 `data-page-label` 指定。需要独立背景的行使用 `option-list-item`。
- 在 `options.js` 中注册 `init` 和 `reset`。总选项页会合并多个模块，元素 ID 请带模块前缀，CSS 限定在自己的卡片内。模板负责界面，不会自动保存设置。

## 清单与注册

`module.json` 的 `id` 对应目录名，`name` 是显示名称。新模块按需声明：

| 字段 | 用途 |
| --- | --- |
| `launcher.page` | 功能页相对路径。省略整个 launcher 则不生成入口 |
| `launcher.icon`、`launcher.color` | 模块目录内的图标、按钮背景色。未提供图标时用名称首字 |
| `launcher.defaultEnabled` | 按钮默认显示；默认为 true，修改时同步修改示例复选框及控制器默认值 |
| `options.fragment`、`options.script`、`options.style` | 设置页、控制器及可选的样式文件 |
| `files` | 其余必需资源，例如功能页引用的脚本、图片 |
| `dependencies` | 依赖模块 ID 数组 |
| `backgroundEntry` | 可选的后台入口脚本，在扩展服务工作线程中同步加载，不可使用 DOM |

修改清单后重新生成并检查，将模块目录和生成的 `core/module-registry.js` 一起提交：

```sh
node scripts/generate-module-registry.mjs
node scripts/generate-module-registry.mjs --check
```

请在完整源码仓库生成，不要在只安装了部分模块的扩展目录运行。用户运行扩展不需要 Node.js。

## 模块接口

加载 `core/module-registry.js` 后，使用 `const api = BjtuModules.forModule('library')`。

- `api.settings.get('key', fallback)`、`set('key', value)`、`remove('key')` 为异步操作，自动加模块前缀。窗口入口开关单独使用示例中的共享键。
- `api.registerOptions({ init, reset })` 同时支持独立设置页和总选项页。恢复默认时由 reset 清理模块自己的键。
- `api.openSettings()`、`api.close()` 控制当前模块窗口。独立打开时设置跳转至 options.html。
- `api.notify('内容')` 使用扩展的系统通知通道。

提交前测试独立页、总选项页、右键设置、返回、恢复默认和深浅色模式。iframe 隔离样式，不是权限沙箱；新权限、后台代码、课程平台接入仍需单独审查。不要提交密钥或个人数据。
