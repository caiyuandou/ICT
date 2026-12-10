# 搭了么 iPhone Demo

使用 Xcode 打开 `DalemeTryOn.xcodeproj`，选择 `DalemeTryOn` scheme。App 适用于 iOS 16 及以上版本，依赖 iOS SDK 自带的 SwiftUI、PhotosUI 和 UIKit。

1. 模拟器验证选图和裁剪时，选择一个 iPhone 模拟器，按 `⌘R`。
2. 真机运行时，在 **Xcode → Settings → Accounts** 登录 Apple 账号，再在 **DalemeTryOn target → Signing & Capabilities** 选择自己的 Team。若提示 Bundle Identifier 不可用，改成自己的唯一标识。
3. 连接 iPhone，选择该设备并按 `⌘R`。手机若提示开启开发者模式，按 iOS 提示开启。需要归档时，在设备菜单选择 **Any iOS Device**，然后选 **Product → Archive**。

## 486816 相机试穿

选择 `DalemeCameraAR` scheme 并在 iPhone 真机上按 `⌘R`，可直接打开相机试穿。用常规 `DalemeTryOn` scheme 时，从首页进入「相机试穿 · 深棕外套」。允许使用相机。内置正面图、人体识别、手部遮挡和画面合成都在手机上处理，可以开飞行模式测试。这个入口无需填写 HTTPS 地址，实时画面只用于预览。

先正对镜头，让肩膀、双手和腰入镜。用「查看原相机画面」对照，再慢慢抬手、轻微转身，最后把一只手横过胸前，观察袖口和门襟。

## 双款色试穿

选择内置参考模特或本人全身照，再从相册选入同一商品的两张图，可在 App 里裁剪截图。两张图和款色并排显示，确认后提交。生成后点击款色切换结果，保留对应的商品缩略图，支持单色失败重试。相机入口在有相机的真机上显示。

要生成结果，先在 App 的「试穿服务」填写已配置 Aidge、RDS 和私有 OBS 的后端 **HTTPS 根地址**。选图、裁剪和确认可以离线操作。会话凭据保存在本机钥匙串，重开 App 后可恢复同一地址下尚未过期的最近一组试穿。结果页可提前删除人物照片和试穿结果，服务端仍按保留期限清理过期照片。

## 买前点评

首页点「买前点评」，在相册选一张或两张商品图，输入并确认商家色号，再选场景并查看点评。图片观感可在「图片详情」展开。

用 iPhone 模拟器测试时，在同一台 Mac 的仓库根目录用已配置 `MAAS_API_KEY` 的终端运行 `node scripts/outfit-review-server.mjs`。App 里的点评地址填 `http://localhost:4179`。用 `xcrun simctl addmedia booted <黑色图片路径> <深棕色图片路径>` 把 486816 的两张商品图导入模拟器相册。真机可填写已配置的独立点评服务 HTTPS 根地址。

## 穿搭聊天

首页点「穿搭聊天」，沿用同一个点评服务地址。用相册发送 486816 的深棕图，选择「外套」并填商家色号。先发送「上班商务休闲，配一套全身」，再发送「只换雨天的鞋，其他别动」，最后发送「保留外套，改成下班后约会的搭配」。卡片显示六个部位，可点各自的更换按钮继续编辑。

重新打开聊天会恢复已完成的对话和搭配，卡片会标出本次只更新的部位。设备只保存对话文字、搭配与发送过图片的标记。通过「更多 → 新聊天」可清空当前聊天。

点输入框上方的「参考今天的天气」可选城市。搭配卡显示本次参考的日期和预报，用户可随时切换城市或关闭天气参考。

## 模拟器编译

在本目录运行：

```sh
xcodebuild -project DalemeTryOn.xcodeproj -scheme DalemeTryOn \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```
