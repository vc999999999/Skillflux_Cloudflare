"""Replay reviewed tool calls offline. This checks the recorded actions, without running a model."""

import argparse
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

# Code executed exclusively in Docker. The host passes recorded arguments as JSON.
RUNNER = r"""
import base64, hashlib, json, subprocess, sys
from pathlib import Path
p=json.load(sys.stdin)
for name,content in p['inputs'].items():
    if not name or name!=Path(name).name or name in ('.','..'):
        raise ValueError('unsafe input')
    with open(name,'xb') as f:
        f.write(base64.b64decode(content, validate=True))
feedback={}
for call in p['calls']:
    name=call['function']['name']
    args=call['function']['arguments']
    body=b''
    if name in ('python','playwright','browser','openpyxl','bash'):
        if name=='bash':
            cmd=args['command']
        else:
            if name in ('browser','openpyxl'):
                source="request="+repr(args)+"\n"+p['tools'][name]
            else:
                source=args['script']
            if name in ('playwright','browser'):
                source=p['tools']['page'].replace('SCRIPT',repr(source))
            cmd="python3 - <<'ROLO_INPUT'\n"+source+"\nROLO_INPUT"
        argv=['bash','--noprofile','--norc','-c',cmd]
    elif name=='grep':
        argv=['grep','-rnF','--',args['pattern'],args['path']]
    elif name in ('read','ls','edit','write'):
        argv=['python3','-I','-B','-c',p['tools']['files']]
        body=json.dumps([name,args]).encode()
    else:
        raise ValueError('undeclared action')
    r=subprocess.run(['timeout','-k','1','25',*argv],input=body,capture_output=True,timeout=30)
    text=(r.stdout+r.stderr).decode(errors='replace')
    if len(text)>6000:
        raise ValueError('unexpected output length')
    feedback[call['id']]=text+'\n[exit '+str(r.returncode)+']'
files={}
book=None
for f in sorted(Path('.').rglob('*')):
    if f.is_symlink():
        raise ValueError('unexpected symbolic link')
    if f.is_file():
        if f.stat().st_size>4_000_000:
            raise ValueError('unexpected file size')
        data=f.read_bytes()
        files[str(f)]=hashlib.sha256(data).hexdigest()
        if str(f)=='fixed.xlsx':
            book=base64.b64encode(data).decode()
print(json.dumps(dict(feedback=feedback,files=files,workbook=book)))
"""


def sheet_hash(blob):
    """Hash member names and their bytes except for the volatile last-modified field."""
    h = sha256()
    with ZipFile(BytesIO(blob)) as book:
        members = book.infolist()
        if len(members) > 300 or sum(x.file_size for x in members) > 16_000_000:
            raise ValueError("oversized workbook")
        for member in sorted(members, key=lambda m: m.filename):
            data = book.read(member)
            if member.filename == "docProps/core.xml":
                data = re.sub(rb"(<dcterms:modified\b[^>]*>)[^<]*(</dcterms:modified>)", rb"\1\2", data)
            h.update(sha256(member.filename.encode()).digest() + sha256(data).digest())
    return h.hexdigest()


def normalize(text):
    return re.sub(r"Ran (\d+) tests? in [0-9.]+s", r"Ran \1 tests", text)


def main():
    from evaluate import isolated

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True, help="Trusted local Docker image built for this package")
    parser.add_argument("--sample-id")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]

    def rows(path):
        return [json.loads(line) for line in (root / path).read_bytes().splitlines() if line.strip()]

    tools = json.loads((root / "runtime/tools.json").read_bytes())
    evidence = {v["sample_id"]: v for v in rows("evidence/detail.jsonl")}
    inputs = {v["sample_id"]: v["files_base64"] for v in rows("inputs/tasks.jsonl")}
    seen = set()
    for sample in rows("data/train.jsonl") + rows("data/validation.jsonl"):
        sid = sample["sample_id"]
        if args.sample_id and args.sample_id != sid:
            continue
        if sid in seen or sid not in inputs or sid not in evidence:
            raise ValueError("mismatched inputs or evidence")
        calls = [c for m in sample["messages"] for c in m.get("tool_calls", [])]
        expected = {
            m["tool_call_id"]: normalize(m["content"]) for m in sample["messages"] if m["role"] == "tool"
        }
        if not calls or len(calls) != len(expected):
            raise ValueError("unmatched calls")
        result = isolated(args.image, RUNNER, dict(inputs=inputs[sid], calls=calls, tools=tools))
        if {k: normalize(v) for k, v in result["feedback"].items()} != expected:
            raise ValueError("different tool feedback for " + sid)
        hashes = dict(evidence[sid]["output_sha256"])
        if "fixed.xlsx" in hashes:
            if sheet_hash(b64decode(result["workbook"], validate=True)) != evidence[sid]["workbook_hash"]:
                raise ValueError("workbook content changed for " + sid)
            del hashes["fixed.xlsx"], result["files"]["fixed.xlsx"]
        if result["files"] != hashes:
            raise ValueError("different output for " + sid)
        seen.add(sid)
        print(sid, len(calls), "actions verified", flush=True)
    if not seen or (not args.sample_id and not (seen == set(evidence) == set(inputs))):
        raise ValueError("missing or orphaned samples")


if __name__ == "__main__":
    main()
