'use strict';

const { app } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const sizeOf = require('image-size');
const images = require('../src/main/images');

app.whenReady().then(async () => {
  const root = process.cwd();
  const fixtures = [
    path.join(root, 'test-fixtures', 'orientation', 'landscape_6.jpg'),
    path.join(root, 'test-fixtures', 'orientation', 'exif-camera.jpg'),
    path.join(root, 'test-fixtures', 'orientation', 'hmd_nokia_8.3_5g.heif'),
    path.join(root, 'demo', '01-city-waterfront.heic'),
    path.join(root, 'demo', '03-golden-gate.jpg')
  ];
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'honeyview-test-'));
  const outputDir = path.join(root, 'test-fixtures', 'generated');
  fs.mkdirSync(outputDir, { recursive: true });
  images.init(cacheDir);
  try {
    for (const file of fixtures) {
      if (!fs.existsSync(file)) {
        console.log('MISSING', file);
        continue;
      }
      console.log('\n===', path.basename(file), fs.statSync(file).size, 'bytes');
      try {
        const meta = await images.getMetadata(file);
        console.log('meta:', {
          width: meta.width,
          height: meta.height,
          display: [meta.displayWidth, meta.displayHeight],
          orientation: meta.orientation,
          make: meta.make,
          model: meta.model,
          iso: meta.iso,
          fNumber: meta.fNumber,
          exposure: meta.exposureTime
        });
      } catch (error) {
        console.log('meta error:', error.message);
      }
      try {
        const thumb = await images.getThumbnail(file, 300);
        const thumbPath = fileURLToPath(thumb.url);
        const outputPath = path.join(outputDir, `${path.parse(file).name}-thumb.jpg`);
        fs.copyFileSync(thumbPath, outputPath);
        console.log('thumb:', sizeOf(thumbPath), '->', outputPath, 'fallback:', Boolean(thumb.fallback));
      } catch (error) {
        console.log('thumb error:', error.message);
      }
      if (/\.(heic|heif)$/i.test(file)) {
        try {
          const started = Date.now();
          const full = await images.getFullImage(file);
          const fullPath = fileURLToPath(full.url);
          const dimensions = sizeOf(fullPath);
          const outputPath = path.join(outputDir, `${path.parse(file).name}-full.jpg`);
          fs.copyFileSync(fullPath, outputPath);
          console.log('full:', dimensions, `converted in ${Date.now() - started}ms ->`, outputPath);
        } catch (error) {
          console.log('full error:', error.message);
        }
      }
    }
  } finally {
    images.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
    app.quit();
  }
});
