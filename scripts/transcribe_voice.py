#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 Hermes 语音口述转成文字，并收成专项出题参数。"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scheduler_common import DB, local_today
from spoken_quiz_intent import parse_spoken_intent
import model_router

FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.I | re.M)


def taken_batch_ids(db_path: Path) -> set[str]:
    if not db_path.is_file():
        return set()
    conn = sqlite3.connect(db_path, timeout=10)
    try:
        rows = conn.execute(
            "SELECT DISTINCT batch_id FROM questions WHERE batch_id LIKE ?",
            (f"{local_today():%Y%m%d}_hermes_%",),
        ).fetchall()
    finally:
        conn.close()
    return {str(row[0]) for row in rows if row and row[0]}


def decode_data_url(raw: str) -> tuple[bytes, str]:
    text = (raw or "").strip()
    if text.startswith("data:") and "," in text:
        header, payload = text.split(",", 1)
        mime = "audio/webm"
        if ":" in header:
            mime = header.split(":", 1)[1].split(";", 1)[0] or mime
        return __import__("base64").b64decode(payload), mime
    return __import__("base64").b64decode(text), "audio/webm"


def write_source(path: Path, data: bytes, mime: str) -> Path:
    ext = {
        "audio/webm": ".webm",
        "audio/ogg": ".ogg",
        "audio/mpeg": ".mp3",
        "audio/mp4": ".m4a",
        "audio/aac": ".aac",
        "audio/wav": ".wav",
        "audio/x-wav": ".wav",
    }.get(mime.split(";")[0], ".bin")
    dest = path.with_suffix(ext)
    dest.write_bytes(data)
    return dest


def to_wav(src: Path, dest: Path) -> Path:
    if src.suffix.lower() == ".wav":
        return src
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(src), "-ac", "1", "-ar", "16000", str(dest)],
            check=True,
            capture_output=True,
            timeout=120,
        )
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return src
    return dest if dest.is_file() and dest.stat().st_size > 0 else src


def transcribe_file(path: Path) -> str:
    if not model_router.supports_audio():
        raise RuntimeError("当前模型不支持语音转写，请切换到支持音频输入的模型。")
    raw = path.read_bytes()
    if len(raw) < 200:
        raise ValueError("录音太短")
    key = model_router.resolve_api_key().strip()
    if not key:
        raise RuntimeError(f"{model_router.resolve_api_key_env()} 未配置")
    fmt = path.suffix.lower().lstrip(".") or "wav"
    if fmt == "wave":
        fmt = "wav"
    payload = json.dumps(
        {
            "model": model_router.resolve_model(),
            "max_tokens": 8192,
            "temperature": 0,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": "只转写这段中文口语。不要解释，不要翻译，不要补全没说的词。听不清的部分标注[听不清]，不要猜测。",
                        },
                        {
                            "type": "input_audio",
                            "input_audio": {
                                "data": __import__("base64").b64encode(raw).decode("ascii"),
                                "format": fmt,
                            },
                        },
                    ],
                }
            ],
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        f"{model_router.resolve_base_url()}/chat/completions",
        data=payload,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
        },
    )
    with urllib.request.urlopen(request, timeout=540) as response:
        data = json.loads(response.read().decode("utf-8"))
    choice = (data.get("choices") or [{}])[0]
    if choice.get("finish_reason") == "length":
        raise RuntimeError("转写未完成：达到模型输出上限，未返回完整结果")
    text = str(choice.get("message", {}).get("content") or "").strip()
    text = FENCE.sub("", text).strip()
    if text.startswith("{") and text.endswith("}"):
        try:
            parsed = json.loads(text)
            text = str(parsed.get("text") or parsed.get("transcript") or "").strip()
        except json.JSONDecodeError:
            pass
    if not text:
        raise RuntimeError("转写为空")
    return text


def transcribe(file: Path | None, data_url: str) -> str:
    with tempfile.TemporaryDirectory(prefix="voice-") as tmp:
        folder = Path(tmp)
        if file:
            src = file
        else:
            data, mime = decode_data_url(data_url)
            src = write_source(folder / "voice", data, mime)
        wav = to_wav(src, folder / "converted.wav")
        return transcribe_file(wav)


def run(file: Path | None, data_url: str, db_path: Path) -> dict:
    text = transcribe(file, data_url)
    intent = parse_spoken_intent(text, taken_batch_ids=taken_batch_ids(db_path))
    intent["status"] = "success"
    return intent


def main() -> int:
    parser = argparse.ArgumentParser(description="语音转写 + 出题意图")
    parser.add_argument("--file", type=Path)
    parser.add_argument("--data-url-file", type=Path)
    parser.add_argument("--db", type=Path, default=DB)
    parser.add_argument("--text-only", action="store_true", help="只输出转写文字，不解析出题意图")
    args = parser.parse_args()
    if not args.file and not args.data_url_file:
        raise SystemExit("需要 --file 或 --data-url-file")
    data_url = args.data_url_file.read_text(encoding="utf-8") if args.data_url_file else ""
    try:
        if args.text_only:
            print(transcribe(args.file, data_url))
        else:
            print(json.dumps(run(args.file, data_url, args.db), ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        message = str(exc)[:500]
        if args.text_only:
            print(message, file=sys.stderr)
        else:
            print(json.dumps({"status": "error", "text": "", "message": message}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
