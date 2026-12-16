"""Run LoRA SFT on prepared SkillFlux samples (for GPU / PAI-DSW)."""

import argparse
import json
from pathlib import Path
import time


def load_prepared(path):
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_bytes().splitlines() if line.strip()]


def as_tensors(row, device='cpu'):
    import torch
    inputs = torch.tensor([row['input_ids']], dtype=torch.long, device=device)
    labels = torch.tensor([row['labels']], dtype=torch.long, device=device)
    if inputs.shape != labels.shape or not (labels != -100).any():
        raise ValueError('invalid tensor shape or empty supervision')
    if not ((labels == -100) | (inputs == labels)).all():
        raise ValueError('target token mismatch')
    return inputs, labels


def resolve_model_dir(profile, model_dir=None):
    if model_dir:
        return str(model_dir)
    try:
        from modelscope import snapshot_download

        return snapshot_download(profile['base_model'], revision=profile.get('revision'))
    except ImportError:
        return profile['base_model']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package-dir', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--profile', default='qwen3-4b-lora')
    parser.add_argument('--prepared-dir', type=Path, default=Path('prepared'))
    parser.add_argument('--output-dir', type=Path, default=Path('output/adapter'))
    parser.add_argument('--model-dir', type=Path, help='optional local base model directory')
    parser.add_argument('--epochs', type=int, default=3)
    parser.add_argument('--lr', type=float, default=2e-4)
    parser.add_argument('--batch-size', type=int, default=1)
    parser.add_argument('--grad-accum', type=int, default=4)
    parser.add_argument('--seed', type=int, default=42)
    args = parser.parse_args()

    if (args.package_dir / 'profiles' / args.profile / 'tokenizer.lock.json').exists():
        if not args.model_dir:
            parser.error('pass --model-dir for the exact model revision in the profile')
    from peft import LoraConfig, get_peft_model
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    torch.manual_seed(args.seed)
    profile = json.loads((args.package_dir / 'profiles' / args.profile / 'profile.json').read_text())
    train_rows = load_prepared(args.prepared_dir / 'train.jsonl')
    if not train_rows:
        raise RuntimeError('no prepared training samples')

    model_path = resolve_model_dir(profile, args.model_dir)
    tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(model_path, torch_dtype=torch.bfloat16, device_map='auto')
    lora_cfg = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        target_modules=['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj'],
        bias='none',
        task_type='CAUSAL_LM',
    )
    model = get_peft_model(model, lora_cfg)
    model.train()

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr)
    started = time.monotonic()
    losses = []
    step = 0
    optimizer.zero_grad()

    for epoch in range(args.epochs):
        for i, row in enumerate(train_rows):
            input_ids, labels = as_tensors(row, model.device)
            out = model(input_ids=input_ids, labels=labels)
            loss = out.loss / args.grad_accum
            loss.backward()
            losses.append(float(out.loss.detach().cpu()))
            if (i + 1) % args.grad_accum == 0 or (i + 1) == len(train_rows):
                optimizer.step()
                optimizer.zero_grad()
                step += 1
        print(f'epoch {epoch + 1}/{args.epochs} mean_loss={sum(losses[-len(train_rows):]) / len(train_rows):.4f}')

    args.output_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(args.output_dir))
    tokenizer.save_pretrained(str(args.output_dir))
    report = {
        'profile_id': args.profile,
        'base_model': profile['base_model'],
        'seed': args.seed,
        'epochs': args.epochs,
        'optimizer_steps': step,
        'train_samples': len(train_rows),
        'final_loss': losses[-1],
        'mean_loss': sum(losses) / len(losses),
        'elapsed_s': round(time.monotonic() - started, 2),
        'adapter_dir': str(args.output_dir),
    }
    (args.output_dir / 'train_report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
