import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { VISEMES, type SpeechLipSync } from "./lipSync";
import type { AvatarState } from "./avatarState";

/**
 * Three.js interviewer avatar. Loaded lazily (dynamic import) so three.js is
 * only downloaded on the interview page, and only when WebGL is available.
 *
 * Model: CC0 avatar made with MakeHuman/MPFB (see public/avatar/README.md).
 * It carries ARKit + Oculus-viseme blend shapes, which drive the lip-sync,
 * blinking and facial expressions below.
 */

const AVATAR_URL: string =
  (import.meta.env.VITE_AVATAR_URL as string | undefined) || "/avatar/interviewer.glb";

let gltfPromise: Promise<GLTF> | null = null;

function loadAvatar(): Promise<GLTF> {
  if (!gltfPromise) {
    gltfPromise = (async () => {
      const res = await fetch(AVATAR_URL);
      if (!res.ok) throw new Error(`Avatar model not found (${res.status})`);
      const buf = await res.arrayBuffer();
      // Guard against SPA rewrites returning index.html for a missing file.
      const magic = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(4, buf.byteLength)));
      if (magic !== "glTF") throw new Error("Avatar model is missing or not a GLB file");
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      return loader.parseAsync(buf, "");
    })();
    gltfPromise.catch(() => { gltfPromise = null; });
  }
  return gltfPromise;
}

interface Props {
  state: AvatarState;
  lipSync: SpeechLipSync;
  onReady?: () => void;
  onError?: (err: unknown) => void;
}

type Bone = THREE.Object3D;

/** Per-shape gain: keeps teeth-baring consonants subtle so speech looks natural. */
const VISEME_GAIN: Record<string, number> = {
  viseme_aa: 0.75, viseme_E: 0.6, viseme_I: 0.55, viseme_O: 0.8, viseme_U: 0.75,
  viseme_PP: 0.9, viseme_FF: 0.6, viseme_TH: 0.5, viseme_DD: 0.45, viseme_kk: 0.5,
  viseme_CH: 0.45, viseme_SS: 0.35, viseme_nn: 0.5, viseme_RR: 0.5,
};

