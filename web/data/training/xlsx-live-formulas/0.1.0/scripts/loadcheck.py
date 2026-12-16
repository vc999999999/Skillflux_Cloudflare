"""Load prepared examples in the real training reader and check loss masks. No model or optimizer."""

import argparse
import json
from pathlib import Path
from train import as_tensors, load_prepared


def main():
    import torch
    from torch.utils.data import DataLoader

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepared-dir", type=Path, default=Path("prepared"))
    args = parser.parse_args()
    report = dict(torch=torch.__version__, device="cpu", weights_loaded=False, optimizer_steps=0, splits={})
    seen = set()
    for split in ("train", "validation"):
        rows = load_prepared(args.prepared_dir / (split + ".jsonl"))
        totals = dict(rows=0, supervised_tokens=0, max_length=0, masked_tokens=0)
        for row in DataLoader(rows, batch_size=None, num_workers=0, collate_fn=lambda x: x):
            if row["sample_id"] in seen or row["split"] != split:
                raise ValueError("split or sample identity mismatch")
            seen.add(row["sample_id"])
            ids, labels = as_tensors(row)
            if ids.ndim != 2 or ids.size(0) != 1 or labels[0, 0] != -100 or (ids < 0).any():
                raise ValueError("unexpected tensor or first label")
            totals["supervised_tokens"] += int((labels != -100).sum())
            totals["masked_tokens"] += int((labels == -100).sum())
            totals["max_length"] = max(totals["max_length"], ids.size(1))
            totals["rows"] += 1
        report["splits"][split] = totals
    if not report["splits"]["train"]["rows"]:
        raise ValueError("no training rows")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
