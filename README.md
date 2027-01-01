# 以此晓星的信

一个纯静态的小网站：打开先是「以此 / 晓星 / 的信」和「接收」按钮；在正确的时间点「接收」，会看到一张壁纸和一封信。17:00–19:00 是晚霞与船的照片，19:00–23:00 是星空鲸鱼与「你错过了大肥鱼的信」。不需要服务器、数据库，也没有背景音乐。

发布后的网址（仓库名要用 `yicixiaoxing.github.io`）：

**https://yicixiaoxing.github.io/**

## 打开以后会发生什么

- **时间规则一律按北京时间（UTC+8）**，和访问者自己在哪个国家、手机时区怎么设无关。
- 每天 **17:00:00.000 到 19:00:00.000 之前**（17:00 算，19:00 整不算）点「接收」：显示晚霞照片，文字是「祝2027年的你一路走好」。
- 每天 **19:00:00.000 到 23:00:00.000 之前**（19:00 算，23:00 整不算）点「接收」：显示星空鲸鱼壁纸，文字是「你错过了大肥鱼的信」；整幅鲸鱼、灯塔和月光都会保留，电脑上文字在画的左侧，手机上在画的下方。
- 其他时间点「接收」：不显示照片，只显示「希望能在合适的时间与你遇见，请以后再来吧」。
- 封面和等待页有**白天版**和**黑夜版**：按北京当天的日出、日落时刻自动选择；日出时换成白天版，日落时换成黑夜版。
- 「错过」页始终是深蓝星空配色，不随白天黑夜换色。
- 页面一直开着也会自己变：到 17:00、19:00、23:00、日出、日落时自动更新，不用刷新。
- 除「接收」和「返回封面」外没有别的功能；电脑、平板、手机横屏竖屏都能看。

## 在电脑上直接看

直接双击 `index.html` 就能看。也可以在文件夹里开终端运行：

```text
python -m http.server 8000
```

然后浏览器打开 `http://localhost:8000/`。看完按 `Ctrl+C` 停掉。

如果想马上预览某个时刻的样子，可以在浏览器的开发者工具控制台（F12 → Console）里输入：

```js
Date.now = () => new Date('2027-01-01T17:30:00+08:00').getTime();
window.dispatchEvent(new Event('focus'));
```

再点「接收」就会按假时间显示。看完**刷新页面**就回到真实时间。这个办法只在浏览器里临时改时间，网站本身没有留后门。

把上面的 `17:30` 改成 `20:00` 再点「接收」，就能预览鲸鱼页；改成 `23:30` 则是等待页。

## 想改内容去哪里改

| 想改什么 | 去哪里改 |
| --- | --- |
| 晚霞上的那句话、错过页的话、等待时的话、网页标题、年份 | `index.html`（搜索「祝2027年」「你错过了」「希望能在合适」「2027」） |
| 换晚霞照片 | 用新照片覆盖 `assets/wallpaper.jpg`，保持文件名不变最省事；新照片比例差别很大时，可能要顺手调 `css/style.css` 里的 `object-position` 和文字的 `padding-bottom` |
| 换鲸鱼壁纸 | 用新图覆盖 `assets/wallpaper-whale.jpg`（现在是 500×656 的竖图）；如果想保留完整的鲸鱼和灯塔，保持竖图比例最合适 |
| 几个时段显示什么 | `js/letter-clock.js` 顶部的 `LETTER_START = 17 * HOUR`、`LETTER_END = 19 * HOUR`，以及 `MISSED_START = 19 * HOUR`、`MISSED_END = 23 * HOUR` |
| 白天版、黑夜版的各种颜色 | `css/style.css` 顶部的 `:root` 和 `html[data-theme="day"]` 变量 |
| 字的大小、手机/横屏排版 | `css/style.css` 里的 `clamp(...)` 和各段 `@media` |
| 白天的日出日落算法 | `js/letter-clock.js`（按北京经纬度计算，算法改写自 BSD-2-Clause 许可的 SunCalc） |

