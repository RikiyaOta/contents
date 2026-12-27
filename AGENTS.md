# AI エージェント向けルール

作業の前に、[README](README.md) と platform リポジトリの [AGENTS.md](https://github.com/RikiyaOta/platform/blob/main/AGENTS.md) を読むこと。

- **公開リポジトリなので、秘密や個人情報をコミットしない。**
- **`infra/terraform/` で秘密を作らない。** 鍵は platform が発行する。
- **バケット `contents-data` を消さない。** ファイルの原本が入っている。`prevent_destroy` を外さず、自動で消えるライフサイクルルールも付けない。
- **`/plan` とコメントしない。** 本人が差分を見てから動かす。
- `.github/` を変更する PR は、説明の冒頭でそのことを明記する。
- `infra/terraform/` を変える PR には、期待する plan の内容（追加・変更・削除の件数と対象）を書く。
- ツールは mise で管理し、公開から 3 日たっていないバージョンは選ばない。action はタグで書き、`gh actions-lock` で `actions.lock` を更新する。
