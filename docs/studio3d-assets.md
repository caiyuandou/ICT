# 3D 试衣间资源

3D 场景由本项目的 `public/js/studio3d/` 控制。页面按需加载本地 Three.js r187（MIT）和 GLB。Three.js 的许可证随文件保存在 `public/vendor/three/LICENSE`。

人体、马尾、长风衣、棉衬衫、卫衣、短袖、丹宁裤和休闲鞋采用 CharacterCreator 的公开 CC0 模型数据，基于 MakeHuman。取自提交 `852e48f316b90a0937234886630e4fb4cdfd1f78` 的 `output/`，未引入其应用代码。[模型许可](https://github.com/kblood/CharacterCreator/blob/852e48f316b90a0937234886630e4fb4cdfd1f78/LICENSE-NOTES.md) · [MakeHuman 资产许可](https://www.makehumancommunity.org/about/license.html)

运行 `node scripts/prepare-studio3d-assets.mjs --download` 可从该提交重新获取并打包模型。打包保留网格、UV、骨骼、蒙皮和贴图，移除固定体型暂时用不到的表情和尺寸形变数据。皮肤网格的覆盖区域属性用于按服装隐藏内部表面。耳饰网格和补充织物法线由本站实时生成。
