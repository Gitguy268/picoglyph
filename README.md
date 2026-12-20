<div align="center">

# picoglyph

Keep a picture or a small file in a piece of text.

[Try it](https://gitguy268.github.io/picoglyph/) | [Results](#results) | [How it works](#how-it-works) | [Use it in your own page](#use-it-in-your-own-page) | [Limits](#limits) | [The format](FORMAT.md)

[![CI](https://github.com/Gitguy268/picoglyph/actions/workflows/ci.yml/badge.svg)](https://github.com/Gitguy268/picoglyph/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![No dependencies to install](https://img.shields.io/badge/install-nothing-blue)

<img src="docs/page.webp" width="820" alt="The picoglyph page: a picture of a black labrador in a Santa hat on the left, and on the right the 2,848 characters it was made from, coloured by the picture">

</div>

picoglyph turns a picture into 1,000 to 8,000 characters of plain text. You can send that text in a chat or a mail, or as a link, and any modern browser turns it back into a picture of up to 1024 pixels. Small files work too, and come back exactly. There is no server and nothing is uploaded: the link itself contains the data.

A picture comes back as a close copy, not pixel for pixel. The text holds a very small version of it, and a small AI model on your own device redraws the rest.

| Original | From the text |
|---|---|
| 78.5 KB | 2,848 characters |

![The labrador with the Santa hat, original on the left and the version made from 2,848 characters on the right](docs/easy.webp)

That is an easy picture: one subject and a plain background. This is a hard one. The scene survives in 3,000 characters, but the dog's face is gone:

![A labrador in a snowy garden, original on the left and the version made from 3,000 characters on the right](docs/hard.webp)

## Results

I compared picoglyph with plain AVIF at the same number of bytes, on pictures I had not used for tuning: the 24 Kodak photos and 100 posters, illustrations and prints. The score is LPIPS, which estimates how different two pictures look to a person. Lower is better.

| Pictures | Bytes | Characters of text | Plain AVIF | picoglyph | picoglyph closer in |
|---|---|---|---|---|---|
| Photos | 1,000 | 1,334 | 0.696 | 0.550 | 24 of 24 |
| Photos | 2,000 | 2,667 | 0.561 | 0.468 | 24 of 24 |
| Photos | 4,000 | 5,334 | 0.444 | 0.388 | 23 of 24 |
| Posters and art | 1,000 | 1,334 | 0.550 | 0.377 | 79 of 79 |
| Posters and art | 2,000 | 2,667 | 0.437 | 0.297 | 93 of 99 |
| Posters and art | 4,000 | 5,334 | 0.310 | 0.215 | 91 of 100 |

AVIF could not get 21 of the posters down to 1,000 bytes and 1 down to 2,000, so those are left out of their rows. JPEG and WebP did worse than AVIF: at 2,000 bytes they score 0.684 and 0.607 on the photos.

The comparison is generous to AVIF. It was stored at five different sizes and I used the one that scored best against the original, which a real encoder can't know.

A score is not everything. In a portrait at 2,000 bytes I find the plain AVIF blurrier but the face truer, because the model bent the mouth. In the same test small print was unreadable in every format.

Making a text took 1 to 5 seconds on a MacBook Air M4 and opening one about 0.1 seconds.

## How it works

1. A file that fits in the length you chose is stored exactly, compressed with DEFLATE.
2. A picture that doesn't fit is made smaller, between 1/1 and 1/16 of its size, and stored as AVIF. The page picks the largest size that still has a decent quality, then raises the quality until the text is full.
3. Every small AVIF file starts with the same 282 bytes, so those are left out and put back by the reader.
4. The reader enlarges the picture with [LvW-CoverSR](https://github.com/Gitguy268/lvw-coversr), a 1.1 MB model that I trained earlier for album covers. It runs on the graphics chip through WebGPU.

A few bytes of SHA-256 are included, so the page can tell when a chat app cut off the end of a link.

<details>
<summary>Why not just a hash, or the Library of Babel?</summary>

A hash is short because it throws the file away. You can check a file with it, but you can't get the file back unless someone else still has it.

The Library of Babel does contain every page, but the address of a page is about as long as the page. There are so many possible pages that you need that many digits to point at one. The same holds for pictures.

So something has to give. picoglyph gives up exactness for pictures: it stores what the eye notices first and lets a model fill in likely detail. For files, where every byte matters, it only does what ordinary compression can do.

</details>

<details>
<summary>Why the model runs on my own WebGPU code</summary>

The usual way to run a model in a browser is onnxruntime-web, which is a download of 15 MB or more. That is a lot for looking at a picture of 3 KB. This model is 16 layers of the same kind, so [redraw.js](redraw.js) runs it in about 130 lines.

I compared it with the official ONNX file on three pictures: the results differ by less than 1 step out of 255 (59 dB PSNR).

</details>

## Run it on your own computer

```sh
git clone https://github.com/Gitguy268/picoglyph && cd picoglyph
python3 -m http.server 8796
```

Then open <http://localhost:8796>. On a Mac you can also double-click `start.command`. Opening `index.html` by itself doesn't work, because browsers block modules from a file.

There is nothing to build. Pushing to `main` publishes the page with GitHub Actions.

## Use it in your own page

```js
import { encode, decode, draw } from './picoglyph.js';

const text = await encode(file, 3000);      // a File, and the most characters you allow

const result = await decode(text);          // also accepts a whole link
if (result.avif) {
  const { canvas } = await draw(result);    // a picture
  document.body.append(canvas);
} else {
  console.log(result.name, result.bytes);   // a file
}
```

Copy `picoglyph.js`, `redraw.js`, `avif-worker.js`, `models/` and `vendor/` together. `encode` throws `TooLong` when a file doesn't fit, with the number of characters it would need in `chars`. For files, `encode` and `decode` also work in Node 25 and newer. [FORMAT.md](FORMAT.md) has everything needed to write a reader in another language.

## Limits

- Small faces, small print and fine texture can change or disappear. Don't use it for documents, evidence or anything where a detail matters.
- PDF, MP3, ZIP, video and large photos that must stay exact don't fit. They are already compressed.
- A text can't be changed or taken back once you have sent it, and anyone who has it can open it. It is not encrypted.
- A file that is stored exactly keeps its name and metadata, and a small photo can contain the place where it was taken. Pictures that are made smaller lose both.
- An animated picture that doesn't fit becomes a still.
- It needs a browser from late 2025 or newer (Chrome 140, Firefox 133, Safari 18.2). Without WebGPU the picture still opens, but softer.
- Some apps shorten long messages or links. I haven't tested which ones.

## Tested

| What | Result |
|---|---|
| Files, damaged and cut-off texts, oversized data, unsafe file names (`node --test test/`) | 9 tests pass |
| The page in Chromium 160, Firefox and WebKit through Playwright, at desktop and phone size | works, with and without WebGPU |
| A transparent PNG, a rotated phone photo, a 96 megapixel JPEG | come back upright and at the right size |
| An SVG with a script in it | shown, the script does not run |

Not tested: real phones, Safari itself, Windows, and other graphics chips than the M4.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).

## Licence

The code is MIT ([LICENSE](LICENSE)). The model weights are BSD-3-Clause and the AVIF encoder is Apache-2.0. The pictures of Spot are CC BY-SA 4.0. [NOTICE](NOTICE) has the details.
