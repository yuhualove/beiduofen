#!/usr/bin/env python3
"""Build the readable documentation site (optional developer tool).

Requires Python 3.9+ and the ``markdown`` package (pip install markdown).
The published site is committed under public/docs, so running the app never
needs Python or this script. Edit docs/*.md, then run ``npm run build:docs``.
"""
from __future__ import annotations

import html
import re
import shutil
import sys
import unicodedata
from pathlib import Path
from urllib.parse import quote

try:
    import markdown
except ImportError:
    print("缺少 Python markdown 包。请先运行: python -m pip install markdown", file=sys.stderr)
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parents[1]
DOCS_DIR = ROOT / "docs"
OUT_DIR = ROOT / "public" / "docs"


def slugify(value: str, separator: str) -> str:
    """Make short, readable Chinese ids such as 快速开始 (no 11- prefix)."""
    value = re.sub(r"<[^>]+>", "", value).replace("`", "")
    value = re.sub(r"^\s*\d+(?:\.\d+)*[.、]?\s*", "", value)
    value = unicodedata.normalize("NFKC", value).strip().lower()
    value = re.sub(r"[^\w\u4e00-\u9fff]+", separator, value, flags=re.UNICODE)
    value = re.sub(re.escape(separator) + r"{2,}", separator, value)
    return value.strip(separator) or "section"


def render_markdown(source: str):
    md = markdown.Markdown(
        extensions=["tables", "fenced_code", "toc", "sane_lists"],
        extension_configs={"toc": {"toc_depth": "2-3", "slugify": slugify}},
    )
    body = md.convert(source)
    body = re.sub(r"<h1[^>]*>.*?</h1>\s*", "", body, count=1, flags=re.S)
    body = body.replace("<table>", '<div class="doc-table-wrap"><table>').replace(
        "</table>", "</table></div>"
    )
    body = body.replace(
        '<div class="toc">', '<div class="toc" aria-hidden="true">'
    )
    return body, md.toc


TOP_LINKS = [
    ("/", "首页"),
    ("/lite/", "极速模式"),
    ("/game/", "海马冲刺营"),
    ("/studio/", "笔记工作站"),
    ("/docs/", "开发文档"),
]

TEMPLATE = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="背多分 · 期末周背书系统开发文档与验收报告">
  <title>@@PAGE_TITLE@@ · 背多分</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/css/base.css">
  <link rel="stylesheet" href="/css/docs.css">
</head>
<body class="doc-body">
  <a class="skip-link" href="#doc-content">跳到正文</a>
  <header class="doc-top">
    <div class="doc-top-inner">
      <a class="doc-brand" href="/" aria-label="背多分首页">
        <img src="/assets/hippo.svg" alt="" width="44" height="44">
        <span><strong>背多分</strong><small>DEVELOPMENT DOCS</small></span>
      </a>
      <nav class="doc-route" aria-label="站点导航">
        @@NAV_LINKS@@
      </nav>
      <div class="doc-actions">
        <a class="doc-action" href="/docs/acceptance.html">验收报告</a>
        <a class="doc-action doc-action-primary" href="@@DOWNLOAD@@" download>↓ 下载 Markdown</a>
      </div>
    </div>
  </header>

  <div class="doc-shell">
    <aside class="doc-toc" aria-label="本页目录">
      <p class="doc-toc-title">本页目录 <span>ON THIS PAGE</span></p>
      @@TOC@@
    </aside>

    <main class="doc-paper" id="doc-content">
      <header class="doc-hero @@HERO_CLASS@@">
        <p class="doc-kicker">@@KICKER@@</p>
        <h1>@@HERO_TITLE@@</h1>
        <p class="doc-lead">@@LEAD@@</p>
        <div class="doc-meta">@@META@@</div>
      </header>
      <article class="doc-article">
@@BODY@@
      </article>
      <footer class="doc-paper-foot">
        <a class="doc-back" href="/">← 返回方案首页</a>
        <span>背多分 v1.0 · 本地优先 · 无遥测</span>
      </footer>
    </main>
  </div>

  <footer class="doc-site-foot">
    <span>背多分 · 把「看过」变成「真的会了」</span>
    <span><a href="/docs/">开发文档</a> · <a href="/docs/acceptance.html">验收报告</a> · <a href="/api/health">服务状态</a></span>
  </footer>
</body>
</html>
"""


def make_nav(current: str) -> str:
    parts = []
    for href, label in TOP_LINKS:
        active = ' class="is-active" aria-current="page"' if href == current else ""
        parts.append(f'<a href="{href}"{active}>{label}</a>')
    return "".join(parts)


def build_page(*, source_name: str, out_name: str, page_title: str, kicker: str,
               hero_title: str, lead: str, meta: list[str], download_name: str,
               current: str, hero_class: str = ""):
    source_path = DOCS_DIR / source_name
    if not source_path.exists():
        raise FileNotFoundError(source_path)
    source = source_path.read_text(encoding="utf-8")
    body, toc = render_markdown(source)
    meta_html = "".join(f"<span>{html.escape(item)}</span>" for item in meta)
    page = (
        TEMPLATE.replace("@@PAGE_TITLE@@", html.escape(page_title))
        .replace("@@NAV_LINKS@@", make_nav(current))
        .replace("@@DOWNLOAD@@", quote(download_name))
        .replace("@@TOC@@", toc or "<p class='doc-toc-empty'>这一页没有分节目录。</p>")
        .replace("@@KICKER@@", html.escape(kicker))
        .replace("@@HERO_TITLE@@", html.escape(hero_title))
        .replace("@@LEAD@@", html.escape(lead))
        .replace("@@META@@", meta_html)
        .replace("@@HERO_CLASS@@", hero_class)
        .replace("@@BODY@@", body)
    )
    (OUT_DIR / out_name).write_text(page, encoding="utf-8")
    shutil.copyfile(source_path, OUT_DIR / download_name)
    return source_path.stat().st_size, len(page)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    jobs = [
        dict(
            source_name="开发文档.md",
            out_name="index.html",
            page_title="开发文档",
            kicker="BEIDUOFEN · DEVELOPMENT DOC",
            hero_title="背多分 · 期末周背书系统开发文档",
            lead="把书拷进脑子里是玩笑，把「看过」变成「真的会了」是这套系统要干的活。",
            meta=["v1.0 · 可运行原型", "2026-12-22", "3 个方案 + 专业范围 · 118 个考点", "0 npm 依赖"],
            download_name="开发文档.md",
            current="/docs/",
            hero_class="doc-hero-doc",
        ),
    ]
    if (DOCS_DIR / "验收报告.md").exists():
        jobs.append(
            dict(
                source_name="验收报告.md",
                out_name="acceptance.html",
                page_title="验收报告",
                kicker="BEIDUOFEN · QA RECEIPT",
                hero_title="验收报告 · 背多分 v1.0",
                lead="真的跑过的测试、真的看过的截图，以及还没做的事。",
                meta=["v1.0 · 可运行原型", "2026-12-22", "单元 / 服务 / 端到端 / 响应式"],
                download_name="验收报告.md",
                current="/docs/",
                hero_class="doc-hero-qa",
            )
        )
    for job in jobs:
        size, out_size = build_page(**job)
        print(f"built public/docs/{job['out_name']}  (source {size} B, html {out_size} B)")
    print("docs site ready:", OUT_DIR)


if __name__ == "__main__":
    main()
