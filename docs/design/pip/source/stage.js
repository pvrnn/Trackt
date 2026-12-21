import { constellation } from './stars.js';
import * as T from 'three';
import { createPip } from './pip.js';
export function stage(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 0.1, 30);
  camera.position.z = 5.6;
  const W = 384,
    H = 192;
  const pixels = new Float32Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const a = (((i % W) + 0.5) / W - 0.5) * Math.PI * 2,
      b = ((Math.floor(i / W) + 0.5) / H - 0.5) * Math.PI;
    const x = Math.cos(b) * Math.cos(a),
      y = Math.sin(b),
      z = Math.cos(b) * Math.sin(a);
    const lobe = (u, v, w, blur) =>
      Math.pow(
        Math.max(0, (x * u + y * v + z * w) / Math.hypot(u, v, w)),
        blur,
      );
    const key = lobe(-0.65, 0.95, 0.45, 18) * 4,
      rim = lobe(0.54, -0.22, -0.76, 9) * 4,
      gold = lobe(-0.72, 0.1, -0.65, 7) * 5;
    const window = lobe(0.64, 0.6, 0.4, 55) * 3.2,
      low = lobe(-0.2, -1, 0.1, 10) * 1.8;
    const base = 0.055 + 0.32 * Math.max(y, 0);
    pixels.set(
      [
        base + key + rim * 0.36 + gold + window + low * 0.45,
        base +
          key * 0.79 +
          rim * 0.25 +
          gold * 0.54 +
          window * 0.74 +
          low * 0.15,
        base + 0.14 + key * 0.85 + rim + gold * 0.18 + window + low,
        1,
      ],
      i * 4,
    );
  }
  const env = new T.DataTexture(pixels, W, H, T.RGBAFormat, T.FloatType);
  env.mapping = T.EquirectangularReflectionMapping;
  env.needsUpdate = true;
  scene.environment = env;
  scene.environmentIntensity = 0.74;
  const light = (x, y, z, color, intensity) => {
    const l = new T.DirectionalLight(color, intensity);
    l.position.set(x, y, z);
    scene.add(l);
  };
  light(0.5, 1, 6, 0xffedf5, 0.66);
  light(-3, 6, 4, 0xffeee6, 1.35);
  light(2, 2, -3, 0xffd9ff, 2.1);
  light(-2, -4, -1, 0x9667ff, 1.3);
  const rig = new T.Group();
  scene.add(rig);
  const { root, clips, face } = createPip();
  rig.add(root);
  const mixer = new T.AnimationMixer(root);
  const stars = constellation(scene);
  let action,
    energy = 0,
    mode = 0;
  function play(i, instant = false) {
    mode = i;
    const next = mixer.clipAction(clips[i]);
    if (action === next && !instant) return;
    if (action) action.fadeOut(0.26);
    if (instant) mixer.stopAllAction();
    action = next.reset().setEffectiveWeight(1).play();
    if (!instant) action.fadeIn(0.26);
  }
  play(0, true);
  function resize(w, h, dpr = 1) {
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function render(dt, rx = 0, ry = 0, x = 0, y = 0) {
    energy +=
      ((mode === 3 ? 1 : mode === 2 ? 0.52 : 0) - energy) *
      (1 - Math.exp(-dt * 7));
    mixer.update(dt);
    stars.animate(mixer.time, energy);
    rig.rotation.set(rx, ry, 0, 'YXZ');
    face.position.x += x * 0.047;
    face.position.y -= y * 0.025;
    face.rotation.y += x * 0.06;
    face.rotation.x += y * 0.04;
    renderer.render(scene, camera);
    face.position.x -= x * 0.047;
    face.position.y += y * 0.025;
    face.rotation.y -= x * 0.06;
    face.rotation.x -= y * 0.04;
  }
  return {
    stars,
    render,
    play,
    resize,
    root,
    clips,
    camera,
    renderer,
    scene,
    rig,
    mixer,
  };
}
