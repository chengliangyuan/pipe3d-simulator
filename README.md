# 管道 3D 模拟器（Pipe 3D Simulator）

输入坐标点，一键生成 3D 管路模型。为**管道预制**而做：摆管路走向看效果、把管道放到工作台姿态上测角度、照二面角旋向弯管不弯反。

## 功能

- **坐标录入**：绝对坐标 / 相对坐标（增量）两种模式，实时预览基准点与新段长度；支持三通分支（独立颜色）
- **3D 查看**：旋转 / 缩放 / 平移（触屏手势齐全），管道长度、管道角度、辅助线（分量虚线）、辅助线长 / 角、节点号、XYZ 坐标轴开关，管径 10–100 mm、标注大小、主管道颜色可调
- **弯制模式**：点选管段 → 两段水平放置（放上工作台后辅助线与角度按新姿态重算）；三段创建双平面，**二面角带旋向**（顺时针 / 逆时针，视角约定：站在前一个弯头处沿中段管望向后一个弯头），带方向弧箭头
- **翻转模式**（给管道预制用的）：管子上了工作台，得翻来覆去摆姿势。这个模式就是先在手机里把模型翻成你想要的样子——点两段管子，给每段指定一条要对齐的轴线（X、Y、Z 你说了算），点「执行翻转」，整根管子就照着翻过去。翻完之后，辅助线和角度全部按新姿势重新算好：你在工作台上把真管子翻成这个姿势，照着屏幕上的数去量、去弯就行，不用再自己换算
- **橡皮擦**：逐个点掉不需要的标注（长度 / 角度 / 辅助线数据 / 二面角），关橡皮擦或点重置全部恢复
- **项目管理**：每组坐标独立保存（带草稿自动暂存）、已保存列表、JSON 导入 / 导出，数据存浏览器本地

## 演示视频

下面这段是实机录屏：转着看模型、弯制模式建双平面看二面角，最后是翻转模式——选两段、给每段指定要对齐的轴线，翻完之后角度按新姿势重新算。点封面就能看（1 分 18 秒）：

[![翻转模式演示](docs/flip-mode-poster.jpg)](https://github.com/chengliangyuan/pipe3d-simulator/releases/download/v1.3.11/flip-mode-demo.mp4)

Windows 桌面版的界面（功能和手机版完全一致，屏幕大、看得更清楚）：

![Windows 桌面版界面](docs/screenshot-windows.jpg)

## 下载与使用

当前版本 **v1.3.11**，下面是直达下载链接，点击即下载：

### Windows

[⬇ 下载 Windows 安装包（3D.Setup.1.3.11.exe，约 85 MB）](https://github.com/chengliangyuan/pipe3d-simulator/releases/download/v1.3.11/3D.Setup.1.3.11.exe)

下载后双击运行，按向导安装，可自选安装目录，桌面自动生成快捷方式。

### Android

[⬇ 下载安卓安装包（pipe3d-simulator.apk，约 4 MB）](https://github.com/chengliangyuan/pipe3d-simulator/releases/download/v1.3.11/pipe3d-simulator.apk)

下载后在手机上打开 APK 安装（需允许「安装未知应用」）。已签名，后续版本可直接覆盖升级，不丢数据。

### 其他方式

- **懒猫微服应用**：在懒猫微服中安装「管道3D模拟器」（包名 io.github.liuan365.pipe3d），手机直接打开
- **直接跑网页版**：`app/` 是纯静态文件，用任意静态服务器打开 `app/index.html` 即可（ES 模块需要 http(s) 协议，不能直接双击 file:// 打开）
- 历史版本见 [Releases](https://github.com/chengliangyuan/pipe3d-simulator/releases)

## 技术

纯静态网页应用：原生 JavaScript ES 模块 + [Three.js](https://threejs.org/)（已内置于 `app/vendor/`，运行时无外部网络依赖）。Windows 版用 Electron 打包，Android 版用 Capacitor 打包，构建全部走 GitHub Actions（见 `.github/workflows/release.yml`）。

## 开发者

袁成亮 · yuanchengliang2012@fxmail.com

## 许可

[MIT](LICENSE)
