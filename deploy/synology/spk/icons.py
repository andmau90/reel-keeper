#!/usr/bin/env python3
"""Generate simple ReelKeeper PNG icons without third-party dependencies."""
import math
import os
import struct
import sys
import zlib


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(
        ">I", zlib.crc32(kind + data) & 0xFFFFFFFF
    )


def png(size):
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            px, py = (x + 0.5) * 128 / size, (y + 0.5) * 128 / size
            distance = math.hypot(px - 64, py - 64)
            color = (23, 35, 52, 255)
            if 19 <= px <= 109 and 26 <= py <= 102:
                color = (38, 57, 76, 255)
            if 19.5 <= distance <= 26.5 or any(
                math.hypot(px - cx, py - cy) < 4
                for cx, cy in [(64, 64), (64, 49), (79, 64), (64, 79), (49, 64)]
            ):
                color = (241, 188, 98, 255)
            row.extend(color)
        rows.append(row)
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(
        b"IDAT", zlib.compress(b"".join(rows), 9)
    ) + chunk(b"IEND", b"")


destination = sys.argv[1]
os.makedirs(os.path.join(destination, "ui", "images"), exist_ok=True)
for dimension in (16, 24, 32, 48, 64, 72, 256):
    with open(os.path.join(destination, "ui", "images", f"app_{dimension}.png"), "wb") as file:
        file.write(png(dimension))
for dimension, name in ((72, "PACKAGE_ICON.PNG"), (256, "PACKAGE_ICON_256.PNG")):
    with open(os.path.join(destination, name), "wb") as file:
        file.write(png(dimension))
