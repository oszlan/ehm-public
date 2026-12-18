/* 从用户提供的 E 标识生成透明底应用图标、托盘图与 Windows ICO。 */
const fs = require('fs');
const path = require('path');
const Jimp = require('jimp');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'assets', 'icon-source.png');
const outDir = path.join(root, 'assets');
const buildDir = path.join(root, 'build');

function findBounds(image) {
  const { width, height, data } = image.bitmap;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < Math.min(height, 1400); y += 1) {
    for (let x = 0; x < Math.min(width, 1400); x += 1) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (Math.min(r, g, b) < 232) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

function makeIco(pngs) {
  const count = pngs.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const entries = [];
  let offset = 6 + count * 16;
  for (const png of pngs) {
    const entry = Buffer.alloc(16);
    const size = png.size >= 256 ? 0 : png.size;
    entry.writeUInt8(size, 0);
    entry.writeUInt8(size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.buffer.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buffer)]);
}

(async () => {
  const source = await Jimp.read(src);
  const bounds = findBounds(source);
  const pad = 12;
  const x = Math.max(0, bounds.minX - pad);
  const y = Math.max(0, bounds.minY - pad);
  const w = Math.min(source.bitmap.width - x, bounds.maxX - bounds.minX + pad * 2);
  const h = Math.min(source.bitmap.height - y, bounds.maxY - bounds.minY + pad * 2);
  const mark = source.clone().crop(x, y, w, h);

  mark.scan(0, 0, mark.bitmap.width, mark.bitmap.height, function scan(pixels) {
    for (let i = 0; i < pixels.length; i += 4) {
      const r = this.bitmap.data[i];
      const g = this.bitmap.data[i + 1];
      const b = this.bitmap.data[i + 2];
      const white = Math.min(r, g, b);
      if (white >= 245) {
        this.bitmap.data[i + 3] = 0;
      } else if (white >= 226) {
        this.bitmap.data[i + 3] = Math.round(((245 - white) / 19) * 255);
      }
    }
  });

  mark.autocrop({ tolerance: 0.02, cropOnlyFrames: false });
  const maxSide = 920;
  const scale = maxSide / Math.max(mark.bitmap.width, mark.bitmap.height);
  mark.resize(Math.round(mark.bitmap.width * scale), Math.round(mark.bitmap.height * scale), Jimp.RESIZE_BICUBIC);

  const canvas = new Jimp(1024, 1024, 0x00000000);
  canvas.composite(mark, Math.round((1024 - mark.bitmap.width) / 2), Math.round((1024 - mark.bitmap.height) / 2));
  await canvas.writeAsync(path.join(outDir, 'icon.png'));
  await canvas.clone().resize(1024, 1024).writeAsync(path.join(buildDir, 'icon.png'));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const size of icoSizes) {
    const target = canvas.clone().resize(size, size, Jimp.RESIZE_BICUBIC);
    const file = path.join(outDir, size === 16 || size === 32 || size === 256 ? `icon-${size}.png` : `icon-${size}.png`);
    await target.writeAsync(file);
    pngs.push({ size, buffer: fs.readFileSync(file) });
  }
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), makeIco(pngs));
  console.log(`icon generated: crop ${x},${y} ${w}x${h}`);
})();
