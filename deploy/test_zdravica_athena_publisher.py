import base64
from email.message import Message
import importlib.util
import json
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError

here = Path(__file__).parent
spec = importlib.util.spec_from_file_location("publisher", here / "zdravica-athena-publisher.py")
pub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pub)
fixture = here.parent / "src/content/guides/images/teske-i-otecene-noge.webp"


def article():
    body = "<h2>Prvo poglavlje</h2><p>" + ("Ovo je bezbedna testna rečenica. " * 100)
    body += '</p><h2>Drugo poglavlje</h2><p><a href="/vodici/">Vodiči</a> ' + ("Provera teksta bez objavljivanja. " * 110) + "</p>"
    return dict(slug="athena-test-samo-lokalno", title="Testni vodič isključivo za lokalnu proveru",
                contentHtml=body, metaTitle="Isključivo lokalna provera uvoza",
                metaDescription="Ovaj testni zapis služi isključivo za provere ulaza, ne za objavu.",
                excerpt="Ovo je izolovani test mehanizma za bezbedno slanje gotovog članka.",
                featuredImageAlt="Osoba sa beležnicom sedi na stolici.",
                featuredImageBase64=base64.b64encode(fixture.read_bytes()).decode(), primaryKeyword="provera",
                secondaryKeywords=["test"], publishedAt="2026-12-11T09:15:00Z", locale="sr")


