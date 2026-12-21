import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createPip } from './pip.js';
export async function exportPip() {
  const { root, clips } = createPip();
  return new GLTFExporter().parseAsync(root, {
    binary: true,
    animations: clips,
  });
}
