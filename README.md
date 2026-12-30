# styleruler

Count the style drift your pages actually render.

![並んだページのうち1枚だけが琥珀色に光り、目盛りの帯がページの列を横切っている絵](docs/hero.jpg)

サイトを実際にブラウザで開き、画面に出た文字サイズ、行間、色の種類を数える CLI です。
自分で決めた目盛りから外れた値や、ほかのページから浮いているページを、ページと要素まで指します。

状態: v0.1.0 (開発中)。

## なぜ画面を測るのか

CSS に目盛り (テーマの変数や Tailwind の既定のサイズ) を決めても、画面に出る値はずれていきます。
`<small>` の縮小や rem の継承で書いた値と違うサイズになり、ページを足すたびに 17px の本文や 1 色だけ違う灰色が入ります。
ソースを読んでも、こうしたずれは見えません。styleruler は、ブラウザが実際に描いた値 (computed style) を数えます。

見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。
AI っぽいかどうかや、デザインの好み (地の色・見出しの飾り) は判定しません。
実際にどう返ってくるかを、次に 1 ページの例で見せます。

## 返ってくるもの

kusamitori.com の 1 ページを測った、そのままの出力です (罫線と、例の欄の後ろを省きました)。
先頭の記号は観点の番号で、F は文字、J は日本語の組み方、C は色です (一覧は下の「見る観点」)。

```
$ styleruler https://kusamitori.com/business/
== サイト全体の数字 (1 ページ、幅 1366・390) ==
ID  観点                           サイト全体  1ページの最大
F1  サイズの種類                   6           6
F4  書体の種類                     2           2
F6  組み合わせ (サイズ/太さ/書体)  9           9
J1  行間の種類                     7           7
C1  文字色の種類                   4           4

== 指摘 (1 件) ==
-- J1 行間の種類 (1 件) --
ページ      幅  値                        説明                             例
サイト全体  -   14px (本文): 1.43 / 1.63  同じ 14px の本文で行間が 2 種類  body 14px/1.43 a.hover\:text-acc「学ぶ」 @ https://kusamitori.com/business/ (1366); …
```

指摘があれば終了コード 2、なければ 0、測れないページがあれば 1 です。`--json` と `--markdown` (issue に貼れる形) でも出せます。
サイト全体を直す前と直した後に測った数字 (文字サイズ 14→8 種類、目盛り外 6→0) と画面は、紹介ページにあります。

**[kenimoto.dev/ja/products/styleruler/](https://kenimoto.dev/ja/products/styleruler/?utm_source=github&utm_medium=readme&utm_campaign=styleruler)**

自分のサイトで同じ表を出すには、次のように入れます。

## 試す

Node 22 以上が要ります。npm にはまだ出していないので、GitHub から入れます。測るときに Chromium を使うので、Playwright のブラウザも入れます。

```
npm i -g github:kenimo49/styleruler
npx playwright install chromium
```

入れたら、公開中のページか、build したフォルダを測ります。

```
# 公開中のページ (sitemap から最大 30 ページ、幅 1366px と 390px)
styleruler https://example.com/ --sitemap https://example.com/sitemap.xml

# build したフォルダを配って測る
styleruler --serve dist --sitemap /sitemap-index.xml

# ソースの CSS・クラスが、テーマの変数で書かれた割合 (画面は開かない)
styleruler src ./src
```

確かめたのは Linux (Ubuntu) だけです。macOS と Windows は未確認です。
出力の先頭の記号 (F1・J1 など) は、次の表の観点です。

## 見る観点

| 記号 | 見るもの | 例 |
|---|---|---|
| F | 文字 | サイズの種類 (F1)、目盛り外のサイズ (F3)、12px 未満の字 (F7) |
| J | 日本語の組み方 | 同じサイズで行間が違う組 (J1)、1 行 40 字超 (J3) |
| C | 色 | ほぼ同じ色 (C2)、コントラスト不足 (C4) |
| T | テーマ (目盛り) | テーマの目盛りにないサイズ (T3)、`src` での変数の割合 (T1) |
| P | ページの間 | ほかのページから浮いているページ (P1)、基準から増えたもの (P4) |

表には主なものだけを載せました。全部の観点と閾値、その考え方は [docs/DESIGN.md](docs/DESIGN.md) §3、判定の細部とオプションは [docs/REFERENCE.md](docs/REFERENCE.md) にあります。
手元で 1 回測るだけでなく、CI に入れると、ずれが入ったその PR で止められます。

## CI で使う

すでにあるサイトに入れた日に、前からあるずれを全部直すのは無理です。
そこで styleruler は、repo に commit した基準 (`styleruler-baseline.json`) と比べて、**新しく増えたずれだけ**で落とします。
止めたいのは、昔からあるずれではなく、今日の PR で入ったずれです。
新しく足したページも比べるので、新しい記事にだけある目盛り外のサイズでも落ちます。

基準は、最初に全部のページを測って作ります。

```
styleruler --serve dist --sitemap /sitemap-index.xml --max-pages 0 --output styleruler-baseline.json
```

GitHub Actions の例です (アプリの devDependencies に styleruler を入れておく)。

```yaml
name: styleruler
on: [pull_request]
jobs:
  styleruler:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - run: npx playwright install --with-deps chromium
      - run: npx styleruler --serve dist --sitemap /sitemap-index.xml --baseline styleruler-baseline.json --output styleruler-result.json --markdown
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: styleruler-result
          path: styleruler-result.json
```

| 終了コード | CI | 次にすること |
|---|---|---|
| 0 | 通す | 基準から増えた値も新しい指摘もない (前からあるずれでは落ちない) |
| 2 | 落とす | Markdown の「基準との比較」を見て直す。わざと変えたなら基準を更新する |
| 1 | 落とす | 測れないページがあるか、基準のファイルがない (条件の全部は REFERENCE.md)。build、パス、基準のファイルを直す |

わざと見た目を変えたときは、CI の成果物 (`styleruler-result`) の JSON で `styleruler-baseline.json` を置き換えて commit します。
書体やブラウザのバージョンが違うと 1 行の字数が変わるので、基準は CI と同じ環境で作ってください。
細部は [docs/REFERENCE.md](docs/REFERENCE.md) の「基準と比べる」「CI で使うときの細部」にあります。
CI に入れる前に確かめたい、読み書きの範囲と速さを最後にまとめます。

## 入れる前に知っておくこと

- **読み書き**: 読むのは、指定した URL、ファイル、sitemap と `--baseline` の JSON だけです (`--serve` と `styleruler src` は `<dir>` の下のファイル)。書くのは `--output` のファイルだけです
- **外への送信**: 測るページを開く以外に、外へは何も送りません (テレメトリなし)。環境変数も読みません
- **`--serve`**: 127.0.0.1 だけで配ります (ほかの機械からは開けません)。root は要りません
- **速さ**: 手元の Linux で、12 ページ × 2 幅が約 17 秒、46 ページ × 2 幅が約 70 秒でした (ページによって変わります)
- **消し方**: `npm rm -g styleruler`。Playwright のブラウザは `~/.cache/ms-playwright` に入ります (ほかで使っていなければ消してかまいません)

使ってみて困ったことがあれば、次の窓口に知らせてください。

## 不具合・提案

[issue](https://github.com/kenimo49/styleruler/issues) で受け付けます。外からの PR は受け付けていません (直すのは作者が行います)。
手元でのテストの回し方は [CONTRIBUTING.md](CONTRIBUTING.md) に。脆弱性は issue でなく [SECURITY.md](SECURITY.md) の方法で知らせてください。

## License

MIT
