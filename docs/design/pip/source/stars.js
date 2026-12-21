import * as T from 'three';
export function constellation(scene) {
  const sky = new T.Group();
  scene.add(sky);
  const points = [],
    colors = [],
    phases = [];
  let seed = 79;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const palette = ['#ffc16f', '#ffb8d7', '#f4e3ff', '#b599ff'];
  for (let j = 0; j < 110; j++) {
    const a = rand() * Math.PI * 2,
      r = 1.16 + 0.75 * rand();
    const x = r * Math.cos(a),
      y = r * Math.sin(a);
    if (
      (x > 0.4 && y > 0.4) ||
      (Math.abs(x) < 0.36 && y < 0) ||
      Math.abs(x) < 0.235
    )
      continue;
    points.push(x, y, -1.15 + rand() * 0.45);
    const color = new T.Color(palette[j % 4]).multiplyScalar(
      0.16 + 0.48 * rand(),
    );
    colors.push(...color.toArray());
    phases.push(rand() * 6.28);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  const stars = new T.Points(
    geometry,
    new T.PointsMaterial({
      vertexColors: true,
      size: 0.012,
      transparent: true,
      opacity: 0.75,
    }),
  );
  sky.add(stars);
  const glints = [
    [-1.28, 0.65, 0.053],
    [-0.83, -0.88, 0.032],
    [1.14, -0.65, 0.042],
    [1.44, 0.36, 0.025],
    [-0.59, 0.98, 0.024],
    [-1.5, -0.35, 0.028],
    [0.65, -1.03, 0.026],
  ];
  const jewels = glints.map(([x, y, size], i) => {
    const mark = new T.Group();
    mark.position.set(x, y, -0.55);
    const mat = new T.MeshBasicMaterial({
      color: palette[i % 4],
      transparent: true,
    });
    const line = new T.Mesh(new T.PlaneGeometry(size * 2, size * 0.48), mat);
    const other = line.clone();
    other.rotation.z = Math.PI / 2;
    mark.add(line, other);
    sky.add(mark);
    return mark;
  });
  function animate(time, amount) {
    sky.rotation.z = 0.025 * Math.sin(time * 0.6);
    stars.material.opacity = 0.62 + amount * 0.3;
    const attr = geometry.getAttribute('position');
    for (let i = 0; i < phases.length; i++) {
      attr.setY(
        i,
        points[3 * i + 1] +
          (0.04 + 0.065 * amount) * Math.sin(phases[i] + time * 0.65),
      );
    }
    attr.needsUpdate = true;
    jewels.forEach((g, i) => {
      const phase = time * 1.68 + 2.6 * i;
      g.position.y = glints[i][1] + 0.034 * Math.cos(phase * 0.54);
      g.children[0].material.opacity = 0.64 + 0.32 * Math.sin(phase);
      g.scale.setScalar(0.81 + 0.22 * Math.sin(phase) + amount * 0.47);
    });
  }
  return { sky, animate };
}
