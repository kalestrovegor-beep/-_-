'use strict';
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

// CRC32
const table = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  table[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeIcon(size) {
  const px = Buffer.alloc(size * (1 + size * 4));
  function set(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = y * (1 + size * 4) + 1 + x * 4;
    px[i] = r; px[i+1] = g; px[i+2] = b; px[i+3] = a;
  }
  // градиент фон: от #2ea7ff (верх-лево) к #7c4dff (низ-право)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * (size - 1));
      const r = Math.round(46 + (124 - 46) * t);
      const g = Math.round(167 + (77 - 167) * t);
      const b = Math.round(255 + (255 - 255) * t);
      // скруглить углы
      const cx = Math.min(x, size-1-x), cy = Math.min(y, size-1-y);
      const rad = size * 0.22;
      let a = 255;
      if (cx < rad && cy < rad) {
        const d = Math.sqrt((rad-cx)**2 + (rad-cy)**2);
        if (d > rad) a = 0;
      }
      set(x, y, r, g, b, a);
    }
  }
  // пузырь-подложка
  const c = size / 2, R = size * 0.34;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.sqrt((x-c)**2 + (y-c)**2);
    if (d <= R) {
      const cur = y*(1+size*4)+1+x*4;
      // лёгкий белый слой
      const br = px[cur], bg = px[cur+1], bb = px[cur+2];
      set(x,y, Math.min(255, br+20), Math.min(255,bg+20), Math.min(255,bb+20), px[cur+3]);
    }
  }
  // белый треугольник-«переключатель»
  const px0 = size*0.30, px1 = size*0.70;
  const pyTop = size*0.25, pyBottom = size*0.75;
  function inTri(x, y) {
    // вершины: (px0,pyTop),(px1,c),(px0,pyBottom) -> и (px1,pyTop),(px1,pyBottom) верхняя правая = прямоугольник? сделаем символ ">" из двух
    return false;
  }
  // Простой символ: нарисовать треугольник "play" направленный вправо
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // точка в треугольнике (px0,pyTop)-(px0,pyBottom)-(px1,c)
      const s = (px1-px0)*(y-pyTop) - (c-pyTop)*(x-px0);
      const t = (px1-px0)*(pyBottom-y) - (pyBottom-c)*(x-px0);
      const inZone = y >= pyTop && y <= pyBottom && x >= px0 && x <= px1 && x <= px0 + (px1-px0)*(y-pyTop)/(c-pyTop) && x <= px0 + (px1-px0)*(pyBottom-y)/(pyBottom-c);
      if (inZone) {
        const i = y*(1+size*4)+1+x*4;
        if (px[i+3] !== 0) set(x, y, 255,255,255,255);
      }
    }
  }
  // IDAT
  const raw = Buffer.from(px);
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size,0); ihdr.writeUInt32BE(size,4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA
  const png = Buffer.concat([
    Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return png;
}

[192, 512].forEach(s => fs.writeFileSync(path.join(__dirname, 'public', 'icons', `icon-${s}.png`), makeIcon(s)));
console.log('Icons written');