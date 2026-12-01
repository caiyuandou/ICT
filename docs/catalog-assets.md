# 成衣库素材

使用内置 ImageGen 制作成衣、耳饰和四套与现有示例模特配套的上身图。单件成衣图从 2 列 × 3 行的图集中裁出，保留每格的边距，输出 JPG。耳饰从透明的 2 列 × 2 行图集中裁出，保留 PNG 透明通道。四套上身图从同一张 2 列 × 2 行图集中裁出。

## 成衣和耳饰提示词

五张图集分别使用以下通用提示，将对应的网格布局填入提示中。

> Use case: product-mockup. Asset type: original inventory texture atlas for a modern Chinese fashion wardrobe web app. One image whose cells can be cut apart into different product thumbnails. Exact equal-size grid: [grid]. Studio product asset worthy of a high-end dress-up game or physically based fashion rendering. [background and detail]. Center each piece on its grid cell and leave at least 12% blank padding on every side within EACH cell, no crossing boundaries. Entire items fit in their cells and are distinctly separated by an ample blank gutter. Strict regular grid, no grid lines, no borders, no text, no letters, no numbers, no labels, no logos, no people, no hangers. [aspect ratio].

### 服装和鞋子的背景与细节

> Front-facing floating ghost-mannequin apparel, distinctly realistic fabric and naturally falling silhouettes, visible hems, seam and knit detail; for shoes show a single complete shoe with side profile and slight three-quarter depth. Uniform solid warm very light gray background (#f2efeb), diffused e-commerce softbox from upper left, restrained shadow, palette as listed. Portrait 2:3 canvas, exactly 2 columns and 3 rows.

| 图集 | 网格布局，按从左到右和从上到下排列 |
| --- | --- |
| 上装 | Ivory white cotton button-up shirt, charcoal gray knit crewneck sweater, oatmeal cream short-sleeved cotton T-shirt, forest green pullover hoodie, navy and ivory Breton long-sleeve knit, sky blue linen long-sleeved shirt. |
| 下装 | Tailored black straight-leg trousers, classic medium blue straight-leg jeans, dark charcoal pleated midi skirt, sand khaki wide-leg chinos, sage olive lightweight cargo pants, cream linen Bermuda shorts. |
| 外套 | Warm beige single-breasted trench, indigo blue denim jacket, dark charcoal black winter puffer jacket, dark cocoa wool tailored overcoat, olive lightweight hooded rain shell, warm taupe wool blazer. |
| 鞋子 | Classic white leather court sneaker, black leather penny loafer, dark brown suede ankle boot, silver gray mesh running sneaker, black simple leather strap sandal, dark olive waterproof hiking boot. |
| 耳饰 | One luminous white pearl stud earring, one tiny polished gold circular stud, one small polished gold hoop earring with the circle clearly visible, one sparkling silver four-prong clear gemstone stud. |

### 耳饰的背景与细节

> The earring must be a single isolated finished item in each cell, positioned symmetrically in the middle of the cell; no post extending upward, no display stand, no fake checkerboard, no objects near any grid edges. Real material highlights, transparent background including hoop interior, preserve alpha. Fine macro jewelry product render on a fully transparent backdrop. Square 1:1 canvas.

## 上身样片提示词

编辑参考图为 `public/seed/studio/model.jpg`。

> Use case: identity-preserve fashion compositing for an original Chinese virtual dressing room. Input image 1 is the edit target and the absolute reference for woman, pose, dimensions, soft lighting, and studio wallpaper. Build a single clean 2x2 contact sheet of four complete virtual outfit previews. Each cell is an exact 1:2 portrait, identical camera distance and framing to the input, one single same woman in the same pose with her full head and shoes visible, centered with consistent margin and consistent face/ears placement. Keep the person's original hair, expression, skin, body, standing pose, dark tailored pants, white sneakers, exact plain pale warm gray backdrop and floor. Change her top layer only. Top-left cell: opaque clean ivory-white classic cotton button-up shirt collar, buttoned, gently untucked with exact real cotton details. Top-right: charcoal gray knitted crewneck sweater with ribbed cuffs, thin knit with natural folds. Bottom-left: long warm sand beige matte single-breasted studio trench with visible belt and subtle realistic cloth folds, worn over the existing outfit. Bottom-right: charcoal black hooded matte quilted puffer worn over the existing outfit, hood laid down behind neck. Each one should look like a crisp realistic cloth simulation restyled into professional photographic e-commerce, garment seams and wrinkles and fabric fibers. The person should have the exact same identity in all four cells, ears unobstructed, no jewelry. Uniform blank room, no dividing lines, no outer borders, no typography, no logos, no shadows crossing cells. Four complete images only, exactly 2 equally wide columns by 2 equally high rows, whole atlas portrait ratio 1:2.
