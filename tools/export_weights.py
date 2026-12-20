"""Writes the LvW-CoverSR weights in the order redraw.js reads them, as 16-bit floats.
python tools/export_weights.py lvw-coversr-x4.safetensors   (from https://huggingface.co/Lucasgitguy-co/LvW-CoverSR)"""
import sys
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file

weights = load_file(sys.argv[1])
parts = []
for i in range(0, 31, 2):
    w, b = weights[f"body.{i}.weight"], weights[f"body.{i}.bias"]
    slope = weights.get(f"body.{i + 1}.weight", np.ones_like(b))
    w = np.pad(w, ((0, 0), (0, -w.shape[1] % 4), (0, 0), (0, 0)))
    out, inp = w.shape[:2]
    # neighbour, input group, output group, input channel, output channel: one mat4x4f per pair of groups
    parts.append(w.reshape(out // 4, 4, inp // 4, 4, 9).transpose(4, 2, 0, 3, 1))
    parts += [b, slope]
data = np.concatenate([p.ravel() for p in parts]).astype("<f2")
assert np.isfinite(data).all()
target = Path(__file__).parent.parent / "models" / "coversr-v1.bin"
target.write_bytes(data.tobytes())
print(target, len(data), "numbers,", target.stat().st_size, "bytes")
