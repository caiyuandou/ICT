# 486816 深棕外套 · 相机试穿

独立试用包的应用名是「搭了么 AR」。从首页进入「相机试穿 · 深棕外套」，授予相机权限，正对镜头让肩膀、双手和腰进入画面。用「查看原相机画面」切换前后效果。

试穿使用优衣库 486816 的 38 深棕色正面商品图。Java 相机入口用 Camera2 输入，MoveNet Lightning FP16 和 LiteRT 在设备上运行。身体和袖子分别渲染，低置信度的画面会回到原相机。相机帧只用于当前预览，不录制，也不上传。

```powershell
./native/tryon-probe/build.ps1 -OutputDir 'build/outfit-camera-ar/preview-apk' -ArPreview
```

如需更新同签名的试用包，可通过 `-SigningKey` 复用原测试签名。独立试用包使用 `cn.daleme.tryonprobe.arpreview`。首次构建会获取有固定校验值的模型和运行库。回放验证脚本在 `native/tryon-probe/tests/ar/run-replay.ps1`，输入按顺序命名的 `frame001.jpg` 等帧和已安装的同签名试用包。

正面商品图用于二维跟随预览。转身后的侧背面、衣长和松紧不用于判断真实尺码。手腕经过衣身时使用姿态和局部遮罩近似遮挡，快速动作和复杂光照需要真机复核。

商品图可通过 [优衣库 486816 官方商品页](https://www.uniqlo.com/us/en/products/E486816-000/00?colorDisplayCode=38) 核对。回放素材来自 [MoveNet 教程](https://www.tensorflow.org/hub/tutorials/movenet) 和 [MoViNet 教程](https://www.tensorflow.org/hub/tutorials/movinet)。
