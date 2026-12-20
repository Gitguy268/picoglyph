# The picoglyph format, version 1

A picoglyph text is base64url (RFC 4648, the alphabet with `-` and `_`) without padding. A reader takes everything after the last `#`, so a link works as well, and ignores white space.

The decoded bytes are:

| Offset | Length | Meaning |
|---|---|---|
| 0 | 1 | version in the high 4 bits (`1`), kind in the low 4 bits |
| 1 | 3 | the first 3 bytes of the SHA-256 of byte 0 followed by the content |
| 4 | rest | the content |

A reader must refuse other versions, kinds it doesn't know, and a text whose checksum is wrong. Numbers are big-endian.

## Kinds 0 and 1: a file

| Length | Meaning |
|---|---|
| 1 | length of the name in bytes |
| that many | the name, UTF-8 |
| rest | the file: compressed with raw DEFLATE (RFC 1951) in kind 0, as it is in kind 1 |

Anyone can make a text, so a reader should limit how much it unpacks (this one stops at 50 MB), remove folders and control characters from the name, and never run or render the file by itself.

## Kind 2: a picture, redrawn by LvW-CoverSR

| Length | Meaning |
|---|---|
| 2 | width of the picture to show |
| 2 | height of the picture to show |
| 1 | scale `s`: the stored picture is `s` times smaller |
| rest | AV1 data: the content of the `mdat` box of an AVIF file |

The stored picture measures `max(1, round(width / s))` by `max(1, round(height / s))`, rounding halves up.

To get an AVIF file back, put the 282-byte header from `AVIF_HEADER` in [picoglyph.js](picoglyph.js) in front of the AV1 data and fill in:

| Offset | Length | Value |
|---|---|---|
| 124 | 4 | length of the AV1 data |
| 196 | 4 | stored width |
| 200 | 4 | stored height |
| 229 | 1 | AV1 level: the lowest 3 bits of AV1 byte 4, then the highest 2 bits of AV1 byte 5 |
| 274 | 4 | length of the AV1 data plus 8 |

The header describes an opaque 8-bit 4:2:0 picture in sRGB.

Then show it:

- `s` = 1: as it is.
- `s` > 1: run [LvW-CoverSR](https://huggingface.co/Lucasgitguy-co/LvW-CoverSR), which makes it 4 times larger, and scale the result to the width and height. A reader that can't run the model scales the stored picture directly. That is softer but still correct.

## Kind 3: a picture, not redrawn

| Length | Meaning |
|---|---|
| 2 | width of the picture to show |
| 2 | height of the picture to show |
| rest | a complete AVIF file |

Used for pictures with transparency. A reader scales it to the width and height.

## Later versions

The meaning of a kind never changes, so a text keeps working. A better model gets a new kind.
