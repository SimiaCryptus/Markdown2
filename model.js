/**
 * 3D Workbench Model — Markdown2
 * An open illuminated architectural codex / drafting folio with raised
 * typographic bars and 3 hovering translucent typed resource capsules
 * tethered to the pages above.
 */
export default function createModel(THREE, opts = {}) {
  const accent = opts.accent ?? 0x60a5fa;
  const group = new THREE.Group();
  group.name = 'Markdown2Model';

  const lecternMat = new THREE.MeshStandardMaterial({
    color: 0x1e2536,
    metalness: 0.55,
    roughness: 0.38,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a454,
    metalness: 0.82,
    roughness: 0.24,
  });
  const pageMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe4,
    metalness: 0.04,
    roughness: 0.72,
  });
  const inkMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.6,
  });
  const headingMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.5,
    roughness: 0.3,
  });

  // Angled drafting lectern stand
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.09, 0.78), lecternMat);
  base.position.set(0, 0.045, 0.02);
  group.add(base);

  const folio = new THREE.Group();
  folio.position.set(0, 0.24, 0.02);
  folio.rotation.x = 0.34;
  group.add(folio);

  // Brass spine & book covers
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.68, 12), brassMat);
  spine.rotation.x = Math.PI / 2;
  folio.add(spine);

  const leftCover = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.68), lecternMat);
  leftCover.position.set(-0.26, 0.01, 0);
  leftCover.rotation.z = -0.14;
  folio.add(leftCover);

  const rightCover = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.68), lecternMat);
  rightCover.position.set(0.26, 0.01, 0);
  rightCover.rotation.z = 0.14;
  folio.add(rightCover);

  // Crisp open pages
  const leftPage = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 0.62), pageMat);
  leftPage.position.set(-0.24, 0.04, 0);
  leftPage.rotation.z = -0.14;
  folio.add(leftPage);

  const rightPage = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 0.62), pageMat);
  rightPage.position.set(0.24, 0.04, 0);
  rightPage.rotation.z = 0.14;
  folio.add(rightPage);

  // Raised typographic heading & text lines on left page
  const h1 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.014, 0.045), headingMat);
  h1.position.set(-0.24, 0.072, -0.2);
  h1.rotation.z = -0.14;
  folio.add(h1);

  for (let i = 0; i < 5; i++) {
    const lineW = i === 4 ? 0.22 : 0.34;
    const line = new THREE.Mesh(new THREE.BoxGeometry(lineW, 0.008, 0.022), inkMat);
    line.position.set(-0.24 - (0.34 - lineW) * 0.5, 0.068, -0.1 + i * 0.075);
    line.rotation.z = -0.14;
    folio.add(line);
  }

  // Raised resource-frame slot on right page
  const slotFrame = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.014, 0.24), headingMat);
  slotFrame.position.set(0.24, 0.068, -0.1);
  slotFrame.rotation.z = 0.14;
  folio.add(slotFrame);

  for (let i = 0; i < 2; i++) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.008, 0.022), inkMat);
    line.position.set(0.24, 0.068, 0.12 + i * 0.075);
    line.rotation.z = 0.14;
    folio.add(line);
  }

  // 3 hovering typed opaque resource capsules above the codex
  const capsuleConfigs = [
    { pos: [-0.24, 0.72, -0.06], color: accent, geo: new THREE.BoxGeometry(0.18, 0.18, 0.18) },
    { pos: [0.04, 0.86, -0.12], color: 0xa78bfa, geo: new THREE.OctahedronGeometry(0.125, 0) },
    { pos: [0.28, 0.7, 0.04], color: 0x34d399, geo: new THREE.DodecahedronGeometry(0.115, 0) },
  ];

  const capsules = capsuleConfigs.map((cfg, idx) => {
    const mat = new THREE.MeshStandardMaterial({
      color: cfg.color,
      emissive: cfg.color,
      emissiveIntensity: 0.48,
      metalness: 0.35,
      roughness: 0.18,
    });
    const mesh = new THREE.Mesh(cfg.geo, mat);
    mesh.position.set(...cfg.pos);
    mesh.userData.baseY = cfg.pos[1];
    mesh.userData.phase = idx * 1.4;
    group.add(mesh);

    // Delicate brass wireframe halo around capsule
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.008, 8, 24), brassMat);
    ring.rotation.x = Math.PI / 2;
    mesh.add(ring);
    return mesh;
  });

  return {
    group,
    animate(t, _dt, state = {}) {
      const speed = state.hovered || state.selected ? 1.85 : 0.75;
      for (let i = 0; i < capsules.length; i++) {
        const c = capsules[i];
        c.position.y = c.userData.baseY + Math.sin(t * 1.7 * speed + c.userData.phase) * 0.042;
        c.rotation.y = t * (0.7 + i * 0.22) * speed;
        c.rotation.x = Math.sin(t * 0.9 + c.userData.phase) * 0.25;
      }
    },
  };
}
