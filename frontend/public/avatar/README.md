# AI interviewer avatar

The AI voice interview (`/interview/ai/:id`) shows a 3D interviewer loaded from
`/avatar/interviewer.glb` (this folder). If the file is missing, WebGL is not
available, or the model fails to load, the page automatically falls back to the
original 2D avatar, so the interview always works.

## Asset and license

- Source: `avatars/mpfb.glb` from https://github.com/met4citizen/TalkingHead
  (commit `1563de184c19b310de4b636664d5835e2c74dbba`).
- Made with Blender + MPFB (MakeHuman). The TalkingHead README states:
  "The avatar is licensed under CC0" (public domain dedication,
  https://creativecommons.org/public-domain/cc0/). Free for commercial use,
  no attribution required (credit kept here anyway).
- Modified for Ahead with `frontend/scripts/optimize-avatar.mjs`: unused blend
  shapes and lower-body geometry removed, printed T-shirt replaced by a plain
  dark top, textures resized, mesh data meshopt-compressed (37 MB -> ~2.4 MB).
- Expected file: `interviewer.glb`, 2,455,332 bytes,
  sha256 `d16b5e70763947a80fb0a772d0a3a7d768a8546f042c44b3f2062bd60ddc685b`.

## Blend shapes used

ARKit/Oculus names: `viseme_aa, viseme_E, viseme_I, viseme_O, viseme_U,
viseme_PP, viseme_FF, viseme_TH, viseme_DD, viseme_kk, viseme_CH, viseme_SS,
viseme_nn, viseme_RR, jawOpen, eyeBlinkLeft/Right, mouthSmileLeft/Right,
browInnerUp, browOuterUpLeft/Right, eyeSquintLeft/Right, cheekSquintLeft/Right,
mouthPressLeft/Right` and the `Head`, `Neck`, `Spine1/2`, `LeftEye`, `RightEye`
bones. Any GLB with these names can replace it.

## Using a different location

Set `VITE_AVATAR_URL` (e.g. a CDN URL with CORS enabled) to load the model from
somewhere else.
