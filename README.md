# contents

画像などの静的コンテンツを、Cloudflare R2 のバケット `contents-data` から <https://contents.rikiyaota.kyoto> で配信するためのインフラ。

ホームページの画像や Nostr のカスタム絵文字などを、git にコミットせずに置くために使う。ファイルの出し入れは Cloudflare の管理画面で行う。Nostr クライアントからは、画像を直接アップロードできる。

## 使い方

1. Cloudflare の管理画面で R2 › `contents-data` を開く
2. ファイルをアップロードする。フォルダを作って分けてもよい
3. `https://contents.rikiyaota.kyoto/<フォルダ>/<ファイル名>` で配信される（例: `emoji/cat.png` に置くと `https://contents.rikiyaota.kyoto/emoji/cat.png`）

削除も同じ画面で行う。

### Nostr クライアントからアップロードする

[Blossom](https://github.com/hzrd149/blossom) に対応したクライアント（Streets、eHagaki など）の設定で、アップロード先に `https://contents.rikiyaota.kyoto/api` を足す。

- **本人の Nostr の鍵で署名したときだけ受け付ける。** 許可する公開鍵は `workers/upload/wrangler.jsonc` の `ALLOWED_PUBKEY`
- 1 ファイル 25 MB まで。形式は JPEG、PNG、GIF、WebP、AVIF、SVG
- `https://contents.rikiyaota.kyoto/<ファイルの SHA-256>.<拡張子>` で配信される
- 対応しているのはアップロードだけ。一覧と削除は管理画面で行う

- **置いたファイルは、URL を知っていれば誰でも見られる。** 見られて困るものは置かない。トップを開いてもファイルの一覧は出ない
- **差し替えたり削除したりしたら、Cloudflare のキャッシュを消す。** 管理画面の Caching › Configuration › Custom Purge で、その画像の URL を指定する（Purge Everything はホームページなどのキャッシュも消えるので使わない）。消さないと、しばらく古いものが返ることがある
- **見る人のブラウザには、最長 5 分残る。** 時間は `infra/terraform/main.tf` で決めている

## インフラの分担

| 何を | どこで管理するか |
| --- | --- |
| GitHub リポジトリ、ブランチ保護、Environment `production`、tfstate 用バケット、鍵 | [platform](https://github.com/RikiyaOta/platform) |
| バケット `contents-data`、独自ドメイン、キャッシュルール | このリポジトリの `infra/terraform/` |
| アップロード用の Worker | このリポジトリの `workers/upload/` |
| バケットに置くファイル | Cloudflare の管理画面か Nostr クライアント（git では管理しない） |

鍵は platform が Environment `production` に書き込む。このリポジトリでは手で登録しない。

## 変更の流れ

1. `infra/terraform/` を変える PR を作る。CI（`terraform`）が整形と検証をする
2. マージすると `terraform-apply` が動く。plan に削除か作り直しがあれば、何も変えずに止まる
3. 止まったのが意図どおりなら、オーナーが `terraform-apply` を手動で実行し、`allow_destroy` にチェックを付ける

`workers/upload/` を変えたときは、CI（`check`）が型とテストを確かめ、マージすると `deploy` が Worker をデプロイする。
