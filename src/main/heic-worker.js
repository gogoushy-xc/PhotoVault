'use strict';

const { parentPort } = require('node:worker_threads');
const heicConvert = require('heic-convert');

if (!parentPort) {
  throw new Error('heic-worker must run inside a worker thread');
}

parentPort.on('message', async (message) => {
  const { id, buffer, quality = 0.94 } = message || {};
  try {
    if (!buffer || !buffer.byteLength) throw new Error('HEIC 数据为空');
    const output = await heicConvert({
      buffer,
      format: 'JPEG',
      quality
    });
    parentPort.postMessage({ id, data: output });
  } catch (error) {
    parentPort.postMessage({ id, error: error && error.message ? error.message : String(error) });
  }
});
