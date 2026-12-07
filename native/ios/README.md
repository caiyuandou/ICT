# 搭了么 iPhone Demo

使用 Xcode 打开 `DalemeTryOn.xcodeproj`，选择 `DalemeTryOn` scheme。App 适用于 iOS 16 及以上版本，依赖 iOS SDK 自带的 SwiftUI、PhotosUI 和 UIKit。

1. 模拟器验证选图和裁剪时，选择一个 iPhone 模拟器，按 `⌘R`。
2. 真机运行时，在 **Xcode → Settings → Accounts** 登录 Apple 账号，再在 **DalemeTryOn target → Signing & Capabilities** 选择自己的 Team。若提示 Bundle Identifier 不可用，改成自己的唯一标识。
3. 连接 iPhone，选择该设备并按 `⌘R`。手机若提示开启开发者模式，按 iOS 提示开启。需要归档时，在设备菜单选择 **Any iOS Device**，然后选 **Product → Archive**。

## 双款色试穿

选择内置参考模特或本人全身照，再从相册选入同一商品的两张图，可在 App 里裁剪截图。两张图和款色并排显示，确认后提交。生成后点击款色切换结果，保留对应的商品缩略图，支持单色失败重试。相机入口在有相机的真机上显示。

要生成结果，先在 App 的「试穿服务」填写已配置 Aidge、RDS 和私有 OBS 的后端 **HTTPS 根地址**。选图、裁剪和确认可以离线操作。会话凭据保存在本机钥匙串，重开 App 后可恢复同一地址下尚未过期的最近一组试穿。结果页可提前删除人物照片和试穿结果，服务端仍按保留期限清理过期照片。

## 模拟器编译

在本目录运行：

```sh
xcodebuild -project DalemeTryOn.xcodeproj -scheme DalemeTryOn \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```
