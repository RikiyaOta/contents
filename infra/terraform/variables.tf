variable "account_id" {
  description = "Cloudflare のアカウント ID（Environment の Variable CLOUDFLARE_ACCOUNT_ID から TF_VAR_account_id で渡す）"
  type        = string
}

variable "zone_name" {
  description = "Cloudflare に登録済みのゾーン"
  type        = string
  default     = "rikiyaota.kyoto"
}

variable "hostname" {
  description = "配信用のホスト名"
  type        = string
  default     = "contents.rikiyaota.kyoto"
}
