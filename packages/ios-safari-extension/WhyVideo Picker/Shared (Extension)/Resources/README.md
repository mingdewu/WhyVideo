# WhyVideo 素材选片助手（Chrome / Edge / Arc & iPhone Safari 扩展）

配合 WhyVideo 工作台（支持 `https://whyvideo.deonnywu.com` 与本地 `http://localhost:4200`）分镜台的 **Pexels / Google 视频选片** 使用，支持一键提取 1080p 直链、读取视频当前播放时间并自动回填到对应分镜。

## 一、桌面 Chrome / Edge / Arc 安装

1. 打开 `chrome://extensions/`
2. 打开右上角 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择 `packages/pexels-picker-extension`

## 二、iPhone Safari 原生扩展安装（Xcode）

已预生成 Xcode 工程：`packages/ios-safari-extension/WhyVideo Picker/WhyVideo Picker.xcodeproj`

1. 用 Xcode 打开 `WhyVideo Picker.xcodeproj`
2. 在左侧选中项目，分别给 **WhyVideo Picker (iOS)** 和 **WhyVideo Picker Extension (iOS)** 两个 Target 的 **Signing & Capabilities** 选择你的 Apple ID / Team（如有需要可修改 Bundle Identifier）
3. 用数据线或无线调试连接 iPhone，顶部设备选择你的 iPhone，点击 **▶ Run** 安装到手机
4. 在 iPhone 上打开 **设置 → App → Safari 浏览器 → 扩展 → WhyVideo Picker**：
   - 打开 **允许扩展**
   - 将权限设为 **所有网站：允许**（用于 Pexels / Google / 视频源站页面读取播放进度并回填至 `https://whyvideo.deonnywu.com`）

### 修改扩展代码后同步到 Xcode

```bash
npm run safari:sync
```

## 三、iPhone 主屏幕 App（PWA）用法

1. 在 iPhone Safari 打开 `https://whyvideo.deonnywu.com`
2. 点击底部 **分享** 按钮 → 选择 **添加到主屏幕** → 点击 **添加**
3. 从主屏幕打开 **WhyVideo**，在分镜台点击 Pexels / Google 选片：
   - 点击视频上的 **「🎯 选入分镜」** 或悬浮按钮 **「🎯 从当前时间选入分镜」**（也可以点 Safari 地址栏扩展图标直接回填当前播放时间）
   - 切回主屏幕 **WhyVideo** App，链接和起始秒数会自动回填，直接点击下载片段即可
