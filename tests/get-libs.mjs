/* Copies the CDN runtime libraries out of node_modules so the jsdom test
   server can serve them locally (tests never touch the network). */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const libs = path.join(here, 'libs');
fs.mkdirSync(libs, { recursive: true });

const copies = [
  ['node_modules/leaflet/dist/leaflet.js', 'leaflet.min.js'],
  ['node_modules/jszip/dist/jszip.min.js', 'jszip.min.js'],
  ['node_modules/exifr/dist/full.umd.js', 'exifr.umd.js'],
  ['node_modules/html2canvas-pro/dist/html2canvas-pro.min.js', 'html2canvas-pro.min.js'],
  ['node_modules/leaflet/dist/leaflet.css', 'leaflet.css']
];
for (const [src, dst] of copies) {
  fs.copyFileSync(path.join(root, src), path.join(libs, dst));
  console.log('lib ready:', dst);
}
