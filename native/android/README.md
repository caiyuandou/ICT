# 搭了么原生 Android 人脸预览

独立 Unity 工程，使用 Android ARM64、OpenGL ES 3 和 IL2CPP。场景在手机上实时绘制，内置人脸网格、颜色纹理、法线和中文字体。可拖动、双指缩放、切换机位或灯光，并用右上角的 FPS、P95 帧时比较「均衡」和「细节」画质。两档均以 30 fps 为目标。

本工程展示经过移动端材质适配的真人扫描。支持围绕扫描模型观察人脸和采样渲染性能。用户面捕、表情绑定和衣橱换装属于其他场景的功能。

## 构建和安装

使用包含 Android Build Support、OpenJDK、SDK 35 与 NDK 的 Unity 2022.3.62f3c1。以下命令从仓库根目录执行，替换工程目录和编辑器位置即可使用其他机器。

```powershell
$editor = 'C:/Program Files/Unity/Hub/Editor/2022.3.62f3c1/Editor/Unity.exe'
$project = (Resolve-Path 'native/android').Path
& $editor -batchmode -nographics -quit -projectPath $project -buildTarget Android -executeMethod Daleme.Editor.NativeBuild.Android -logFile -
```

产物为 `native/android/Builds/Daleme-Portrait-Android.apk`。这是使用测试证书签名的原生安装包，支持 Android 8.0 及以上的 ARM64 设备。可以用设备上的安装器打开，也可以用 `adb install Daleme-Portrait-Android.apk` 安装。

扫描原作是 Lee Perry-Smith / Infinite Realities 的 Infinite，授权 CC BY 3.0。APK 附带原始授权和字体声明，可以在「素材与授权」查看。[扫描和 Unity 资产来源](https://github.com/keijiro/InfiniteScan/tree/150b6c46ebb6a011b93ed2e0fee9b612df78281b) · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) · [Noto Sans SC 字体](https://github.com/google/fonts/tree/main/ofl/notosanssc)
