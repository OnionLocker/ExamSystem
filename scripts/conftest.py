"""scripts 目录的 pytest 公共夹具。

- `root`：test_quality_gate.py 里各用例声明的临时目录夹具。
- `_isolate_env`：逐例还原环境变量。有测试把 EXAM_DB 指到临时库后没还原，
  后面的用例就会去空库里查考点登记，误报“新子考点须先 --register”。
"""
import os

import pytest


@pytest.fixture
def root(tmp_path):
    return tmp_path


@pytest.fixture(autouse=True)
def _isolate_env():
    snapshot = dict(os.environ)
    try:
        yield
    finally:
        os.environ.clear()
        os.environ.update(snapshot)


@pytest.fixture(autouse=True)
def _isolate_quality_cache(tmp_path_factory):
    """quality_memory 按批次目录名缓存审核结果；测试目录名重复会跨轮命中旧缓存。"""
    os.environ["QUALITY_CACHE_DIR"] = str(tmp_path_factory.mktemp("quality-cache"))
