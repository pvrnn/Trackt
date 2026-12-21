import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
const { sin, cos, PI, abs, pow } = Math,
  tau = 2 * PI;
const c = (hex) => new T.Color(hex);
const part = (parent, name, geo, mat, x = 0, y = 0, z = 0) => {
  const o = geo ? new T.Mesh(geo, mat) : new T.Group();
  o.name = name;
  o.position.set(x, y, z);
  parent.add(o);
  return o;
};
const box = (x, y, z, r) => new RoundedBoxGeometry(x, y, z, 4, r);
function shell() {
  // Cross sections blend a pillowed centre into four soft points.
  const path = new T.CatmullRomCurve3(
    [
      [0, 1.08],
      [0.14, 1.02],
      [0.34, 0.69],
      [0.48, 0.51],
      [0.69, 0.34],
      [1.08, 0.14],
      [1.16, 0.01],
      [1.09, -0.13],
      [0.69, -0.32],
      [0.49, -0.48],
      [0.33, -0.67],
      [0.13, -1.01],
      [0, -1.07],
      [-0.13, -1.01],
      [-0.33, -0.67],
      [-0.49, -0.48],
      [-0.69, -0.32],
      [-1.09, -0.13],
      [-1.16, 0.01],
      [-1.08, 0.14],
      [-0.69, 0.34],
      [-0.48, 0.51],
      [-0.34, 0.69],
      [-0.14, 1.02],
    ].map(([x, y]) => new T.Vector3(x, y, 0)),
    true,
  );
  const verts = [],
    colors = [],
    index = [],
    n = 144,
    m = 60;
  const stops = [
    '#613cdb',
    '#a652ee',
    '#f058c4',
    '#ff83b7',
    '#ffbe82',
    '#ffedb5',
  ].map(c);
  for (let i = 0; i <= m; i++) {
    const a = PI * (i / m - 0.5),
      r = pow(Math.max(0, cos(a)), 0.74);
    for (let j = 0; j < n; j++) {
      const point = path.getPoint(j / n),
        len = point.length();
      const f = r * (1 + (0.82 / len - 1) * (1 - pow(r, 2.4)));
      const x = point.x * f,
        y = point.y * f,
        z = 0.565 * sin(a);
      verts.push(x, y, z);
      let h = T.MathUtils.clamp(
        (0.433 + 0.29 * y - 0.245 * x + 0.09 * z + 0.055 * sin(4 * y + 2 * x)) *
          5,
        0,
        4.999,
      );
      const k = Math.floor(h);
      const col = stops[k].clone().lerp(stops[k + 1], h - k);
      colors.push(col.r, col.g, col.b);
      if (i < m) {
        const b = i * n + j,
          d = i * n + ((j + 1) % n);
        index.push(b, b + n, d, d, b + n, d + n);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  for (let j = 0; j < n; j++) {
    geo.attributes.normal.setXYZ(j, 0, 0, -1);
    geo.attributes.normal.setXYZ(m * n + j, 0, 0, 1);
  }
  return geo;
}
function eyeShape() {
  const neutral = new T.CapsuleGeometry(0.071, 0.23, 8, 24, 16);
  const smiling = neutral.clone();
  const pos = smiling.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    pos.setXYZ(
      i,
      -y * 0.76,
      x * 0.64 + 0.05 - 0.11 * pow(abs(y / 0.186), 2),
      z * 0.92,
    );
  }
  smiling.computeVertexNormals();
  for (const key of ['position', 'normal']) {
    smiling.attributes[key].name = 'Smile';
    neutral.morphAttributes[key] = [smiling.attributes[key]];
  }
  return neutral;
}
export function createPip() {
  const root = new T.Group();
  root.name = 'Pip';
  const head = part(root, 'Head');
  const shellMat = new T.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: 0.1,
    roughness: 0.29,
    clearcoat: 0.6,
    clearcoatRoughness: 0.22,
  });
  shellMat.name = 'Prism';
  const body = part(head, 'Star', shell(), shellMat);
  const face = part(head, 'Gaze', null, null, 0, 0, 0.535);
  const ink = new T.MeshStandardMaterial({
    color: 0x100b23,
    roughness: 0.24,
    metalness: 0.32,
  });
  ink.name = 'Obsidian';
  const pearl = new T.MeshStandardMaterial({
    color: 0xfff1de,
    emissive: 0xffe6bc,
    emissiveIntensity: 0.42,
  });
  const eyes = [-1, 1].map((s, i) => {
    const eye = part(
      face,
      i ? 'Eye_R' : 'Eye_L',
      null,
      null,
      s * 0.192,
      0.012,
      -0.003,
    );
    eye.rotation.y = 0.17 * s;
    const lens = part(eye, 'Lens_' + i, eyeShape(), ink);
    const dot = part(
      eye,
      'Catchlight_' + i,
      box(0.034, 0.042, 0.016, 0.008),
      pearl,
      -0.021,
      0.109,
      0.068,
    );
    return { eye, lens, dot };
  });
  const gold = new T.MeshPhysicalMaterial({
    color: 0xffcb43,
    emissive: 0xff8a0a,
    emissiveIntensity: 0.22,
    metalness: 0.48,
    roughness: 0.23,
    clearcoat: 0.6,
  });
  gold.name = 'Honey';
  const spark = part(root, 'Spark');
  const plus = new T.Shape();
  const corners = [
    [-1, 3],
    [1, 3],
    [1, 1],
    [3, 1],
    [3, -1],
    [1, -1],
    [1, -3],
    [-1, -3],
    [-1, -1],
    [-3, -1],
    [-3, 1],
    [-1, 1],
  ];
  corners.forEach(([x, y], i) =>
    plus[i ? 'lineTo' : 'moveTo'](x * 0.052, y * 0.052),
  );
  plus.closePath();
  const g = new T.ExtrudeGeometry(plus, {
    depth: 0.052,
    bevelSegments: 5,
    steps: 1,
    bevelSize: 0.019,
    bevelThickness: 0.023,
  });
  g.center();
  part(spark, 'Pixel', g, gold);
  const flecks = [
    [-0.62, 0.28, 0.034],
    [-0.52, 0.36, 0.011],
    [-0.49, 0.27, 0.012],
    [-0.45, 0.42, 0.015],
    [-0.74, 0.19, 0.012],
    [0.52, -0.3, 0.037],
    [0.61, -0.23, 0.013],
    [0.49, -0.39, 0.012],
    [0.66, -0.16, 0.009],
    [-0.16, 0.72, 0.014],
    [-0.1, 0.81, 0.01],
  ];
  const speck = new T.BoxGeometry(0.06, 0.06, 0.02);
  // Project pixel dust onto the curved surface so it follows the head.
  head.updateMatrixWorld(true);
  const ray = new T.Raycaster();
  flecks.forEach(([x, y, size], i) => {
    ray.set(new T.Vector3(x, y, 1), new T.Vector3(0, 0, -1));
    const hit = ray.intersectObject(body)[0];
    if (!hit) return;
    const p = part(head, 'Dust_' + i, i === 0 || i === 5 ? g : speck, pearl);
    p.position.copy(hit.point);
    p.scale.setScalar(size / (i === 0 || i === 5 ? 0.15 : 0.04));
    p.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), hit.normal);
  });
  const clips = ['Idle', 'Listen', 'Think', 'Found'].map((name, state) => {
    const seconds = [5, 3, 3, 3][state],
      samples = seconds * 24,
      times = [],
      tracks = new Map();
    const add = (o, key, v) => {
      const k = o.name + '.' + key;
      if (!tracks.has(k)) tracks.set(k, []);
      tracks.get(k).push(...v);
    };
    for (let i = 0; i <= samples; i++) {
      const t = i / samples,
        a = t * tau,
        w = sin(a),
        v = cos(a);
      times.push(t * seconds);
      const pulse = (mid, width) => Math.exp(-(((t - mid) / width) ** 2));
      const jump = state === 3 ? pulse(0.26, 0.115) : 0;
      const nod = state === 1 ? 0.13 * sin(2 * a) * pulse(0.47, 0.22) : 0;
      const blink =
        state === 3
          ? 0
          : pulse(0.74, 0.023) + (state === 0 ? 0.92 * pulse(0.31, 0.017) : 0);
      const tilt = [
        -0.052 + 0.038 * w,
        0.125 + 0.028 * v,
        -0.13 + 0.09 * sin(a),
        -0.075 + 0.29 * jump,
      ][state];
      add(head, 'position', [0.02 * w, 0.058 * sin(a) + jump * 0.19, 0]);
      add(
        head,
        'quaternion',
        new T.Quaternion()
          .setFromEuler(
            new T.Euler(
              [0.018 * v, nod, -0.16, 0.06][state],
              0.14 + [0.085 * w, 0.03 * w, 0.22 * cos(a), -0.15 * jump][state],
              tilt,
            ),
          )
          .toArray(),
      );
      const squash =
        state === 3
          ? 0.085 * (pulse(0.11, 0.055) + pulse(0.44, 0.07) - jump)
          : 0.009 * v;
      add(head, 'scale', [1 + squash, 1 - squash, 1]);
      const x = [0.016 * w, 0, 0.07 * cos(a), 0][state],
        y = [0.014 * v, 0.022, 0.068 + 0.016 * sin(2 * a), 0.03 * jump][state];
      add(face, 'position', [x, y, 0.535 - (x * x + y * y) * 0.55]);
      add(
        face,
        'quaternion',
        new T.Quaternion().setFromEuler(new T.Euler(-y, x, 0)).toArray(),
      );
      for (const [j, { eye, lens, dot }] of eyes.entries()) {
        const happy = state === 3 ? 1 : 0;
        const height =
          (1 - 0.92 * blink) *
          (state === 2 && j === 0 ? 0.69 : state === 1 ? 1.13 : 1);
        add(eye, 'scale', [1, height, 1]);
        add(lens, 'morphTargetInfluences', [happy]);
        add(
          dot,
          'scale',
          Array(3).fill(Math.max(0.001, (1 - happy) ** 2 * (1 - blink))),
        );
      }
      const theta = 0.125 * sin(a) + 0.11;
      add(
        spark,
        'position',
        state === 2
          ? [0.89 * cos(a), 0.89 + 0.44 * sin(a) ** 2, 0.48 * sin(a)]
          : [
              0.842 + 0.047 * v,
              0.762 + 0.073 * sin(a + 0.8) + jump * 0.12,
              0.07 + 0.08 * w,
            ],
      );
      add(
        spark,
        'quaternion',
        new T.Quaternion()
          .setFromEuler(
            new T.Euler(
              -0.18,
              -0.34 + 0.22 * v,
              theta + (state === 2 || state === 3 ? a : 0),
            ),
          )
          .toArray(),
      );
      add(spark, 'scale', Array(3).fill(1 + 0.11 * w + 0.38 * jump));
    }
    return new T.AnimationClip(
      name,
      seconds,
      Array.from(
        tracks,
        ([key, data]) =>
          new (key.endsWith('quaternion')
            ? T.QuaternionKeyframeTrack
            : key.endsWith('Influences')
              ? T.NumberKeyframeTrack
              : T.VectorKeyframeTrack)(key, times, data),
      ),
    );
  });
  return { root, clips, head, face, eyes };
}
