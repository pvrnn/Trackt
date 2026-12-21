import { stage } from './stage.js';
const $ = (s) => document.querySelector(s);
const body = document.body,
  canvas = $('canvas'),
  frame = $('#frame'),
  toggle = $('#toggle');
const buttons = [...document.querySelectorAll('nav button')];
const reduced = matchMedia('(prefers-reduced-motion:reduce)');
let paused = reduced.matches,
  last = performance.now(),
  drag = null,
  rx = 0,
  ry = 0,
  x = 0,
  y = 0,
  gx = 0,
  gy = 0;
let s;
try {
  s = stage(canvas);
} catch (err) {
  console.error(err);
  canvas.hidden = true;
  $('#fallback').src = 'FALLBACK_SRC';
  $('#fallback').hidden = false;
  $('footer').remove();
  toggle.remove();
}
$('#theme').onclick = (e) =>
  e.currentTarget.setAttribute(
    'aria-pressed',
    String(body.classList.toggle('day')),
  );
if (s) {
  s.camera.position.z = 6.15;
  function draw(dt = 0) {
    const k = 1 - Math.exp(-dt * 9);
    gx += (x - gx) * k;
    gy += (y - gy) * k;
    s.render(dt, rx + gy * 0.13, ry + gx * 0.32, gx, gy);
  }
  function tick(now) {
    if (paused) return;
    draw(Math.min(0.06, (now - last) / 1000));
    last = now;
    requestAnimationFrame(tick);
  }
  function sizing() {
    const size = frame.clientWidth;
    s.resize(size, size, Math.min(2, 1500 / size, window.devicePixelRatio));
    draw();
  }
  function pause(value) {
    paused = value;
    body.classList.toggle('paused', paused);
    toggle.title = paused ? 'Lecture' : 'Pause';
    toggle.setAttribute('aria-label', toggle.title);
    if (!paused) {
      last = performance.now();
      requestAnimationFrame(tick);
    }
  }
  toggle.onclick = () => pause(!paused);
  reduced.onchange = () => {
    if (reduced.matches) pause(true);
  };
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        buttons.forEach((v) => v.setAttribute('aria-pressed', String(v === b)));
        rx = ry = x = y = gx = gy = 0;
        s.play(i, paused);
        if (paused) draw(0.45);
      }),
  );
  function turn(dx, dy) {
    ry += dx;
    rx = Math.min(1.35, Math.max(-1.35, rx + dy));
    draw();
  }
  frame.onpointerdown = (e) => {
    frame.setPointerCapture(e.pointerId);
    drag = e;
    gx = gy = x = y = 0;
  };
  frame.onlostpointercapture = () => (drag = null);
  window.onpointermove = (e) => {
    if (drag) {
      turn(
        ((e.clientX - drag.clientX) * 5) / frame.clientWidth,
        ((e.clientY - drag.clientY) * 4) / frame.clientWidth,
      );
      drag = e;
    } else if (!paused && e.pointerType === 'mouse' && Math.abs(ry) < 0.6) {
      x = (e.clientX / innerWidth) * 2 - 1;
      y = (e.clientY / innerHeight) * 2 - 1;
    }
  };
  document.documentElement.onpointerleave = () => (x = y = 0);
  frame.ondblclick = () => {
    rx = ry = gx = gy = x = y = 0;
    draw();
  };
  canvas.onkeydown = (e) => {
    const delta = {
      ArrowLeft: [-0.2, 0],
      ArrowRight: [0.2, 0],
      ArrowUp: [0, -0.2],
      ArrowDown: [0, 0.2],
    }[e.key];
    if (delta) {
      e.preventDefault();
      turn(...delta);
    }
    if (e.key === 'Enter') frame.ondblclick();
  };
  window.onresize = sizing;
  sizing();
  pause(paused);
  if (location.hash === '#render') {
    pause(true);
    body.classList.add('art');
    sizing();
    s.camera.position.z = 5.04;
    window.stage = s;
    window.pose = (i, t, angle = 0, mode = 'dark') => {
      s.stars.sky.visible = mode !== 'alpha';
      body.classList.toggle('alpha', mode === 'alpha');
      body.classList.toggle('day', mode === 'day');
      s.play(i, true);
      s.mixer.setTime(t);
      s.render(0, 0, angle);
    };
  }
}
