/**
 * Rebuilds public/avatar/interviewer.glb from the CC0 MPFB avatar used by
 * met4citizen/TalkingHead (avatars/mpfb.glb, commit 1563de1). Not part of the
 * app build and not a project dependency; run it in a scratch folder:
 *
 *   npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
 *   node optimize-avatar.mjs mpfb.glb interviewer.glb
 *
 * What it does (37 MB -> ~2.5 MB):
 *   - keeps only the blend shapes the avatar uses (visemes, blink, brows, smile...)
 *   - removes geometry below mid-thigh (never on camera)
 *   - replaces the printed T-shirt texture with a plain dark top
 *   - shrinks textures, then quantizes + meshopt-compresses the mesh data
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, quantize, meshopt, sparse, compactPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
const KEEP = new Set(['viseme_aa','viseme_E','viseme_I','viseme_O','viseme_U','viseme_PP','viseme_FF','viseme_TH','viseme_DD','viseme_kk','viseme_CH','viseme_SS','viseme_nn','viseme_RR',
 'jawOpen','mouthClose','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight','browInnerUp','browOuterUpLeft','browOuterUpRight','browDownLeft','browDownRight',
 'eyeSquintLeft','eyeSquintRight','cheekSquintLeft','cheekSquintRight','mouthPressLeft','mouthPressRight','mouthDimpleLeft','mouthDimpleRight']);
// 1) prune morph targets by name
for (const mesh of root.listMeshes()) {
  const names = mesh.getExtras()?.targetNames; if (!names) continue;
  const keepIdx = names.map((n,i)=>KEEP.has(n)?i:-1).filter(i=>i>=0);
  for (const prim of mesh.listPrimitives()) {
    const ts = prim.listTargets();
    ts.forEach((t,i)=>{ if(!keepIdx.includes(i)) { prim.removeTarget(t); t.dispose(); } });
  }
  mesh.setWeights(keepIdx.map(()=>0));
  mesh.setExtras({ ...mesh.getExtras(), targetNames: keepIdx.map(i=>names[i]) });
}
// 2) cut geometry below mid-thigh (bind pose, world space)
const CUT_Y = 0.7;
for (const node of root.listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const m = node.getWorldMatrix();
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION'); const idx = prim.getIndices(); if (!idx) continue;
    const v=[0,0,0]; const ys = new Float32Array(pos.getCount());
    for (let i=0;i<pos.getCount();i++){ pos.getElement(i,v); ys[i]= m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13]; }
    const arr = idx.getArray(); const out=[];
    for (let i=0;i<arr.length;i+=3){ if (ys[arr[i]]>CUT_Y||ys[arr[i+1]]>CUT_Y||ys[arr[i+2]]>CUT_Y) out.push(arr[i],arr[i+1],arr[i+2]); }
    idx.setArray(new Uint32Array(out));
    compactPrimitive(prim);
  }
}
// 3) materials: plain charcoal top (removes casual print/logo), keep skin/hair/eyes
for (const mat of root.listMaterials()) {
  const n = mat.getName();
  if (/casualsuit/.test(n)) {
    mat.setBaseColorTexture(null).setNormalTexture(null).setBaseColorFactor([0.012,0.016,0.03,1]).setRoughnessFactor(0.82).setMetallicFactor(0);
  }
}
// 4) textures: shrink
const SIZES = { young_lightskinned_female_diffuse2: 1024, brown_eye: 256, ponytail01_diffuse: 512, teeth: 256, tongue01_diffuse: 128 };
await doc.transform(prune());
for (const t of root.listTextures()) {
  const s = SIZES[t.getName()] || 512;
  const img = sharp(Buffer.from(t.getImage())).resize(s, s);
  const meta = await sharp(Buffer.from(t.getImage())).metadata();
  const hasAlpha = meta.hasAlpha && /ponytail|eye/.test(t.getName());
  const buf = hasAlpha ? await img.webp({ quality: 80 }).toBuffer() : await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  t.setImage(new Uint8Array(buf)).setMimeType(hasAlpha ? 'image/webp' : 'image/jpeg');
  console.log('tex', t.getName(), s, (buf.length/1024|0)+'KB', hasAlpha?'webp':'jpg');
}
await doc.transform(dedup(), prune(), sparse({ ratio: 1/3 }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(process.argv[3], doc);
