#!/usr/bin/env python3
"""Restricted ready-guide publisher. Production is still built by the Nutra workflow."""
import base64
import binascii
import datetime as dt
import hashlib
import hmac
from html import escape
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import struct
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

URL = "https://zdravica.rs"
API = "https://api.github.com/repos/agency-adstema/Nutra"
ROUTE = "/api/blog/publish"
BRANCH = "main"
BODY_LIMIT = 2_200_000
GUIDES = "src/content/guides"
LIST = "/vodici/"
TAGS = frozenset("p h2 h3 h4 ul ol li a strong em b i blockquote br hr table thead tbody tr th td".split())
VOID = {"br", "hr"}
SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


class Denied(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code


def refuse(status=400, code="invalid_article"):
    raise Denied(status, code)


class EditorialHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.out = []
        self.words = []
        self.headings = 0

    def handle_starttag(self, tag, attrs):
        if tag not in TAGS or len(attrs) > 1:
            refuse(422, "unsupported_html")
        suffix = ""
        if tag == "a":
            if len(attrs) != 1 or attrs[0][0] != "href" or not attrs[0][1]:
                refuse(422, "invalid_link")
            href = attrs[0][1]
            try:
                u = urlsplit(href)
            except ValueError:
                refuse(422, "invalid_link")
            if (chr(92) in href or any(c.isspace() or ord(c) < 32 for c in href)
                or not ((href.startswith("/") and not href.startswith("//") and not u.netloc)
                        or (u.scheme == "https" and u.hostname and not u.username and not u.password))):
                refuse(422, "invalid_link")
            suffix = f' href="{escape(href, quote=True)}"'
        elif attrs:
            refuse(422, "unsupported_html_attribute")
        self.out.append(f"<{tag}{suffix}>")
        if tag not in VOID:
            self.stack.append(tag)
        if tag == "h2":
            self.headings += 1

    def handle_endtag(self, tag):
        if not self.stack or tag != self.stack[-1]:
            refuse(422, "unbalanced_html")
        self.stack.pop()
        self.out.append(f"</{tag}>")

    def handle_startendtag(self, tag, attrs):
        if tag not in VOID:
            refuse(422, "unsupported_html")
        self.handle_starttag(tag, attrs)

    def handle_data(self, data):
        self.words.extend(re.findall(r"[^\W_]+", data))
        # Escape everything and collapse literal whitespace so no line can become Markdown/YAML syntax.
        self.out.append(escape(re.sub(r"\s+", " ", data), quote=False))

    def handle_decl(self, decl):
        refuse(422, "unsupported_html")

    def handle_pi(self, data):
        refuse(422, "unsupported_html")

    def handle_comment(self, data):
        refuse(422, "unsupported_html")

    def unknown_decl(self, data):
        refuse(422, "unsupported_html")


def parse_webp(encoded):
    if len(encoded) > 1_500_000:
        refuse(422, "cover_too_large")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        refuse(422, "invalid_cover")
    if len(raw) < 32 or raw[:4] != b"RIFF" or raw[8:12] != b"WEBP" or struct.unpack("<I", raw[4:8])[0] + 8 != len(raw):
        refuse(422, "invalid_cover")
    size = None
    has_frame = False
    i = 12
    while i + 8 <= len(raw):
        tag, n = struct.unpack("<4sI", raw[i:i + 8])
        start = i + 8
        end = start + n
        if end + n % 2 > len(raw):
            refuse(422, "invalid_cover")
        d = raw[start:end]
        if tag in (b"ANIM", b"ANMF"):
            refuse(422, "animated_cover")
        if tag == b"VP8X" and len(d) == 10:
            size = (1 + int.from_bytes(d[4:7], "little"), 1 + int.from_bytes(d[7:10], "little"))
        if tag == b"VP8 " and len(d) >= 10 and d[3:6] == b"\x9d\x01\x2a":
            has_frame = True
            if size is None:
                size = tuple(x & 0x3fff for x in struct.unpack("<HH", d[6:10]))
        if tag == b"VP8L" and len(d) >= 5 and d[0] == 0x2f:
            has_frame = True
            bits, = struct.unpack("<I", d[1:5])
            if size is None:
                size = ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
        i = end + n % 2
    if i != len(raw) or not has_frame or size != (1200, 675):
        refuse(422, "cover_must_be_1200x675_webp")
    return raw


def field(obj, key, low, high):
    s = obj.get(key)
    if not isinstance(s, str) or not low <= len(s.strip()) <= high or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", s):
        refuse(422, "invalid_" + key)
    return s.strip()


def validate(obj):
    keys = set("slug title contentHtml metaTitle metaDescription excerpt featuredImageAlt featuredImageBase64 primaryKeyword secondaryKeywords publishedAt locale dryRun verifyOnly jsonLd".split())
    if not isinstance(obj, dict) or obj.keys() - keys or obj.get("locale") != "sr":
        refuse(422, "invalid_contract")
    for k in ("dryRun", "verifyOnly"):
        if k in obj and type(obj[k]) is not bool:
            refuse(422, "invalid_contract")
    slug = field(obj, "slug", 3, 95)
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        refuse(422, "invalid_slug")
    title = field(obj, "title", 8, 130)
    excerpt = field(obj, "excerpt", 50, 250)
    meta_title = field(obj, "metaTitle", 8, 70)
    meta_desc = field(obj, "metaDescription", 50, 170)
    alt = field(obj, "featuredImageAlt", 8, 180)
    if any(c in alt for c in (chr(10), chr(13), chr(92), "[", "]", "<", ">")):
        refuse(422, "invalid_featuredImageAlt")
    date_text = field(obj, "publishedAt", 10, 35)
    try:
        date = dt.datetime.fromisoformat(date_text.replace("Z", "+00:00")).date()
    except ValueError:
        refuse(422, "invalid_publishedAt")
    if date > dt.datetime.now(dt.timezone.utc).date():
        refuse(422, "scheduled_publish_not_supported")
    content = field(obj, "contentHtml", 400, 100_000)
    parser = EditorialHTML()
    parser.feed(content)
    parser.close()
    if parser.stack or parser.headings < 2 or not 900 <= len(parser.words) <= 1450:
        refuse(422, "content_requires_900_to_1450_words_and_two_sections")
    image = parse_webp(field(obj, "featuredImageBase64", 32, 1_500_000))
    image_sha = hashlib.sha256(image).hexdigest()
    front = dict(slug=slug, title=title, market="RS", description=excerpt, author={"name": "Redakcija sajta Moja Zdravica"},
                 heroImage=f"./images/{slug}.webp", heroImageAlt=alt, publishedAt=date.isoformat(), updatedAt=date.isoformat(),
                 readingMinutes=max(1, round(len(parser.words) / 190)), seo={"title": meta_title, "description": meta_desc})
    payload = "".join(parser.out)
    receipt = hashlib.sha256((json.dumps(front, sort_keys=True) + payload + image_sha).encode()).hexdigest()
    header = "\n".join(f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in front.items())
    # Block HTML safe-list only; SEO schema stays generated by the site's own renderer.
    escaped_alt = re.sub(r"([*_`])", lambda m: chr(92) + m[1], alt)
    cover = f"![{escaped_alt}](./images/{slug}.webp)"
    source = f'---\n{header}\n---\n\n{cover}\n\n<div data-athena-receipt="{receipt}">{payload}</div>\n'
    return slug, source.encode(), image, receipt


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = build_opener(NoRedirect())


def io(url, method="GET", headers=None, data=None, limit=3_000_000):
    request = Request(url, method=method, headers=headers or {}, data=data)
    with opener.open(request, timeout=9) as response:
        body = response.read(limit + 1)
        if len(body) > limit:
            refuse(502, "remote_response_too_large")
        return body, response.headers


def api(token, path, method="GET", payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    out, _ = io(API + path, method, {"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}",
                                    "User-Agent": "Zdravica-Athena-Publisher/1", "X-GitHub-Api-Version": "2022-11-28",
                                    "Content-Type": "application/json"}, data, limit=11_000_000)
    return json.loads(out)


def git_blob_sha(data):
    return hashlib.sha1(f"blob {len(data)}\x00".encode() + data).hexdigest()


def queue(token, slug, content, cover, verify_only=False):
    tip = api(token, f"/git/ref/heads/{BRANCH}")["object"]["sha"]
    tree_sha = api(token, f"/git/commits/{tip}")["tree"]["sha"]
    listing = api(token, f"/git/trees/{tree_sha}?recursive=1")
    if listing.get("truncated"):
        refuse(503, "repository_tree_truncated")
    paths = {i["path"]: i["sha"] for i in listing["tree"] if i["type"] == "blob"}
    files = {f"{GUIDES}/{slug}.md": content, f"{GUIDES}/images/{slug}.webp": cover}
    hashes = {name: git_blob_sha(data) for name, data in files.items()}
    existing = set(files) & set(paths)
    if existing:
        if all(paths.get(p) == sha for p, sha in hashes.items()):
            return                         # Idempotent across retries/restarts.
        refuse(409, "existing_guide_or_cover_conflict")
    if any(p.startswith(GUIDES + "/") and p.endswith("/" + slug + ".md") for p in paths):
        refuse(409, "existing_guide_or_cover_conflict")
    if verify_only:
        refuse(404, "publication_not_queued")
    changes = []
    for path, data in files.items():
        sha = api(token, "/git/blobs", "POST", {"content": base64.b64encode(data).decode(), "encoding": "base64"})["sha"]
        if sha != hashes[path]:
            refuse(502, "remote_file_hash_mismatch")
        changes.append({"path": path, "mode": "100644", "type": "blob", "sha": sha})
    new_tree = api(token, "/git/trees", "POST", {"base_tree": tree_sha, "tree": changes})["sha"]
    commit = api(token, "/git/commits", "POST", {"message": f"Publish approved Athena guide: {slug}", "tree": new_tree, "parents": [tip]})["sha"]
    api(token, f"/git/refs/heads/{BRANCH}", "PATCH", {"sha": commit, "force": False})


class PublicHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}
        self.canonical = None
        self.receipt = None
        self.links = set()
        self.images = set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta":
            self.meta[a.get("name", a.get("property"))] = a.get("content", "")
        if tag == "link" and a.get("rel") == "canonical":
            self.canonical = a.get("href")
        if tag == "div" and "data-athena-receipt" in a:
            self.receipt = a["data-athena-receipt"]
        if tag == "a":
            self.links.add(a.get("href"))
        if tag == "img" and a.get("src"):
            self.images.add((a["src"], a.get("alt")))


def public_html(path):
    raw, headers = io(URL + path, headers={"Cache-Control": "no-cache", "User-Agent": "Zdravica-Athena-Publisher/1"})
    page = PublicHTML()
    page.feed(raw.decode("utf-8"))
    return page, headers


def verified(slug, receipt, cover_alt):
    path = f"{LIST}{slug}/"
    try:
        p, h = public_html(path)
        if (p.receipt != receipt or p.canonical != URL + path
                or any("noindex" in p.meta.get(key, "").lower() for key in ("robots", "googlebot"))
                or "noindex" in h.get("X-Robots-Tag", "").lower()):
            return False
        listing, _ = public_html(LIST)
        if path not in listing.links and URL + path not in listing.links:
            return False
        xml, _ = io(URL + "/sitemap.xml")
        if URL + path not in {el.text for el in ElementTree.fromstring(xml).iter(SITEMAP_NS + "loc")}:
            return False
        for image, alt in p.images:
            if alt != cover_alt:
                continue
            rel = image.removeprefix(URL)
            if not re.fullmatch(r"/assets/[._A-Za-z0-9-]+\.webp", rel):
                continue
            cover, hdr = io(URL + rel)
            if hdr.get_content_type() == "image/webp" and cover.startswith(b"RIFF") and cover[8:12] == b"WEBP":
                return True
    except (HTTPError, URLError, OSError, UnicodeError, ElementTree.ParseError, ValueError, Denied):
        pass
    return False


def answer(obj, token):
    slug, source, image, receipt = validate(obj)
    result = {"ok": True, "slug": slug, "url": f"{URL}{LIST}{slug}/"}
    if obj.get("dryRun"):
        return 200, dict(result, published=False, status="validated")
    queue(token, slug, source, image, verify_only=obj.get("verifyOnly", False))
    if verified(slug, receipt, obj["featuredImageAlt"].strip()):
        return 200, dict(result, published=True, status="published")
    return 202, dict(result, published=False, status="pending")


class Server(HTTPServer):
    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(15)
        return conn, addr


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return  # No secret, URL/query or request content in logs.

    def send_json(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            if self.path != ROUTE:
                refuse(404, "not_found")
            secrets = self.headers.get_all("X-Athena-Secret") or []
            if len(secrets) != 1 or not hmac.compare_digest(secrets[0].encode(), self.server.secret):
                refuse(401, "unauthorized")
            if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
                refuse(415, "json_required")
            raw_len = self.headers.get_all("Content-Length") or []
            if len(raw_len) != 1 or not re.fullmatch(r"[1-9][0-9]{0,6}", raw_len[0]):
                refuse(411, "invalid_length")
            length = int(raw_len[0])
            if length > BODY_LIMIT:
                refuse(413, "request_too_large")
            status, obj = answer(json.loads(self.rfile.read(length)), self.server.token)
        except Denied as e:
            status, obj = e.status, {"ok": False, "code": e.code}
        except (UnicodeError, json.JSONDecodeError, RecursionError):
            status, obj = 400, {"ok": False, "code": "invalid_json"}
        except HTTPError as e:
            status = 409 if e.code in (409, 422) else 502
            obj = {"ok": False, "code": "github_ref_or_permissions_error"}
        except (OSError, URLError, ValueError, KeyError, TypeError):
            status, obj = 502, {"ok": False, "code": "temporarily_unavailable"}
        self.send_json(status, obj)


def main():
    credentials = Path(os.environ["CREDENTIALS_DIRECTORY"])
    secret = (credentials / "athena").read_bytes().strip()
    token = (credentials / "github").read_text().strip()
    if not 32 <= len(secret) <= 128 or not token or not secret.isascii():
        raise SystemExit("Athena publisher credentials missing or invalid")
    with Server(("127.0.0.1", 4388), Handler) as srv:
        srv.secret, srv.token = secret, token
        srv.serve_forever()


if __name__ == "__main__":
    main()