class Receiver(unittest.TestCase):
    def test_build_source_and_verify_contract(self):
        obj = article()
        title, source, image, receipt = pub.validate(obj)
        self.assertEqual(title, obj["slug"])
        self.assertIn(b'slug: "athena-test-samo-lokalno"', source)
        self.assertIn(("#"+receipt).encode()[1:], source)
        self.assertEqual(image, fixture.read_bytes())
        with patch.object(pub, "queue") as enqueue, patch.object(pub, "verified", return_value=False):
            status, data = pub.answer(obj, "token")
            self.assertEqual(status, 202)
            self.assertFalse(data["published"])
            enqueue.assert_called_once()
        with patch.object(pub, "queue"), patch.object(pub, "verified", return_value=True):
            status, data = pub.answer(obj, "token")
            self.assertEqual(status, 200)
            self.assertTrue(data["published"])

    def test_dry_run_does_not_write_or_query_github(self):
        with patch.object(pub, "queue") as queue, patch.object(pub, "verified") as public:
            status, data = pub.answer(dict(article(), dryRun=True), "token")
            self.assertEqual((status, data["published"], data["status"]), (200, False, "validated"))
            queue.assert_not_called()
            public.assert_not_called()

    def test_reject_non_guide_or_unsafe_content(self):
        obj = article()
        for change in [dict(slug="../index"), dict(locale="fr"), dict(html="<h2>Not supported</h2>"),
                       dict(contentHtml=obj["contentHtml"] + "<script>not an article</script>"),
                       dict(contentHtml=obj["contentHtml"] + '<a href="//other.example/">invalid</a>'),
                       dict(contentHtml=obj["contentHtml"] + '<a href="javascript&colon;void(0)">invalid</a>'),
                       dict(contentHtml=obj["contentHtml"] + '<p style="color:red">not allowed</p>'),
                       dict(featuredImageBase64="z" * 100),
                       dict(publishedAt="2099-01-01")]:
            with self.subTest(change=list(change)):
                with self.assertRaises(pub.Denied):
                    pub.validate(dict(obj, **change))

    def test_source_and_cover_only_atomic_commit(self):
        slug, source, cover, _ = pub.validate(article())
        def response(token, path, method="GET", payload=None):
            if "/ref/heads/" in path:
                return {"object": {"sha": "base-commit"}}
            if path == "/git/commits/base-commit":
                return {"tree": {"sha": "base-tree"}}
            if path.startswith("/git/trees/base-tree"):
                return {"tree": []}
            if path == "/git/blobs":
                return {"sha": pub.git_blob_sha(base64.b64decode(payload["content"]))}
            if path == "/git/trees":
                self.assertEqual(payload["base_tree"], "base-tree")
                self.assertCountEqual([x["path"] for x in payload["tree"]],
                                      [f"{pub.GUIDES}/{slug}.md", f"{pub.GUIDES}/images/{slug}.webp"])
                return {"sha": "new-tree"}
            if path == "/git/commits":
                self.assertEqual(payload["parents"], ["base-commit"])
                return {"sha": "new-commit"}
            self.assertEqual((path, method, payload), ("/git/refs/heads/main", "PATCH", {"sha": "new-commit", "force": False}))
            return {}
        with patch.object(pub, "api", side_effect=response) as req:
            pub.queue("secret", slug, source, cover)
            self.assertEqual(req.call_count, 8)

    def test_retry_never_overwrites_existing_content(self):
        slug, source, cover, _ = pub.validate(article())
        path1, path2 = f"{pub.GUIDES}/{slug}.md", f"{pub.GUIDES}/images/{slug}.webp"
        prefix = [{"object": {"sha": "tip"}}, {"tree": {"sha": "old"}}]
        def tree(first, second):
            return {"tree": [{"path": path1, "type": "blob", "sha": first}, {"path": path2, "type": "blob", "sha": second}]}
        with patch.object(pub, "api", side_effect=prefix + [tree(pub.git_blob_sha(source), pub.git_blob_sha(cover))]) as req:
            pub.queue("secret", slug, source, cover)
            self.assertEqual(req.call_count, 3)
        with patch.object(pub, "api", side_effect=prefix + [tree("different", pub.git_blob_sha(cover))]) as req:
            with self.assertRaises(pub.Denied) as err:
                pub.queue("secret", slug, source, cover)
            self.assertEqual(err.exception.status, 409)
            self.assertEqual(req.call_count, 3)

    def test_verify_exact_public_release(self):
        slug, _, cover, receipt = pub.validate(article())
        path = f"{pub.LIST}{slug}/"
        asset = "/assets/shared-rendered-astro-cover.XYZ.webp"
        alt = article()["featuredImageAlt"]
        def fetch(url, **kw):
            header = Message()
            if url.endswith(path):
                return f'<link rel="canonical" href="{url}"><div data-athena-receipt="{receipt}"></div><img src="{asset}" alt="{alt}">'.encode(), header
            if url.endswith(pub.LIST):
                return f'<a href="{path}">text</a>'.encode(), header
            if url.endswith("sitemap.xml"):
                return f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>{pub.URL}{path}</loc></url></urlset>'.encode(), header
            if url.endswith(asset):
                header["Content-Type"] = "image/webp"
                return cover, header
            self.fail("Unexpected URL")
        with patch.object(pub, "io", side_effect=fetch):
            self.assertTrue(pub.verified(slug, receipt, alt))
            self.assertFalse(pub.verified(slug, "not-yet-live", alt))

    def test_http_auth_and_dry_run(self):
        with pub.Server(("127.0.0.1", 0), pub.Handler) as srv:
            srv.secret, srv.token = b"x" * 44, "not-a-real-token"
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                url = f"http://127.0.0.1:{srv.server_port}{pub.ROUTE}"
                data = json.dumps(dict(article(), dryRun=True)).encode()
                req = Request(url, data=data, headers={"Content-Type": "application/json"})
                with self.assertRaises(HTTPError) as err:
                    urlopen(req)
                self.assertEqual(err.exception.code, 401)
                req.add_header("X-Athena-Secret", srv.secret.decode())
                with urlopen(req) as res:
                    self.assertEqual(res.status, 200)
                    self.assertEqual(json.load(res)["status"], "validated")
            finally:
                srv.shutdown()
                th.join()


if __name__ == "__main__":
    unittest.main()
