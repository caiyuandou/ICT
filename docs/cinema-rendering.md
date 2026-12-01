# 真人扫描渲染

浏览器的「真人 3D 渲染」页面通过 Node 服务提交机位和灯光。服务串行调用本机 Blender，使用 Cycles 和 NVIDIA OptiX 路径追踪。每个镜头使用 192 个自适应采样、最多 12 次反弹、AgX 调色和实体相机景深，输出 16 位 PNG。重新选择同一镜头会使用已经渲染的结果。

## 本地配置

在 `.env` 中填写 `CINEMA_BLENDER_PATH`，指向支持 RTX 的 Blender 4.5 LTS 可执行文件，例如 `.tmp-cinema/blender-4.5.17-windows-x64/blender.exe`。`CINEMA_ACTOR_MANIFEST` 默认指向 `data/cinema/actor.json`。渲染接口通过回环地址访问。

人物资源放在清单所在目录或其子目录中。`source` 支持带材质的 BLEND、GLB、GLTF、FBX 和 OBJ。对于已有完整材质的 Blender 场景，保留扫描提供的纹理和材质节点，并重新设置相机、灯光和背景。

`@BT@`json
{
  "name": "演员名",
  "source": "source/actor.blend",
  "heightMeters": 1.72,
  "yawDegrees": 0,
  "credit": "扫描资产署名",
  "sourceUrl": "https://example.com/actor"
}
`@BT@`

`yawDegrees` 将人物正面转向 Blender 的 -Y 方向。`meshNames` 可为包含额外网格的 Blender 文件指定需要保留的演员对象。可在 `materials` 中按材质名提供独立的 `albedo`、`normal`、`roughness`、`metallic`、`alpha` 或 `skinMask`。贴图路径相对清单目录。扫描样衣使用采集时的衣物形状。要渲染其他衣服，场景需要提供穿在该演员上的服装网格和材质。

在 `earringAnchors` 中添加一个或多个耳垂定位。每个定位的 `position` 和 `normal` 都是三分量数组，采用演员在场景中完成朝向和米制缩放后的坐标。配置定位后，网页可用珍珠实体和薄膜材质重新渲染耳钉。

## 审片和母版

运行下方命令可另存 Blender 场景和线性 OpenEXR 母版。通过 `--shot` 选择 `full`、`portrait` 或 `back`。

`@BT@`powershell
& '.tmp-cinema/blender-4.5.17-windows-x64/blender.exe' --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/cinema/render.py -- --manifest data/cinema/actor.json --output data/cinema/master/portrait.png --shot portrait --samples 256 --height 2560 --scene data/cinema/master/portrait.blend --exr data/cinema/master/portrait.exr
`@BT@`

扫描源文件和渲染输出保存在 Git 忽略的 `data/cinema/` 目录。浏览器只能获取已完成的 PNG，源网格、材质贴图和 Blender 场景留在服务器本机。演示扫描来自 3DPEOPLE，按其条款用于渲染。[扫描来源](https://3dpeople.com/en/free-3dpeople/) · [许可](https://3dpeople.com/en/terms-and-conditions/) · [Cycles GPU 渲染](https://docs.blender.org/manual/en/4.5/render/cycles/gpu_rendering.html)