改完以后刷新页面；按 `Ctrl+F5` 强制刷新能看到新样式。如果是已经发布的网站，改完提交后等一两分钟再刷新。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `index.html` | 页面的骨架：封面、晚霞照片页、鲸鱼「错过」页、等待页四块区域，以及文字内容 |
| `css/style.css` | 全部样式：白天/黑夜天空、山、太阳、月亮、按钮、晚霞照片排版、鲸鱼海报排版、动画和手机适配 |
| `js/letter-clock.js` | 纯时间规则：北京时间 17:00–19:00 晚霞、19:00–23:00 错过、其余时间等待，以及北京的日出日落、距离下次变化还有多久 |
| `js/app.js` | 点击「接收」「返回封面」、切换区域、主题和定时器 |
| `assets/wallpaper.jpg` | 晚霞、远山、湖面和小船的照片（原图） |
| `assets/wallpaper-whale.jpg` | 星空、鲸鱼与灯塔的竖版壁纸（500×656） |
| `favicon.svg` | 浏览器标签页上的小信封图标 |
| `tests/letter-clock.test.mjs` | 时间规则的自动测试（8 项） |
| `tests/ui-check.mjs` | 真浏览器自动检查脚本，不需要时可删，不影响网站 |
| `.nojekyll` | 告诉 GitHub Pages 不用 Jekyll 处理这个网站 |
| `.gitignore` | 本地测试截图、系统临时文件不上传 |

网站没有使用外部字体库、统计代码或广告，运行时不会向别的网站发请求；所有文件都在这个文件夹里。

## 自动测试

需要安装 Node.js（建议 22 或 24）。在这个文件夹里打开终端：

```text
node --test tests/letter-clock.test.mjs
```

这次结果：8 项全部通过。它检查 17:00、19:00、23:00 的边界毫秒、时区写法、跨天跨年、北京日出日落时间、主题边界、下一次变化倒计时。

```text
node tests/ui-check.mjs --out tests/screenshots
```

它会在后台启动一个无窗口的 Microsoft Edge（不打扰你正常用的浏览器），打开真实页面，模拟不同时间、不同屏幕尺寸，检查排版、按钮、返回、键盘焦点、自动切换和动画，并保存截图到 `tests/screenshots`。需要本机有 Edge；装在别处可以用环境变量 `EDGE_PATH` 指定。这次结果：40 项全部通过，32 张截图；尺寸包括 320×568、390×844、820×1180、844×390、667×375、568×320、1024×768、1366×768、1440×900、1920×1080。鲸鱼页还会额外测量“画真正画出来的区域”，确认文字没有压到鲸鱼、灯塔或月亮上。

如果提示找不到 `node`，说明 Node 没加进系统环境变量：这台电脑上本次使用的是 DSH 自带的 Node（路径在 `.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`），把上面命令里的 `node` 换成它的完整路径即可，不需要为了看网站专门重装。

## 第一次发布到 GitHub Pages

仓库名必须正好是 **`yicixiaoxing.github.io`**（就是你的用户名加 `.github.io`），这样网址才是 `https://yicixiaoxing.github.io/`。

1. 登录 GitHub，点右上角 **+** → **New repository**。
2. Repository name 填 `yicixiaoxing.github.io`，选 **Public**，不要勾选 “Add a README file”（我们已经有自己的 README），点 **Create repository**。
3. 在新仓库页点 **uploading an existing file**。把本文件夹里的这些东西全部拖进去：`index.html`、`favicon.svg`、`README.md`、`.nojekyll`、`.gitignore`，以及 `assets`、`css`、`js`、`tests` 四个文件夹。确认列表里 `index.html` 在仓库最外层（不是套在 `yicixiaoxing.github.io/yicixiaoxing.github.io/` 里），然后点 **Commit changes**。
4. 点仓库上方 **Settings** → 左侧 **Pages** → Build and deployment 的 Source 选 **Deploy from a branch**，Branch 选 **main**、文件夹选 **/(root)**，点 **Save**。
5. 等 1–3 分钟，打开 **https://yicixiaoxing.github.io/**。手机也打开同一个网址看看。

以后想改文字：在 GitHub 仓库里点开 `index.html` → 右上角铅笔图标 → 改完 Commit changes，等一两分钟刷新。

### 如果打不开或样子不对

- **404**：确认仓库名一字不差，且 `index.html` 在仓库最外层；去 Settings → Pages 看看有没有显示 “Your site is live at …”。
- **只有文字没有样式/照片**：多半是 `css`、`js`、`assets` 没有按照原文件夹结构上传；重新上传这些文件夹并提交。
- **网址能打开但很慢**：GitHub Pages 的服务器在国外，国内不同网络打开速度不一样，有时要等几秒；过一会儿再试。以后若想更快，再考虑国内云服务备案，不是现在必须做的。
- **`.nojekyll` 没传上去**：在 Windows 资源管理器里它可能显示成不好重命名的文件；没上传也不影响网站正常工作，可以暂时不管。
- **修改后没变化**：等一分钟，再按 `Ctrl+F5` 强制刷新；GitHub 的部署状态可以在仓库的 **Actions** 页看到。
