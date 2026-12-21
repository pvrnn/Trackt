import {
  AnimationMixer,
  DirectionalLight,
  Mesh,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type PipPose = 'Idle' | 'Listen' | 'Think' | 'Found';

export async function mountPip(host: HTMLElement) {
  const { scene: model, animations } = await new GLTFLoader().loadAsync('/pip/Pip.glb');
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.className = 'absolute inset-0 size-full';
  const scene = new Scene();
  const camera = new PerspectiveCamera(33, 1, 0.1, 30);
  camera.position.z = 5.6;
  const room = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);
  const reflection = generator.fromScene(room);
  room.dispose();
  generator.dispose();
  scene.environment = reflection.texture;
  scene.environmentIntensity = 0.62;
  function light(color: number, intensity: number, x: number, y: number, z: number) {
    const source = new DirectionalLight(color, intensity);
    source.position.set(x, y, z);
    scene.add(source);
  }
  light(0xffedf5, 0.66, 0.5, 1, 6);
  light(0xffeee6, 1.35, -3, 6, 4);
  light(0xffd9ff, 2.1, 2, 2, -3);
  light(0x9667ff, 1.3, -2, -4, -1);
  scene.add(model);
  const mixer = new AnimationMixer(model);
  let action = mixer.clipAction(animations.find((clip) => clip.name === 'Idle')!).play();
  let active = false;
  let previous = 0;
  let frame = 0;
  let yaw = 0;
  let pitch = 0;
  function follow(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    const rect = host.getBoundingClientRect();
    yaw = Math.atan((event.clientX - rect.left - rect.width / 2) / 260) * 0.24;
    pitch = Math.atan((event.clientY - rect.top - rect.height / 2) / 260) * 0.14;
  }
  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    const elapsed = now - previous;
    if (elapsed < 1000 / 30 - 1) return;
    previous = now;
    const dt = Math.min(elapsed / 1000, 0.08);
    mixer.update(dt);
    const ease = 1 - Math.exp(-dt * 6);
    model.rotation.y += (yaw - model.rotation.y) * ease;
    model.rotation.x += (pitch - model.rotation.x) * ease;
    renderer.render(scene, camera);
  }
  function setVisible(visible: boolean) {
    if (active === visible) return;
    active = visible;
    if (active) {
      window.addEventListener('pointermove', follow);
      frame = requestAnimationFrame(draw);
    } else {
      window.removeEventListener('pointermove', follow);
      cancelAnimationFrame(frame);
    }
  }
  function resize() {
    const size = Math.max(1, Math.min(512, Math.ceil(host.clientWidth * window.devicePixelRatio)));
    renderer.setSize(size, size, false);
    renderer.render(scene, camera);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  host.append(canvas);
  return {
    setVisible,
    play(pose: PipPose) {
      const clip = animations.find((clip) => clip.name === pose);
      if (!clip || clip === action.getClip()) return;
      action.fadeOut(0.26);
      action = mixer.clipAction(clip).reset().fadeIn(0.26).play();
    },
    dispose() {
      setVisible(false);
      observer.disconnect();
      mixer.stopAllAction();
      model.traverse((node) => {
        if (node instanceof Mesh) {
          node.geometry.dispose();
          for (const material of [node.material].flat()) material.dispose();
        }
      });
      reflection.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
