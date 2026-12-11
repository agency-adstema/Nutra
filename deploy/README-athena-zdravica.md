# Athena → Zdravica: ready-text-only publication (staged)

This optional receiver is not enabled by the app or the existing production
workflow. It accepts reviewed Serbian guide copy and a 1200×675 WebP, targeting
only new `/vodici/<slug>/` guides. Existing products, order services, cron, assets
and host configuration are untouched by this PR. The original Git history
is retained; no GitHub Actions package (artifact) is uploaded or downloaded.

1. Keep Athena's per-site import disabled until the receiving service is
   configured and a nonmutating dry run passes. Maintain per-article editorial
   approval; do not attach writers or scheduling to this destination.
2. An operator verifies port 4388 is unused, installs the Python program and
   copies the service template as `/etc/systemd/system/zdravica-athena-publisher.service`.
   Use a separate random secret, shared only with Athena. Place it in
   `/etc/zdravica-athena/athena-secret` and the API credential in
   `/etc/zdravica-athena/github-token`, root-owned mode 0600. Do not put
   either credential in the repository, a URL, code snippet or message.
   The GitHub credential must be authorized only for `agency-adstema/Nutra`
   and have Contents read/write; the existing default branch must permit the
   writer. Use a short-lived GitHub App credential with existing secure rotation
   or a scoped fine-grained PAT with expiry/rotation. Do not use the Actions
   `GITHUB_TOKEN`, because its normal writes do not start the next workflow.
3. In the existing Zdravica HTTPS vhost only, include the provided nginx
   snippet; check `nginx -t` before reload. The publisher binds only to localhost.
   Preserve the existing vhost config for rollback. Start the new service
   and allow Athena to target `https://zdravica.rs/api/blog/publish` only.
4. Verify authenticated `dryRun:true` returns HTTP 200 with
   `published:false,status:"validated"` and that an unauthenticated request is
   rejected. No live test article is necessary for this step. Check the public
   homepage, orders endpoint behavior without submitting an order, and
   existing guide URLs and sitemap before enabling the Athena destination.
5. After separately approved publication, the receiver atomically commits
   only the new Markdown and image to main with a non-forced ref update.
   Existing CI tests and builds the site and writes `gh-pages`. The existing
   Zdravica updater fetches it; the receiver does not modify the running site
   or the updater. A retry with exactly the same request is idempotent.
   HTTP 202, `published:false,status:"pending"` is **not** published. Repeat the
   original request to verify, optionally with `verifyOnly:true`. HTTP 200
   with `published:true` means the exact article is live, canonical and not
   noindex, is in the guide list and sitemap, and its WebP is accessible.
   The caller must preserve the submitted timestamp, content and cover bytes
   across retries. A pre-existing slug with different content returns 409.
6. To Roll back this integration, first disable the destination in Athena,
   then remove only the new vhost include and stop the new unit. Do not remove
   or roll back unrelated sites or guides. A deployed article follows the
   existing Git revert/CI process if a separately approved reversal is needed.

The JSON contract is `{slug,title,contentHtml,metaTitle,metaDescription,excerpt,featuredImageAlt,featuredImageBase64,primaryKeyword,secondaryKeywords,publishedAt,locale:"sr",dryRun?:true,verifyOnly?:true}`
with `Content-Type: application/json` and `X-Athena-Secret`. Internal article
links may be root-relative; external sources must use HTTPS. HTML deliberately
uses a restricted editorial allowlist (no script, style, embeds, external
images, arbitrary attributes or schema). Keyword fields stay editorial and do
not generate obsolete HTML meta keywords. Custom JSON-LD is ignored in favor
of the site's built-in schema. Validate the exact output of Athena's editor in
staging before exposing this destination.
