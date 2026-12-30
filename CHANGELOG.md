# Changelog

変えたことをここに書きます。書き方は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に近い形です。

## 0.1.0 (2026-12-30)

最初の版です。

### Added

- 画面を測る: URL・ファイル・sitemap (`--sitemap`) のページを Chromium で開き、2つの幅 (既定は 1366・390、`--widths`) で、画面に出た文字サイズ・行間・色を数える。
  sitemap のページが `--max-pages` を超えるときはグループ (`--group-depth`) ごとに均等に選ぶ
- 画面の観点 ([docs/DESIGN.md](docs/DESIGN.md) §3)
  - F (文字): F1 サイズの種類・F2 ほぼ同じサイズ・F3 目盛り外のサイズ (`--scale`)・F4 書体の種類・F6 サイズ・太さ・書体の組み合わせ・F7 小さすぎる字
  - J (日本語の組版): J1 行間の種類 (見出し・本文の役割ごと)・J2 本文の行間・J3 1行の字数
  - C (色): C1 文字色の種類・C2 ほぼ同じ色・C3 テーマ外の色・C4 コントラスト
  - T (テーマ): T2 テーマに無い性質・T3 テーマの目盛りに無いサイズ (ページが読み込んだ CSS 変数を読む)
  - P (ページ間): P1 浮いているページ
- 出し方: 既定は端末の表。`--markdown` は Markdown の表、`--json` は計測結果に `summary`・`findings`・`groups` を足した JSON
- `--baseline <前回の.json>`: 前の結果 (基準) と比べ、新しく増えた値と新しい指摘だけを出す (P4)。基準に無い新しいページのずれも出す
- `--serve <dir>`: build したフォルダを 127.0.0.1 で配って測る
- `--output <file>`: 標準出力は変えずに、`--json` と同じ中身の JSON をファイルにも書く (そのまま次の `--baseline` に渡せる)
- `styleruler src <dir>`: 画面は開かずにソースを読み、テーマ (CSS 変数・Tailwind のテーマのクラス) で書かれた割合 (T1)・直書きの多いファイル (T4)・ほぼ同じ値の書き分け (T5) を出す。`--min-token-ratio`
- `--version`・`-h` / `--help`
