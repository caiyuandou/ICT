# 486816 深棕外套 · 移动端交接

- [安卓「搭了么 AR」APK](Daleme-AR-486816.apk) 可与旧版同时安装。打开「相机试穿 · 深棕外套」，允许相机权限。
- [iOS Xcode 工程 ZIP](Daleme-iOS-AR-486816-Xcode.zip) 解压后打开 `DalemeTryOn.xcodeproj`，选择自己的签名 Team，连接 iPhone，用 `DalemeCameraAR` scheme 运行。当前交付包需要在 Mac 上编译和签名。
- [抬手回放](raised-arms.mp4) · [转身与遮挡回放](turn-and-occlusion.mp4) 左侧是原片，右侧是 Android 原型在 MuMu 的渲染。
- [下载校验值](SHA256SUMS.txt)

相机试穿用内置商品图和手机本地人体追踪，运行时无需 HTTPS 地址。

源码见仓库中的 `native/ios`、`native/tryon-probe`、`server/outfit-assistant` 和 `docs/outfit-assistant`。