const damp = (cur: number, target: number, rate: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

/** Rotate a bone around a world-space axis, respecting its parent's rotation. */
function rotateBoneWorld(bone: Bone, axis: THREE.Vector3, angle: number) {
  const pq = new THREE.Quaternion();
  bone.parent?.getWorldQuaternion(pq);
  const wq = new THREE.Quaternion().setFromAxisAngle(axis, angle);
  bone.quaternion.premultiply(pq.clone().invert().multiply(wq).multiply(pq));
}

export default function ThreeAvatar({ state, lipSync, onReady, onError }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<AvatarState>(state);
  const cbRef = useRef({ onReady, onError });
  useEffect(() => {
    stateRef.current = state;
    cbRef.current = { onReady, onError };
  }, [state, onReady, onError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let raf = 0;
    let visible = true;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch (err) {
      cbRef.current.onError?.(err);
      return;
    }
    const maxDpr = window.innerWidth < 720 ? 1.5 : 1.75;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = "aiav-canvas";
    renderer.domElement.setAttribute("aria-hidden", "true");
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.45;

    const camera = new THREE.PerspectiveCamera(24, 1, 0.05, 20);

    // Soft studio lighting with a warm key and an amber rim (matches the UI).
    scene.add(new THREE.HemisphereLight(0xf4f1ff, 0x2a2430, 0.9));
    const key = new THREE.DirectionalLight(0xfff1e4, 2.2);
    key.position.set(-0.8, 1.9, 2.2);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
    fill.position.set(1.2, 1.5, 1.6);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xe4a46a, 1.6);
    rim.position.set(0.6, 2.2, -1.8);
    scene.add(rim);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cbRef.current.onError?.(new Error("WebGL context lost"));
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);

    // ---- rig handles (filled after load) ----
    let model: THREE.Object3D | null = null;
    const morphMeshes: THREE.Mesh[] = [];
    const bones: Record<string, Bone | undefined> = {};
    const baseQuat = new Map<Bone, THREE.Quaternion>();
    const morph: Record<string, number> = {};
    let focusY = 1.5;
    let focusZ = 0.02;

    const setMorph = (name: string, value: number) => {
      for (const m of morphMeshes) {
        const idx = m.morphTargetDictionary?.[name];
        if (idx !== undefined && m.morphTargetInfluences) m.morphTargetInfluences[idx] = value;
      }
    };

    const frame = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Head-and-shoulders framing that also works for tall, narrow tiles.
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      // Show from just above the head to the upper chest; on narrow tiles the
      // shoulders may crop, but the face never does.
      const needH = 0.64;
      const needW = 0.44;
      const dist = Math.max(needH / 2 / Math.tan(halfFov), needW / 2 / (Math.tan(halfFov) * camera.aspect));
      camera.position.set(0, focusY + 0.02, focusZ + dist);
      camera.lookAt(0, focusY - 0.03, focusZ);
      camera.updateProjectionMatrix();
    };

    const ro = new ResizeObserver(() => { frame(); if (!raf) renderOnce(); });
    ro.observe(host);

    const io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) start();
    });
    io.observe(host);
    const onVis = () => { if (document.visibilityState === "visible") start(); };
    document.addEventListener("visibilitychange", onVis);

    // ---- animation state ----
    const clock = new THREE.Clock();
    let blinkAt = 1.5;
    let blinkPhase = -1;
    let nodPhase = 0;
    const gaze = { x: 0, y: 0, tx: 0, ty: 0, next: 0 };
    const head = { yaw: 0, pitch: 0, roll: 0 };
    const tmpEuler = new THREE.Euler();
    const tmpQuat = new THREE.Quaternion();

    const applyBone = (name: string, x: number, y: number, z: number) => {
      const b = bones[name];
      const base = b && baseQuat.get(b);
      if (!b || !base) return;
      tmpEuler.set(x, y, z, "XYZ");
      tmpQuat.setFromEuler(tmpEuler);
      b.quaternion.copy(base).multiply(tmpQuat);
    };

    const tick = () => {
      raf = 0;
      if (disposed) return;
      if (!visible || document.visibilityState !== "visible") return; // paused until visible again
      const dt = Math.min(clock.getDelta(), 0.1);
      const t = clock.elapsedTime;
      const st = stateRef.current;
      const motion = reducedMotion ? 0.35 : 1;

      if (model) {
        // --- lip-sync ---
        const lf = lipSync.frame();
        const speaking = st === "speaking" && lf.speaking;
        for (const v of VISEMES) {
          const target = speaking ? (lf.visemes[v] ?? 0) * VISEME_GAIN[v] : 0;
          morph[v] = damp(morph[v] ?? 0, target, 28, dt);
          setMorph(v, morph[v]);
        }
        morph.jawOpen = damp(morph.jawOpen ?? 0, speaking ? lf.level * 0.12 : 0, 20, dt);
        setMorph("jawOpen", morph.jawOpen);

        // --- expressions per state ---
        const smileT = st === "idle" ? 0.22 : st === "listening" ? 0.28 : st === "speaking" ? 0.1 : 0.04;
        const browInT = st === "thinking" ? 0.35 : st === "evaluating" ? 0.22 : st === "listening" ? 0.12 : 0;
        const browUpT = st === "speaking" ? 0.08 + lf.level * 0.12 : st === "listening" ? 0.1 : 0;
        const squintT = st === "thinking" ? 0.15 : st === "evaluating" ? 0.06 : st === "listening" ? 0.08 : 0;
        for (const [name, target, rate] of [
          ["mouthSmileLeft", smileT, 4], ["mouthSmileRight", smileT, 4],
          ["cheekSquintLeft", smileT * 0.5, 4], ["cheekSquintRight", smileT * 0.5, 4],
          ["browInnerUp", browInT, 5], ["browOuterUpLeft", browUpT, 6], ["browOuterUpRight", browUpT, 6],
          ["eyeSquintLeft", squintT, 4], ["eyeSquintRight", squintT, 4],
          ["mouthPressLeft", st === "thinking" ? 0.25 : 0, 4], ["mouthPressRight", st === "thinking" ? 0.25 : 0, 4],
        ] as Array<[string, number, number]>) {
          morph[name] = damp(morph[name] ?? 0, target, rate, dt);
          setMorph(name, morph[name]);
        }

        // --- blinking ---
        if (blinkPhase < 0 && t >= blinkAt) blinkPhase = 0;
        let blink = 0;
        if (blinkPhase >= 0) {
          blinkPhase += dt / 0.16;
          blink = Math.sin(Math.min(1, blinkPhase) * Math.PI);
          if (blinkPhase >= 1) {
            blinkPhase = -1;
            const doubleBlink = Math.random() < 0.15;
            blinkAt = t + (doubleBlink ? 0.18 : 2 + Math.random() * 4);
          }
        }
        setMorph("eyeBlinkLeft", blink);
        setMorph("eyeBlinkRight", blink);

        // --- gaze ---
        if (t > gaze.next) {
          if (st === "thinking" || st === "evaluating") {
            gaze.tx = (Math.random() < 0.5 ? -1 : 1) * (0.12 + Math.random() * 0.1);
            gaze.ty = st === "thinking" ? 0.12 + Math.random() * 0.06 : -0.03;
            gaze.next = t + 1.2 + Math.random() * 1.5;
          } else {
            // Mostly holds eye contact with small saccades.
            gaze.tx = (Math.random() - 0.5) * 0.06;
            gaze.ty = (Math.random() - 0.5) * 0.04;
            gaze.next = t + 0.8 + Math.random() * 2.2;
          }
        }
        gaze.x = damp(gaze.x, gaze.tx, 14, dt);
        gaze.y = damp(gaze.y, gaze.ty, 14, dt);
        applyBone("LeftEye", -gaze.y, gaze.x, 0);
        applyBone("RightEye", -gaze.y, gaze.x, 0);

        // --- head & body ---
        let tYaw = Math.sin(t * 0.37) * 0.035 + Math.sin(t * 0.91 + 1) * 0.015;
        let tPitch = Math.sin(t * 0.29 + 2) * 0.02;
        let tRoll = Math.sin(t * 0.23 + 0.5) * 0.015;
        if (st === "speaking") {
          tYaw += Math.sin(t * 1.7) * 0.03 * (0.4 + lf.level);
          tPitch += Math.sin(t * 2.3 + 0.7) * 0.025 * lf.level - 0.01;
        } else if (st === "listening") {
          // Attentive: slight tilt plus occasional slow nods.
          tRoll += 0.05;
          nodPhase += dt;
          const nodCycle = nodPhase % 4.2;
          if (nodCycle < 0.9) tPitch += Math.sin((nodCycle / 0.9) * Math.PI * 2) * 0.045;
        } else if (st === "thinking") {
          tRoll -= 0.04;
          tYaw += gaze.x * 0.4;
          tPitch -= 0.04;
        } else if (st === "evaluating") {
          tPitch += 0.03 + Math.sin(t * 1.4) * 0.015; // slight downward, reviewing
          tYaw += Math.sin(t * 0.6) * 0.03;
        } else if (st === "idle") {
          tRoll += 0.02;
        }
        head.yaw = damp(head.yaw, tYaw * motion, 3, dt);
        head.pitch = damp(head.pitch, tPitch * motion, 3, dt);
        head.roll = damp(head.roll, tRoll * motion, 3, dt);
        applyBone("Head", head.pitch * 0.6, head.yaw * 0.6, head.roll * 0.6);
        applyBone("Neck", head.pitch * 0.4, head.yaw * 0.4, head.roll * 0.4);

        // Breathing.
        const breath = Math.sin(t * 1.6) * 0.012 * motion;
        applyBone("Spine2", -breath, 0, 0);
        applyBone("Spine1", breath * 0.4, 0, 0);
        applyBone("LeftShoulder", 0, 0, breath * 0.5);
        applyBone("RightShoulder", 0, 0, -breath * 0.5);
      }

      renderer.render(scene, camera);
      start();
    };

    function start() {
      if (!raf && !disposed && visible) raf = requestAnimationFrame(tick);
    }
    function renderOnce() {
      if (!disposed) renderer.render(scene, camera);
    }

    loadAvatar()
      .then((gltf) => {
        if (disposed) return;
        model = gltf.scene;
        scene.add(model);
        model.updateMatrixWorld(true);

        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.frustumCulled = false; // skinned bounds are unreliable once bones move
            if (mesh.morphTargetDictionary) morphMeshes.push(mesh);
            const mat = mesh.material as THREE.MeshStandardMaterial;
            if (mat && /casualsuit/.test(mat.name)) {
              // Keep clothing on top of the skin it hugs (avoids poke-through).
              mat.polygonOffset = true;
              mat.polygonOffsetFactor = -1;
              mat.polygonOffsetUnits = -4;
            }
            if (mat && /teeth/.test(mat.name) && !mat.userData.toned) {
              mat.color.multiplyScalar(0.8); // less glare from bright teeth
              mat.userData.toned = true;
            }
          }
          if (o.name) bones[o.name] = o;
        });

        // Relaxed pose: lower the arms from the model's A-pose.
        const zAxis = new THREE.Vector3(0, 0, 1);
        const xAxis = new THREE.Vector3(1, 0, 0);
        if (!model.userData.posed) {
          if (bones.LeftArm) rotateBoneWorld(bones.LeftArm, zAxis, -0.75);
          if (bones.RightArm) rotateBoneWorld(bones.RightArm, zAxis, 0.75);
          model.updateMatrixWorld(true);
          if (bones.LeftForeArm) rotateBoneWorld(bones.LeftForeArm, xAxis, -0.3);
          if (bones.RightForeArm) rotateBoneWorld(bones.RightForeArm, xAxis, -0.3);
          model.userData.posed = true;
        }
        for (const name of ["Head", "Neck", "Spine1", "Spine2", "LeftShoulder", "RightShoulder", "LeftEye", "RightEye"]) {
          const b = bones[name];
          if (b) {
            if (!b.userData.baseQuat) b.userData.baseQuat = b.quaternion.clone();
            baseQuat.set(b, b.userData.baseQuat as THREE.Quaternion);
          }
        }
        model.updateMatrixWorld(true);
        const hp = new THREE.Vector3();
        bones.Head?.getWorldPosition(hp);
        focusY = (hp.y || 1.56) + 0.005;
        focusZ = hp.z || 0.02;

        frame();
        clock.start();
        start();
        cbRef.current.onReady?.();
      })
      .catch((err) => {
        if (!disposed) cbRef.current.onError?.(err);
      });

    frame();

    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      if (model) {
        // Reset faces so a later mount starts neutral; the parsed model is cached.
        for (const m of morphMeshes) m.morphTargetInfluences?.fill(0);
        for (const [b, q] of baseQuat) b.quaternion.copy(q);
        scene.remove(model);
      }
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [lipSync]);

  return <div ref={hostRef} className="aiav-three" />;
}
