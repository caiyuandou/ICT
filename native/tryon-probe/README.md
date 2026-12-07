# 搭了么 Android 两色试穿

从首页选择「开始试穿或查看上次结果」。可以用参考模特或相册里自己的全身照。两张商品图可以直接从相册选，也可以使用「淘宝原页取图」采集并裁剪后的两张图。填写试穿服务的 HTTPS 根地址，核对款色后提交。

结果保留两个款色和对应商品缩略图。支持只重试失败色、重新加载图片以及删除人物照片和结果。会话凭据由 Android Keystore 保护，重开 App 后可以恢复同一地址下尚未过期的最近一组试穿。

## Windows 编译

从仓库根目录运行。需要 Android SDK 平台 35、Build Tools 34.0.0 和 JDK 11，可用 `-AndroidPlayer` 指定包含 SDK 和 OpenJDK 的目录。

```powershell
pwsh -File native/tryon-probe/build.ps1 -OutputDir build/tryon-android
```

产物为 `Daleme-TryOn-Android-Test.apk`，支持 Android 8.0 及以上。已有测试包需要用原有 `-SigningKey` 签名才能覆盖安装。只有显式传入回放素材时才会打入离线回放。
