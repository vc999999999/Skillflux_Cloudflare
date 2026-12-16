"""Prepare tokenized SFT tensors and verify label masks from a SkillFlux public package."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys


def read_jsonl(path):
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_bytes().splitlines() if line.strip()]


def render_sample(tokenizer, sample, sup, max_length):
    messages = sample['messages']
    tools = sample['tools']

    def template(history, add_prompt=False):
        return tokenizer.apply_chat_template(
            history, tokenize=False, tools=tools, add_generation_prompt=add_prompt, enable_thinking=False
        )

    text = template(messages)
    enc = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True)
    ids = enc['input_ids']
    if len(ids) > max_length:
        raise ValueError(f'exceeds max_length {len(ids)} > {max_length}')
    labels = [-100] * len(ids)
    selected = set(sup['target_call_ids'])
    intervals = []

    def mark(msg_idx, a, b, cid=None):
        indices = [j for j, (s, e) in enumerate(enc['offset_mapping']) if s < b and e > a]
        if not indices:
            raise ValueError(f'empty token span {msg_idx}/{cid}')
        decoded = tokenizer.decode(ids[indices[0] : indices[-1] + 1], clean_up_tokenization_spaces=False)
        if decoded != text[a:b]:
            raise ValueError(f'nonseparable token span {msg_idx}/{cid}')
        for j in indices:
            labels[j] = ids[j]
        intervals.append((indices[0], indices[-1] + 1))

    for idx in sup['target_message_indices']:
        msg = messages[idx]
        if msg['role'] != 'assistant':
            raise ValueError(f'non-assistant target at {idx}')
        prefix = template(messages[:idx], add_prompt=True)
        if not text.startswith(prefix):
            raise ValueError(f'prefix drift at {idx}')
        start = len(prefix)
        end = text.index('<|im_end|>', start)
        after = end + len('<|im_end|>')
        calls = msg.get('tool_calls', [])
        if not calls:
            if idx != len(messages) - 1 or not sup.get('terminal_supervised'):
                raise ValueError(f'unexpected text target at {idx}')
            content_start = end - len(msg['content'])
            if text[len(prefix) : content_start] not in ('', '<think>\n\n</think>\n\n'):
                raise ValueError(f'terminal template mismatch at {idx}')
            mark(idx, content_start, after)
            continue
        parts = list(re.finditer(r'<tool_call>\n(.*?)\n</tool_call>', text[start:end], re.S))
        if len(parts) != len(calls):
            raise ValueError(f'render lost tool_call at {idx}')
        for call, match in zip(calls, parts):
            if json.loads(match[1]) != call['function']:
                raise ValueError(f'tool_call payload changed at {idx}')
            if call['id'] not in selected:
                continue
            left = start + match.start()
            right = start + match.end()
            if len(calls) == 1 and left == start and right == end:
                right = after
            mark(idx, left, right, call['id'])

    if not intervals or any(a[1] > b[0] for a, b in zip(intervals, intervals[1:])):
        raise ValueError('empty or overlapping intervals')
    return {'sample_id': sample['sample_id'], 'split': sample['split'], 'input_ids': ids, 'labels': labels}


def resolve_tokenizer(profile, model_dir=None, lock=None):
    from transformers import AutoTokenizer

    if lock:
        if lock['base_model'] != profile['base_model'] or lock['revision'] != profile['revision']:
            raise ValueError('tokenizer revision mismatch')
        if not model_dir:
            raise ValueError('pass --tokenizer-dir with the pinned tokenizer files')
        for name, expected in lock['sha256'].items():
            if Path(name).name != name or name in ('.', '..'):
                raise ValueError('unsafe tokenizer file name')
            if hashlib.sha256((model_dir / name).read_bytes()).hexdigest() != expected:
                raise ValueError('tokenizer digest mismatch: ' + name)
    if model_dir:
        return AutoTokenizer.from_pretrained(str(model_dir), local_files_only=True, trust_remote_code=False)
    try:
        from modelscope import snapshot_download

        local = snapshot_download(profile['base_model'], revision=profile.get('revision'))
        return AutoTokenizer.from_pretrained(local, trust_remote_code=False)
    except ImportError:
        return AutoTokenizer.from_pretrained(
            profile['base_model'], revision=profile.get('revision'), trust_remote_code=False
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package-dir', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--profile', default='qwen3-4b-lora')
    parser.add_argument('--out-dir', type=Path, default=Path('prepared'))
    parser.add_argument('--tokenizer-dir', type=Path, help='optional local tokenizer/model directory')
    args = parser.parse_args()

    pkg = args.package_dir
    profile = json.loads((pkg / 'profiles' / args.profile / 'profile.json').read_text())
    max_len = int(profile.get('context_limit', profile.get('max_length', 4096)))
    label_rows = read_jsonl(pkg / 'labels/supervision.jsonl') + read_jsonl(pkg / 'labels/validation.jsonl')
    supervision = {row['sample_id']: row for row in label_rows}
    if len(supervision) != len(label_rows):
        raise ValueError('duplicate supervision ID')
    lock_path = pkg / 'profiles' / args.profile / 'tokenizer.lock.json'
    lock = json.loads(lock_path.read_text()) if lock_path.is_file() else None
    tokenizer = resolve_tokenizer(profile, args.tokenizer_dir, lock)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    rejected = []
    counts = {}
    supervised_tokens = 0
    lengths = []

    for split in ('train', 'validation'):
        rows = read_jsonl(pkg / 'data' / f'{split}.jsonl')
        out_path = args.out_dir / f'{split}.jsonl'
        kept = 0
        with out_path.open('w', encoding='utf-8') as f:
            for row in rows:
                sid = row['sample_id']
                if sid not in supervision:
                    rejected.append({'sample_id': sid, 'reason': 'missing supervision'})
                    continue
                try:
                    encoded = render_sample(tokenizer, row, supervision[sid], max_len)
                except ValueError as exc:
                    rejected.append({'sample_id': sid, 'reason': str(exc)})
                    continue
                f.write(json.dumps(encoded, ensure_ascii=False) + '\n')
                kept += 1
                lengths.append(len(encoded['input_ids']))
                supervised_tokens += sum(1 for x in encoded['labels'] if x != -100)
        counts[split] = kept

    report = {
        'profile_id': args.profile,
        'splits': counts,
        'supervised_tokens': supervised_tokens,
        'min_length': min(lengths) if lengths else 0,
        'max_length': max(lengths) if lengths else 0,
        'rejected': rejected,
    }
    (args.out_dir / 'prepare_report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if counts.get('train', 0) == 0 or rejected:
        sys.exit(2)


if __name__ == '__main__':
    main()
