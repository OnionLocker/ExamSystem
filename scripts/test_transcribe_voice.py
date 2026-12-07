#!/usr/bin/env python3
import importlib.util
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


class TranscribeVoiceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.audio = self.home / "voice.wav"
        self.audio.write_bytes(b"audio" * 50)
        env = patch.dict(os.environ, {"CLIPROXY_API_KEY": "voice-key"}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        home = patch.object(Path, "home", return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        self.voice = self.load_voice()
        router = patch.object(self.voice.model_router, "ROUTER_PATH", self.home / "model-router.json")
        router.start()
        self.addCleanup(router.stop)
        self.set_profile()

    def set_profile(self, *, supports_audio=True):
        self.voice.model_router.ROUTER_PATH.write_text(json.dumps({
            "active": "cliproxy",
            "profiles": {"cliproxy": {
                "model": "gemini-4-hydrogen-xhigh",
                "base_url": "http://127.0.0.1:8889/v1/",
                "api_key_env": "CLIPROXY_API_KEY",
                "supports_audio": supports_audio,
            }},
        }))

    @staticmethod
    def load_voice():
        spec = importlib.util.spec_from_file_location(
            "voice_under_test", Path(__file__).with_name("transcribe_voice.py")
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def response(self, content="你好", finish="stop"):
        return {"choices": [{"message": {"content": content}, "finish_reason": finish}]}

    def mock_http(self, response):
        mocked = patch.object(self.voice.urllib.request, "urlopen")
        http = mocked.start()
        self.addCleanup(mocked.stop)
        http.return_value.__enter__.return_value.read.return_value = json.dumps(response).encode()
        return http

    def test_voice_follows_active_profile_without_voice_overrides(self):
        os.environ["OPENAI_BASE_URL"] = "http://127.0.0.1:8000/v1"
        os.environ["OPENAI_API_KEY"] = "text-only-key"
        os.environ.update(CLIPROXY_BASE_URL="http://voice.example/v1/", VOICE_TRANSCRIBE_MODEL="voice-model")
        http = self.mock_http(self.response())
        self.assertEqual(self.voice.transcribe_file(self.audio), "你好")
        http.assert_called_once()
        self.assertEqual(http.call_args.kwargs["timeout"], 540)
        request = http.call_args.args[0]
        self.assertEqual(request.full_url, "http://127.0.0.1:8889/v1/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer voice-key")
        payload = json.loads(request.data)
        self.assertEqual(payload["model"], "gemini-4-hydrogen-xhigh")
        self.assertGreater(payload["max_tokens"], 1024)
        self.assertEqual(payload["messages"][0]["content"][1]["type"], "input_audio")
        self.assertIn("[听不清]", payload["messages"][0]["content"][0]["text"])

    def test_profile_without_audio_fails_without_sending_audio(self):
        self.set_profile(supports_audio=False)
        http = self.mock_http(self.response())
        with self.assertRaisesRegex(RuntimeError, "当前模型不支持语音转写"):
            self.voice.transcribe_file(self.audio)
        http.assert_not_called()

    def test_api_key_environment_precedes_home_file(self):
        (self.home / ".hermes").mkdir()
        (self.home / ".hermes" / ".env").write_text('CLIPROXY_API_KEY="file-key"\n')
        os.environ["CLIPROXY_API_KEY"] = " env-key "
        http = self.mock_http(self.response())
        self.voice.transcribe_file(self.audio)
        self.assertEqual(http.call_args.args[0].get_header("Authorization"), "Bearer env-key")
        os.environ["CLIPROXY_API_KEY"] = " "
        self.voice.transcribe_file(self.audio)
        self.assertEqual(http.call_args.args[0].get_header("Authorization"), "Bearer file-key")

    def test_missing_or_empty_voice_key_never_uses_text_key(self):
        os.environ["CLIPROXY_API_KEY"] = ""
        os.environ["OPENAI_API_KEY"] = "text-only-key"
        (self.home / ".hermes").mkdir()
        env_file = self.home / ".hermes" / ".env"
        http = self.mock_http(self.response())
        for content in (None, "OPENAI_API_KEY=text-file-key\nCLIPROXY_API_KEY=''\n"):
            with self.subTest(content=content):
                if content is not None:
                    env_file.write_text(content)
                with self.assertRaisesRegex(RuntimeError, "CLIPROXY_API_KEY"):
                    self.voice.transcribe_file(self.audio)
        http.assert_not_called()

    def test_empty_outputs_fail(self):
        for response in ({"choices": []}, self.response(None), self.response(" \n"),
                         self.response('{"text":""}'), self.response('{"transcript":""}')):
            with self.subTest(response=response), patch.object(self.voice.urllib.request, "urlopen") as http:
                http.return_value.__enter__.return_value.read.return_value = json.dumps(response).encode()
                with self.assertRaisesRegex(RuntimeError, "转写为空"):
                    self.voice.transcribe_file(self.audio)
                http.assert_called_once()

    def test_truncated_output_fails_without_retry(self):
        http = self.mock_http(self.response("还没说完的文字", "length"))
        with self.assertRaisesRegex(RuntimeError, "转写未完成.*输出上限"):
            self.voice.transcribe_file(self.audio)
        http.assert_called_once()

    def test_wrapped_transcript_and_intent_result_remain_compatible(self):
        http = self.mock_http(self.response('```json\n{"transcript":"给我出五道题"}\n```'))
        with patch.object(self.voice, "taken_batch_ids", return_value={"existing"}), \
                patch.object(self.voice, "parse_spoken_intent", return_value={"text": "给我出五道题", "count": 5}) as parse:
            result = self.voice.run(self.audio, "", self.home / "unused.db")
        self.assertEqual(result, {"text": "给我出五道题", "count": 5, "status": "success"})
        parse.assert_called_once_with("给我出五道题", taken_batch_ids={"existing"})
        http.assert_called_once()

    def test_text_only_outputs_plain_transcript_without_accessing_exam_data(self):
        self.mock_http(self.response())
        with patch.object(self.voice.sys, "argv", ["transcribe_voice.py", "--file", str(self.audio), "--text-only"]), \
                patch.object(self.voice.sys, "stdout", new_callable=io.StringIO) as stdout, \
                patch.object(self.voice, "taken_batch_ids") as batches:
            self.assertEqual(self.voice.main(), 0)
        self.assertEqual(stdout.getvalue(), "你好\n")
        batches.assert_not_called()

    def test_file_conversion_does_not_overwrite_sibling_wav(self):
        source = self.home / "voice.mp3"
        source.write_bytes(b"source audio")
        original_wav = self.audio.read_bytes()

        def convert(args, **kwargs):
            self.assertEqual(kwargs["timeout"], 120)
            self.assertNotEqual(Path(args[-1]).parent, source.parent)
            Path(args[-1]).write_bytes(b"converted audio")

        with patch.object(self.voice.subprocess, "run", side_effect=convert) as ffmpeg, \
                patch.object(self.voice, "transcribe_file", return_value="你好") as transcribe, \
                patch.object(self.voice, "taken_batch_ids", return_value=set()), \
                patch.object(self.voice, "parse_spoken_intent", return_value={"text": "你好"}):
            result = self.voice.run(source, "", self.home / "unused.db")
        self.assertEqual(result["status"], "success")
        self.assertEqual(self.audio.read_bytes(), original_wav)
        self.assertEqual(source.read_bytes(), b"source audio")
        self.assertFalse(transcribe.call_args.args[0].exists())
        ffmpeg.assert_called_once()


if __name__ == "__main__":
    unittest.main()
