import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { encode, decode, TooLong, wrapAvif } from '../picoglyph.js';
import { EXAMPLE } from '../example.js';

const url = { alphabet: 'base64url', omitPadding: true };
const build = (first, content) => {
  const all = Buffer.concat([Buffer.from([first]), content]);
  return new Uint8Array(Buffer.concat([all.subarray(0, 1), createHash('sha256').update(all).digest().subarray(0, 3), content])).toBase64(url);
};
const named = (name, data) => Buffer.concat([Buffer.from([Buffer.byteLength(name)]), Buffer.from(name), data]);

test('files come back byte for byte', async () => {
  for (const [name, data] of [
    ['notes.txt', Buffer.from('hello '.repeat(500))],
    ['random.bin', randomBytes(900)],
    ['leeg.txt', Buffer.alloc(0)],
    ['naïve 日本.json', Buffer.from('{"a":1}')],
  ]) {
    const text = await encode(new File([data], name));
    assert.match(text, /^[\w-]+$/);
    const out = await decode(text);
    assert.equal(out.name, name);
    assert.deepEqual(Buffer.from(out.bytes), data);
  }
});

test('a whole link, line breaks and spaces are accepted', async () => {
  const text = await encode(new File(['some text'], 'a.txt'));
  const broken = `  https://example.org/picoglyph/#${text.slice(0, 9)}\n ${text.slice(9)}\n`;
  assert.equal(new TextDecoder().decode((await decode(broken)).bytes), 'some text');
});

test('a file that does not fit says how long the text would be', async () => {
  const file = new File([randomBytes(3000)], 'a.bin');
  const error = await encode(file, 3000).catch((e) => e);
  assert.ok(error instanceof TooLong);
  assert.equal((await encode(file, error.chars)).length, error.chars);
});

test('damaged, cut off and foreign text is refused', async () => {
  const text = await encode(new File([randomBytes(300)], 'a.bin'));
  const changed = text.slice(0, 50) + (text[50] === 'A' ? 'B' : 'A') + text.slice(51);
  await assert.rejects(decode(changed), /incomplete or damaged/);
  for (let cut = 1; cut < 9; cut++) await assert.rejects(decode(text.slice(0, -cut)), /incomplete or damaged|part of it is missing/);
  for (const bad of ['', 'E', 'hello world!', 'https://example.org/']) await assert.rejects(decode(bad), /not a picoglyph text/);
  await assert.rejects(decode(build(0x20, Buffer.alloc(9))), /newer version/);
  await assert.rejects(decode(build(0x1f, Buffer.alloc(9))), /newer version/);
});

test('a text that unpacks to more than 50 MB is stopped', async () => {
  const bomb = deflateRawSync(Buffer.alloc(60e6));
  await assert.rejects(decode(build(0x10, named('a.txt', bomb))), /more than 50 MB/);
});

test('file names cannot hold folders or hide the extension', async () => {
  for (const [bad, good] of [
    ['../../etc/passwd', 'passwd'], ['C:\\x\\y.txt', 'y.txt'], ['photo\u202egpj.exe', 'photogpj.exe'],
    ['.bashrc', 'bashrc'], ['a\nb\0.txt', 'ab.txt'], ['', 'file'], ['..', 'file'], ['x'.repeat(200) + '.txt', 'x'.repeat(56) + '.txt'],
  ]) assert.equal((await decode(build(0x11, named(bad, Buffer.from('x'))))).name, good);
});

test('impossible picture sizes are refused', async () => {
  for (const size of [[0, 0, 1, 0, 2], [1, 0, 0, 0, 2], [0xff, 0xff, 1, 0, 2], [1, 0, 1, 0, 0]])
    await assert.rejects(decode(build(0x12, Buffer.from([...size, ...Buffer.alloc(40)]))), /impossible size/);
});

test('a picture made with version 1 still opens, and its AVIF file is rebuilt exactly', async () => {
  const picture = await decode(EXAMPLE);
  assert.deepEqual([picture.width, picture.height, picture.redraw], [747, 1024, true]);
  const avif = Buffer.from(await picture.avif.arrayBuffer());
  assert.equal(createHash('sha256').update(avif).digest('hex'), 'aa1574da02f1d15fbe0ed782068184f395a118dbf06c2ae873dbe0989ba6e152');
});

test('the header left out of pictures is the one the encoder writes', async () => {
  const folder = new URL('../vendor/jsquash-avif/', import.meta.url);
  const { default: load } = await import(new URL('avif_enc.js', folder));
  const encoder = await load({ noInitialRun: true, wasmBinary: readFileSync(new URL('avif_enc.wasm', folder)) });
  for (const [width, height] of [[160, 120], [301, 201], [64, 1024], [1024, 683], [7, 3]]) {
    const data = randomBytes(width * height * 4).map((b, i) => i % 4 === 3 ? 255 : b >> 2);
    const avif = new Uint8Array(encoder.encode(data, width, height, {
      quality: 12, qualityAlpha: -1, speed: 8, subsample: 1, bitDepth: 8, tune: 0, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0,
      chromaDeltaQ: false, sharpness: 0, enableSharpYUV: false, lossless: false,
    }));
    const [kind, content] = wrapAvif(avif, width * 2, height * 2, 2, { width, height });
    assert.equal(kind, 2, `${width} x ${height} fell back to a complete AVIF`);
    assert.equal(content.length, avif.length - 282 + 5);
    const back = await decode(build(0x12, Buffer.from(content)));
    assert.deepEqual(Buffer.from(await back.avif.arrayBuffer()), Buffer.from(avif));
  }
});
