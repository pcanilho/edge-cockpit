# Signature reader data

`digits.bin` and `icons.bin` are the digit and HUD icon samples the signature reader (`src/scan.rs`) matches against. They are converted from the sample sets of [SC Signature](https://github.com/loggood22/sc-signature) (digit samples rendered from open fonts, plus samples cut from game screenshots), and the signature table in `scan.rs` comes from its `shared/signatures.csv`, which credits scminer.rocks, the Citizen Starter Guide and community lists.

Format: a little-endian `u32` count, then per sample one label byte, one weight byte and 262 bytes of features (each value × 512): a 16 × 16 bilinear scale of the glyph plus six aspect slots.

## NOTICE

Used under the MIT licence:

```
MIT License

Copyright (c) 2026 SC Signature contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
