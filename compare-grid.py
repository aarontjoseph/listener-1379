"""Recompute the grid comparison from three pinned public GBT files, offline."""

import argparse
import hashlib
import json
from pathlib import Path

import h5py
import hdf5plugin  # Register the bitshuffle decoder used in the GBT archive.
import numpy as np


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "grid-comparison.json"
ARCHIVE = "https://bldata.berkeley.edu/pipeline/AGBT16A_999_103/collate/"
PRODUCTS = [
    ("HIP28267", "03872_HIP28267_0008",
     "b430ce6a4bd4c17d3fdc2c0c0757f000aa31c7324c777edcb62a10f81a7fb54f"),
    ("HIP28267_OFF", "04198_HIP28267_OFF_0009",
     "cbc1ca9f04ed03f5503fa9b85afff35ced8553ddf3d8423b876f10ec23d3e7ff"),
]
HIP = "d0b41cf5d38b4128cf569f8c3d7d053ca923c7f5a1537a534b4a475e348dc688"
HIP_URL = ("https://raw.githubusercontent.com/UCBerkeleySETI/breakthrough/"
           "9fbb457da1c1404495927c2527542b25d788a616/GBT/filterbank_tutorial/"
           "blc04_guppi_57563_69862_HIP35136_0011.gpuspec.0002.fil")
N = 232
F0 = 1501.4634132385254
STEP = -0.00286102294921875
OFFSETS = [0, 64, 128, 192]


def verify(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"Unexpected input digest for {path.name}")


def middle(x):
    return np.partition(x, 128, axis=-1)[..., 128:129]


def analyze(data):
    if data.shape != (N, 65536) or not np.isfinite(data).all() or data.min() <= 0:
        raise ValueError("Invalid power samples")
    grid = []
    for channel in range(512, 65536, 1024):
        scores, bright, passed, neighbors = [], [], [], []
        for offset in OFFSETS:
            start = channel - offset
            raw = data[:, start:start + 256].astype(np.float64)
            ratio = raw / middle(raw)
            power = ratio.mean(axis=0)
            deviation = power - middle(power)
            scale = max(0.001, 1.4826 * middle(abs(deviation)).item())
            score = deviation / scale
            counts = (ratio >= 1.25).sum(axis=0)
            hits = (counts >= N * 0.6) & (score >= 8)
            scores.append(round(float(score[offset]), 2))
            bright.append(int(counts[offset]))
            passed.append(bool(hits[offset]))
            neighbors.append(int(hits[offset+1:offset+64].sum()))
        grid.append(dict(channel=channel, score=scores, bright=bright,
                         passed=passed, neighborHits=neighbors))
    return grid


def compare(folder, recording=None, target=None, control=None):
    path = recording or folder / "hip.fil"
    verify(path, HIP)
    raw = np.memmap(path, dtype="<f4", mode="r", offset=382, shape=(273, 65536))
    records = [dict(source="HIP35136", url=HIP_URL, sha256=HIP,
                    startMJD=57563.808587962965, sampleSeconds=1.073741824,
                    firstChannel=0, grid=analyze(raw[:N]))]
    for (name, suffix, digest), supplied in zip(PRODUCTS, (target, control)):
        filename = f"spliced_blc02030405_2bit_guppi_57470_{suffix}.gpuspec.0002.h5"
        path = supplied or folder / filename
        verify(path, digest)
        with h5py.File(path, "r") as f:
            d = f["data"]
            a = d.attrs
            start = 131072
            if (a["source_name"] != name or a["foff"] != STEP or
                    a["fch1"] + STEP * start != F0 or a["telescope_id"] != 6):
                raise ValueError("Unexpected target or frequency axis")
            region = np.s_[:N, 0, start:start+65536]
            if f["mask"][region].any():
                raise ValueError("Masked samples in comparison")
            records.append(dict(source=name, url=ARCHIVE + filename, sha256=digest,
                                startMJD=float(a["tstart"]), sampleSeconds=float(a["tsamp"]),
                                firstChannel=start, grid=analyze(d[region])))
    return dict(version="grid-pointings-1", rows=N, firstMHz=F0, stepMHz=STEP,
                offsets=OFFSETS, recordings=records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--recording", type=Path)
    parser.add_argument("--target", type=Path)
    parser.add_argument("--control", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    report = compare(args.folder, args.recording, args.target, args.control)
    for r in report["recordings"]:
        print(r["source"], "pass counts", np.sum([g["passed"] for g in r["grid"]], axis=0),
              "neighbor counts", np.sum([g["neighborHits"] for g in r["grid"]], axis=0),
              "all placements", sum(all(g["passed"]) for g in r["grid"]))
    if args.write:
        OUTPUT.write_text(json.dumps(report, separators=(",", ":")) + "\n", encoding="utf8", newline="\n")
    elif report != json.loads(OUTPUT.read_text(encoding="utf8")):
        raise ValueError("Comparison differs from the published results")
