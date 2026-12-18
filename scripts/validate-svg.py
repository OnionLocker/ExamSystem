"""Check static question diagrams with the standard XML parser, including decoded attributes."""
import json
import re
import sys
import xml.etree.ElementTree as ET
from decimal import Decimal, InvalidOperation
from pathlib import Path

SVG = "{http://www.w3.org/2000/svg}"
FORBIDDEN_TEXT_CHARS = re.compile(r"[\u2070-\u209F\u00B2\u00B3\u00B9]")
ACTIVE = {"script", "foreignobject", "iframe", "object", "embed", "style",
          "set", "animate", "animatemotion", "animatetransform", "animatecolor", "discard"}
PAINT = {"fill", "stroke", "stop-color", "flood-color", "lighting-color", "color"}
NEUTRAL = {"black", "white", "gray", "grey", "silver", "darkgray", "darkgrey", "dimgray",
           "dimgrey", "lightgray", "lightgrey", "gainsboro", "whitesmoke",
           "none", "transparent", "currentcolor", "inherit"}
NUMBER = r"[+-]?(?:[0-9]*\.)?[0-9]+(?:e[+-]?[0-9]+)?"
# 简写属性允许尺寸和线型等非颜色参数。图内 URL 和颜色函数应作为整项检查。
COMPOUND_PAINT = {"background", "background-image", "border", "outline", "text-decoration",
                  "box-shadow", "text-shadow", "filter"}
PAINT_TOKEN = re.compile(r"\b(?:url|rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)"
                         r"|#[\w-]+|\b[a-z][\w-]*", re.I)
NON_COLOR = {"solid", "dashed", "dotted", "double", "thin", "medium", "thick", "inset",
             "underline", "overline", "line-through", "wavy", "drop-shadow", "linear-gradient",
             "radial-gradient", "to", "top", "bottom", "left", "right", "center"}


def is_monochrome(value):
    value = value.strip().lower()
    if value in NEUTRAL or re.fullmatch(r"url\(#[\w.-]+\)", value):
        return True
    if re.fullmatch(r"#[0-9a-f]{3,4}|#[0-9a-f]{6}(?:[0-9a-f]{2})?", value):
        width = 1 if len(value) <= 5 else 2
        return value[1:1 + width] * 3 == value[1:1 + 3 * width]

    # 只接受明确的灰度值。透明度不影响前三个通道的判定。
    function = re.fullmatch(r"(rgba?|hsla?)\(([^()]*)\)", value)
    if not function:
        return False
    name, args = function.groups()
    if "," in args:
        parts = [part.strip() for part in args.split(",")]
    else:
        channels, slash, alpha = args.partition("/")
        parts = channels.split()
        if len(parts) != 3:
            return False
        if slash:
            parts.append(alpha.strip())
    if len(parts) not in (3, 4) or (len(parts) == 4 and not re.fullmatch(NUMBER + "%?", parts[3])):
        return False
    a, b, c = parts[:3]
    try:
        if name.startswith("hsl"):
            return (bool(re.fullmatch(NUMBER + "(?:deg|grad|rad|turn)?", a))
                    and bool(re.fullmatch(NUMBER + "%", b)) and Decimal(b[:-1]).is_zero()
                    and bool(re.fullmatch(NUMBER + "%", c)))
        unit = "%" if a.endswith("%") else ""
        return (all(re.fullmatch(NUMBER + unit, part) for part in (a, b, c))
                and len({Decimal(part.rstrip("%")) for part in (a, b, c)}) == 1)
    except InvalidOperation:
        return False


def check_paint(prop, value):
    if prop in COMPOUND_PAINT:
        paints = (t for t in PAINT_TOKEN.findall(value) if t.lower() not in NON_COLOR)
    else:
        paints = [value]
    for paint in paints:
        if not is_monochrome(paint):
            raise ValueError(f"黑白试卷禁止彩色或未许可的颜色值：{prop}={paint}")


def check_style(css):
    # 只查声明值，避免把选择器、图案 ID 或正文误判为颜色。
    css = re.sub(r"/\*.*?\*/", " ", css, flags=re.S)
    for declaration in re.split(r"[;{}]", css):
        key, colon, value = declaration.partition(":")
        if not colon:
            continue
        prop = key.strip().lower()
        value = re.sub(r"!\s*important\s*$", "", value, flags=re.I).strip()
        if prop in PAINT or prop.endswith("-color") or prop in COMPOUND_PAINT:
            check_paint(prop, value)


def check(file):
    text = Path(file).read_text(encoding="utf-8-sig")
    if re.search(r'<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|javascript\s*:', text, re.I):
        raise ValueError("禁止 XML 外部声明、处理指令和 javascript:")
    root = ET.fromstring(text)
    if root.tag != SVG + "svg":
        raise ValueError('根节点须为 <svg xmlns="http://www.w3.org/2000/svg">')
    for element in root.iter():
        tag = element.tag.split("}")[-1].lower()
        if tag == "style":
            # 样式块仍受静态安全限制，先指出具体违规色值。
            check_style("".join(element.itertext()))
        if not element.tag.startswith(SVG) or tag in ACTIVE:
            raise ValueError(f"不允许元素 <{tag}>")
        if tag in {"text", "tspan"}:
            # itertext 包括各层子元素后的尾文，字符引用也已由 XML 解码。
            found = FORBIDDEN_TEXT_CHARS.findall("".join(element.itertext()))
            if found:
                chars = "、".join(dict.fromkeys(found))
                raise ValueError(f'禁止 Unicode 上下标字符 {chars}，请改用 <tspan dy="..." font-size="...">')
        for key, value in element.attrib.items():
            attr = key.split("}")[-1].lower()
            if attr.startswith("on") or attr == "base":
                raise ValueError(f"不允许属性 {attr}")
            if attr in {"href", "src"} and not value.startswith("#"):
                raise ValueError("href / src 只允许图内 # 引用")
            if attr in PAINT or attr in COMPOUND_PAINT:
                check_paint(attr, value)
            elif attr == "style":
                check_style(value)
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
