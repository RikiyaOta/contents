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
