"""Check static question diagrams with the standard XML parser, including decoded attributes."""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

SVG = "{http://www.w3.org/2000/svg}"
ACTIVE = {"script", "foreignobject", "iframe", "object", "embed", "style",
          "set", "animate", "animatemotion", "animatetransform", "animatecolor", "discard"}


def check(file):
    text = Path(file).read_text(encoding="utf-8-sig")
    if re.search(r'<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|javascript\s*:', text, re.I):
        raise ValueError("禁止 XML 外部声明、处理指令和 javascript:")
    root = ET.fromstring(text)
    if root.tag != SVG + "svg":
        raise ValueError('根节点须为 <svg xmlns="http://www.w3.org/2000/svg">')
    for element in root.iter():
        tag = element.tag.split("}")[-1].lower()
        if not element.tag.startswith(SVG) or tag in ACTIVE:
            raise ValueError(f"不允许元素 <{tag}>")
        for key, value in element.attrib.items():
            attr = key.split("}")[-1].lower()
            if attr.startswith("on") or attr == "base":
                raise ValueError(f"不允许属性 {attr}")
            if attr in {"href", "src"} and not value.startswith("#"):
                raise ValueError("href / src 只允许图内 # 引用")
            if re.search(r'javascript\s*:|@import|url\s*\((?!#[\w.-]+\))|\\|/\*', value, re.I):
                raise ValueError(f"不允许脚本或外部资源 ({attr})")


if __name__ == "__main__":
    errors = {}
    for filename in json.load(sys.stdin):
        try:
            check(filename)
        except (ET.ParseError, ValueError, OSError) as error:
            errors[filename] = str(error)
    json.dump(errors, sys.stdout)
