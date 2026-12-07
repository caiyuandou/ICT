# 搭了么 Android 两色试穿

从首页选择「去淘宝采集商品图」。在商品页打开第一种款色并点「采集当前款色」，切换到同一商品的另一种颜色后点「采集另一款色」。两张采完点「核对两张图」，分别框选商品并保存，再点「用这两张商品图试穿」。换商品时在核对页用「清空采集图，换一件商品」。系统禁止采集时，可从核对页导入手机截图，或在首页直接选「从相册选图试穿」。

试穿页可使用参考模特或本人全身照。填写实际商品名、两种款色名和试穿服务的 HTTPS 根地址，核对商品图后提交。

结果保留两个款色和对应商品缩略图。支持只重试失败色、重新加载图片以及删除人物照片和结果。会话凭据由 Android Keystore 保护，重开 App 后点「恢复上次试穿」可找回同一地址下尚未过期的最近一组。

## Windows 编译

从仓库根目录运行。需要 Android SDK 平台 35、Build Tools 34.0.0 和 JDK 11，可用 `-AndroidPlayer` 指定包含 SDK 和 OpenJDK 的目录。

```powershell
pwsh -File native/tryon-probe/build.ps1 -OutputDir build/tryon-android
```

产物为 `Daleme-TryOn-Android-Test.apk`，支持 Android 8.0 及以上。已有测试包需要用原有 `-SigningKey` 签名才能覆盖安装。只有显式传入回放素材时才会打入离线回放。
