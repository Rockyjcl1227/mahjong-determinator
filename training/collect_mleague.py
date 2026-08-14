from __future__ import annotations

import argparse
import hashlib
import html.parser
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path


DEFAULT_BASE_URL = "https://m-league.konoui.dev"
USER_AGENT = "AKAGI-research-paifu-collector/0.1 (polite, cached, non-concurrent)"


class LinkParser(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        href = dict(attrs).get("href")
        if href:
            self.links.append(href)


def links_from_html(text: str) -> list[str]:
    parser = LinkParser()
    parser.feed(text)
    return parser.links


def decode_tenhou_editor_url(url: str) -> dict:
    fragment = urllib.parse.urlsplit(url).fragment
    values = urllib.parse.parse_qs(fragment, keep_blank_values=True)
    if "json" not in values or not values["json"]:
        raise ValueError("Tenhou editor URL has no json fragment")
    payload = json.loads(values["json"][0])
    if "log" not in payload or "name" not in payload:
        raise ValueError("Tenhou editor payload is missing log or player names")
    return payload


class CachedFetcher:
    def __init__(self, cache_dir: Path, delay_seconds: float):
        self.cache_dir = cache_dir
        self.delay_seconds = delay_seconds
        self.last_request = 0.0
        cache_dir.mkdir(parents=True, exist_ok=True)

    def get(self, url: str) -> str:
        key = hashlib.sha256(url.encode()).hexdigest()
        target = self.cache_dir / f"{key}.html"
        if target.exists():
            return target.read_text(encoding="utf-8")
        remaining = self.delay_seconds - (time.monotonic() - self.last_request)
        if remaining > 0:
            time.sleep(remaining)
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read().decode("utf-8")
        self.last_request = time.monotonic()
        target.write_text(body, encoding="utf-8")
        return body


def same_origin_links(page_url: str, text: str, base_url: str) -> list[str]:
    base_netloc = urllib.parse.urlsplit(base_url).netloc
    output = []
    for href in links_from_html(text):
        absolute = urllib.parse.urljoin(page_url, href)
        if urllib.parse.urlsplit(absolute).netloc == base_netloc:
            output.append(absolute)
    return output


def collect_season(
    season: str,
    output_dir: Path,
    base_url: str = DEFAULT_BASE_URL,
    max_matches: int = 0,
    delay_seconds: float = 1.0,
) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    hands_dir = output_dir / "hands"
    hands_dir.mkdir(exist_ok=True)
    fetcher = CachedFetcher(output_dir / "cache", delay_seconds)
    season_url = f"{base_url.rstrip('/')}/seasons/{season}/"
    season_html = fetcher.get(season_url)
    month_pattern = re.compile(rf"/seasons/{re.escape(season)}/.+/\d{{4}}-\d{{2}}/$")
    month_urls = sorted({
        url for url in same_origin_links(season_url, season_html, base_url)
        if month_pattern.search(urllib.parse.urlsplit(url).path)
    })

    match_pattern = re.compile(rf"/seasons/{re.escape(season)}/.+/\d{{2}}-\d{{2}}/[AB]-\d/$")
    match_urls: set[str] = set()
    for month_url in month_urls:
        month_html = fetcher.get(month_url)
        match_urls.update(
            url for url in same_origin_links(month_url, month_html, base_url)
            if match_pattern.search(urllib.parse.urlsplit(url).path)
        )
    ordered_matches = sorted(match_urls)
    if max_matches:
        ordered_matches = ordered_matches[:max_matches]

    existing = set()
    manifest_path = output_dir / "manifest.jsonl"
    if manifest_path.exists():
        for line in manifest_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                existing.add(json.loads(line)["sha256"])

    new_records = []
    for match_url in ordered_matches:
        match_html = fetcher.get(match_url)
        tenhou_urls = [href for href in links_from_html(match_html) if href.startswith("https://tenhou.net/5/#json=")]
        for source_url in tenhou_urls:
            payload = decode_tenhou_editor_url(source_url)
            canonical = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            digest = hashlib.sha256(canonical.encode()).hexdigest()
            if digest in existing:
                continue
            hand_path = hands_dir / f"{digest}.json"
            hand_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            record = {
                "sha256": digest,
                "season": season,
                "match_url": match_url,
                "title": payload.get("title"),
                "players": payload.get("name"),
                "hand_file": str(hand_path.relative_to(output_dir)),
                "collected_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            new_records.append(record)
            existing.add(digest)

    if new_records:
        with manifest_path.open("a", encoding="utf-8") as stream:
            for record in new_records:
                stream.write(json.dumps(record, ensure_ascii=False) + "\n")

    summary = {
        "season": season,
        "month_pages": len(month_urls),
        "match_pages_considered": len(ordered_matches),
        "new_hands": len(new_records),
        "total_hands": len(existing),
        "output_dir": str(output_dir),
    }
    (output_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect public M.LEAGUE Tenhou-editor paifu with caching")
    parser.add_argument("--season", default="2025-26")
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--max-matches", type=int, default=0)
    parser.add_argument("--delay-seconds", type=float, default=1.0)
    args = parser.parse_args()
    summary = collect_season(
        season=args.season,
        output_dir=args.output_dir,
        base_url=args.base_url,
        max_matches=args.max_matches,
        delay_seconds=args.delay_seconds,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
