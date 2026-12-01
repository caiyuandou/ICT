import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const revision = '852e48f316b90a0937234886630e4fb4cdfd1f78';
const output = fileURLToPath(new URL('../public/seed/studio3d/', import.meta.url));
const files = [
  'base_body', 'hair_ponytail01', 'clothing_tshirt', 'clothing_shirt',
  'clothing_hoodie', 'clothing_jeans', 'clothing_trenchcoat', 'clothing_shoes',
];
const aligned = (size) => Math.ceil(size / 4) * 4;

function fixedFit(glb) {
  if (glb.toString('ascii', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2) throw new Error('Expected GLB 2.0');
  const jsonSize = glb.readUInt32LE(12);
  const data = JSON.parse(glb.toString('utf8', 20, 20 + jsonSize));
  const originalBytes = glb.subarray(28 + jsonSize);
  const accessors = [];
  const views = [];
  const chunks = [];
  const accessorMap = new Map();
  const viewMap = new Map();
  let byteOffset = 0;

  function copyView(index) {
    if (viewMap.has(index)) return viewMap.get(index);
    const view = data.bufferViews[index];
    const originalOffset = view.byteOffset || 0;
    const bytes = Buffer.alloc(aligned(view.byteLength));
    originalBytes.copy(bytes, 0, originalOffset, originalOffset + view.byteLength);
    chunks.push(bytes);
    const targetIndex = views.length;
    views.push({ ...view, byteOffset });
    viewMap.set(index, targetIndex);
    byteOffset += bytes.length;
    return targetIndex;
  }

  function copyAccessor(index) {
    if (accessorMap.has(index)) return accessorMap.get(index);
    const accessor = data.accessors[index];
    if (accessor.bufferView !== undefined) accessor.bufferView = copyView(accessor.bufferView);
    if (accessor.sparse) {
      for (const part of [accessor.sparse.indices, accessor.sparse.values]) part.bufferView = copyView(part.bufferView);
    }
    const targetIndex = accessors.length;
    accessors.push(accessor);
    accessorMap.set(index, targetIndex);
    return targetIndex;
  }

  for (const mesh of data.meshes) {
    delete mesh.weights;
    if (mesh.extras) delete mesh.extras.targetNames;
    for (const primitive of mesh.primitives) {
      delete primitive.targets;
      if (primitive.indices !== undefined) primitive.indices = copyAccessor(primitive.indices);
      for (const name of Object.keys(primitive.attributes)) {
        primitive.attributes[name] = copyAccessor(primitive.attributes[name]);
      }
    }
  }
  for (const node of data.nodes) delete node.weights;
  for (const skin of data.skins || []) {
    if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = copyAccessor(skin.inverseBindMatrices);
  }
  for (const image of data.images || []) {
    if (image.bufferView !== undefined) image.bufferView = copyView(image.bufferView);
  }
  delete data.animations;
  data.accessors = accessors;
  data.bufferViews = views;
  data.buffers = [{ byteLength: byteOffset }];

  const rawJson = Buffer.from(JSON.stringify(data));
  const json = Buffer.alloc(aligned(rawJson.length), 0x20);
  rawJson.copy(json);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + byteOffset, 8);
  header.writeUInt32LE(json.length, 12);
  header.write('JSON', 16);
  const bufferHeader = Buffer.alloc(8);
  bufferHeader.writeUInt32LE(byteOffset);
  bufferHeader.write('BIN\0', 4);
  return Buffer.concat([header, json, bufferHeader, ...chunks]);
}

await fs.mkdir(output, { recursive: true });
for (const name of files) {
  const filename = name + '.glb';
  const local = path.join(output, filename);
  const original = process.argv.includes('--download')
    ? await fetch('https://raw.githubusercontent.com/kblood/CharacterCreator/' + revision + '/output/' + filename)
      .then(async (response) => {
        if (!response.ok) throw new Error(filename + ' ' + response.status);
        return Buffer.from(await response.arrayBuffer());
      })
    : await fs.readFile(local);
  const asset = fixedFit(original);
  await fs.writeFile(local, asset);
  console.log(filename + ' ' + asset.length + ' bytes');
}
