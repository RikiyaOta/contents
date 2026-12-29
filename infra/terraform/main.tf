# 画像などの静的コンテンツを置く R2 バケットと、配信用の独自ドメイン。
# - 置いたファイルは、URL を知っていれば誰でも見られる
# - ファイルの出し入れは Cloudflare の管理画面で行う。ここでは管理しない
# - 自動で消えるライフサイクルルールは付けない

data "cloudflare_zone" "site" {
  filter = {
    name = var.zone_name
  }
}

resource "cloudflare_r2_bucket" "data" {
  account_id    = var.account_id
  name          = "contents-data"
  jurisdiction  = "default"
  storage_class = "Standard"

  # ファイルの原本を置くので、消えると困る
  lifecycle {
    prevent_destroy = true
  }
}

# DNS レコードと証明書は Cloudflare が作る
resource "cloudflare_r2_custom_domain" "data" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.data.name
  zone_id     = data.cloudflare_zone.site.zone_id
  domain      = var.hostname
  enabled     = true
  min_tls     = "1.2"
}

# ブラウザのキャッシュを 5 分にする（ゾーンの既定は 4 時間）。ブラウザのキャッシュはこちらから消せないので、
# 画像を差し替えたり消したりしたときに、古いものが長く残らないようにする。
# Cloudflare 側のキャッシュの時間は変えない（すぐに消すときは管理画面の Custom Purge）。
# 注意: キャッシュルールの置き場はゾーンに 1 つで、ここがゾーン全体のルールの一覧になる。
# ほかのホスト名のルールが要るときも、管理画面や別のリポジトリで作らず、ここに足す
resource "cloudflare_ruleset" "cache" {
  zone_id = data.cloudflare_zone.site.zone_id
  name    = "default"
  kind    = "zone"
  phase   = "http_request_cache_settings"

  rules = [{
    ref         = "contents_browser_ttl"
    description = "contents: ブラウザのキャッシュを 5 分にする（/api は除く）"
    expression  = "(http.host eq \"${var.hostname}\") and (not starts_with(http.request.uri.path, \"/api\"))"
    action      = "set_cache_settings"
    action_parameters = {
      browser_ttl = {
        mode    = "override_origin"
        default = 300
      }
    }
  }]
}
