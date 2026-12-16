"""Materialize one public task or check its result in a separate, offline Docker container."""

import argparse
import base64
import json
from pathlib import Path
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--extract", type=Path)
    group.add_argument("--submission", type=Path)
    parser.add_argument("--image", help="Locally available Linux image for grading")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1] / "evaluation"
    task = json.loads((root / "tasks.jsonl").read_text())
    case = json.loads((root / task["input"]).read_text())
    if args.extract:
        args.extract.mkdir(exist_ok=False, parents=True)
        for name, data in case["inputs"].items():
            if name != Path(name).name or name in {".", ".."}:
                raise ValueError("unsafe file name")
            with (args.extract / name).open("xb") as f:
                f.write(base64.b64decode(data, validate=True))
        print(task["prompt"])
        return
    if not args.image or args.image.startswith("-"):
        parser.error("a local Docker image is required to execute the grader")
    outputs = {}
    for name in case["deliverables"]:
        f = args.submission / name
        if f.name != name or f.is_symlink() or not f.is_file() or f.stat().st_size > 4_000_000:
            raise ValueError("missing or invalid deliverable")
        outputs[name] = base64.b64encode(f.read_bytes()).decode()
    result = isolated(args.image, (root / task["grader"]).read_text(), dict(case=case, outputs=outputs))
    print(json.dumps(result, indent=2))
    if not result or not all(v is True for v in result.values()):
        raise SystemExit(1)


def isolated(image, program, payload):
    if not image or image.startswith("-"):
        raise ValueError("invalid Docker image")
    cmd = [
        "docker",
        "run",
        "-i",
        "--rm",
        "--pull=never",
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=320",
        "--memory=768m",
        "--cpus=2",
        "--user=10001:10001",
        "--ulimit",
        "fsize=16777216:16777216",
        "--workdir=/state/work",
        "-e",
        "HOME=/state/home",
        "-e",
        "TMPDIR=/state/tmp",
    ]
    for part in ("work", "home", "tmp"):
        cmd.extend(["--tmpfs", f"/state/{part}:rw,nosuid,nodev,size=48m,uid=10001,gid=10001,mode=700"])
    cmd.extend([image, "timeout", "65", "python3", "-I", "-B", "-c", program])
    r = subprocess.run(cmd, input=json.dumps(payload).encode(), capture_output=True, timeout=80)
    if r.returncode:
        raise SystemExit("The isolated grader did not complete. Check the image and the submission.")
    return json.loads(r.stdout)


if __name__ == "__main__":
    main()
