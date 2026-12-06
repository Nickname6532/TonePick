#!/usr/bin/env python3
"""나무위키 '기타/제조사' 문서를 읽어 backend/data/manufacturers.json 을 생성한다.

사용:  python3 scripts/fetch_manufacturers.py [저장 경로]
문서에 나열된 항목(국산/외산, 하위 브랜드 포함)을 모두 전체 제조사로 취급한다.
"""
import html
import json
import re
import sys
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

URL = "https://namu.wiki/w/" + urllib.parse.quote("기타/제조사")
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "backend" / "data" / "manufacturers.json"

HANGUL = re.compile(r"[가-힣]")
# 문서에는 영문 표기가 없지만 널리 쓰이는 공식 영문명(검색 편의용 별칭)
KNOWN_EN = {
    "다이나톤": "Dynatone", "데임": "Dame", "삼익": "Samick", "영창악기": "Young Chang",
    "크래프터": "Crafter", "세고비아": "Segovia", "콜트": "Cort", "아람기타": "Aram",
    "헥스": "HEX",
}
FIX_CASE = {"lowden": "Lowden", ".strandberg*": "Strandberg", "jackson": "Jackson", "kiesel": "Kiesel"}


def fetch():
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf8")


class Parser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.items = []
        self.stack = []
        self.head = None
        self.hbuf = ""
        self.sec = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("h2", "h3", "h4"):
            self.head, self.hbuf = tag, ""
        elif tag == "ul":
            self.depth += 1
        elif tag == "li":
            it = {"depth": self.depth, "href": None, "text": "", "sec": list(self.sec)}
            self.items.append(it)
            self.stack.append(it)
        elif tag == "a" and self.stack and self.stack[-1]["href"] is None:
            h = a.get("href") or ""
            if h.startswith("/w/") and "fn-" not in h:
                self.stack[-1]["href"] = h

    def handle_endtag(self, tag):
        if tag in ("h2", "h3", "h4") and self.head:
            lvl = int(tag[1]) - 2
            self.sec = self.sec[:lvl] + [self.hbuf.strip()]
            self.head = None
        elif tag == "ul":
            self.depth -= 1
        elif tag == "li" and self.stack:
            self.stack.pop()

    def handle_data(self, data):
        if self.head:
            self.hbuf += data
        if self.stack and self.depth == self.stack[-1]["depth"]:
            self.stack[-1]["text"] += data


def split_name(raw):
    raw = re.sub(r"\[\d+\]", "", raw)
    raw = re.sub(r"\s+", " ", html.unescape(raw)).strip()
    groups = re.findall(r"\(([^()]*)\)", raw)
    main = re.sub(r"\([^()]*\)", "", raw).strip()
    en = ko = ""
    if HANGUL.search(main):
        ko = main
        for g in groups:
            if not HANGUL.search(g):
                en = g
    else:
        en = main
        for g in groups:
            if HANGUL.search(g):
                ko = g
    return en, ko


def main():
    p = Parser()
    p.feed(fetch())
    out, parent, seen = [], None, set()
    for it in p.items:
        sec = it["sec"][-1] if it["sec"] else ""
        if "국산" not in sec and "외산" not in sec:
            continue
        en, ko = split_name(it["text"])
        if not en and not ko:
            continue
        if en.lower() == "namu.wiki":  # 이후는 사이트 푸터
            break
        href = it["href"]
        if not en and href:
            slug = urllib.parse.unquote(href[3:]).split("#")[0]
            slug = re.sub(r"\([^)]*\)$", "", slug).strip()
            if slug and not HANGUL.search(slug):
                en = slug
        if not en:
            en = KNOWN_EN.get(ko, "")
        en = FIX_CASE.get(en, en)
        if it["depth"] == 1:
            parent = en or ko
        key = (en or ko).lower()
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "id": re.sub(r"[^a-z0-9가-힣]+", "-", (en or ko).lower()).strip("-"),
            "nameEn": en,
            "nameKo": ko,
            "origin": "domestic" if "국산" in sec and "외산" not in sec else "foreign",
            "parent": parent if it["depth"] > 1 else None,
            "namuUrl": ("https://namu.wiki" + href) if href else None,
        })
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf8")
    print(f"{len(out)} manufacturers -> {OUT}")


if __name__ == "__main__":
    main()
