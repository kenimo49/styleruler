# styleruler

Count the style drift your pages actually render.

サイトを実際にブラウザで開き、画面に出た文字サイズ・行間・色・余白の種類を数えて、
自分で決めた目盛りから外れた値、ほぼ同じだが違う値、ほかのページから浮いているページ、
日本語として読みにくい組み方を、ページと要素まで指します。

**実際のサイトで直す前と直した後を測った数字 (文字サイズ 14→8 種類、目盛り外 6→0) と画面は紹介ページに: [kenimoto.dev/ja/products/styleruler/](https://kenimoto.dev/ja/products/styleruler/?utm_source=github&utm_medium=readme&utm_campaign=styleruler)**

AI っぽいかどうかは見ません。見るのは、そのサイトが自分の目盛りを守っているかと、ページ同士がそろっているかだけです。

状態: v0.1.0 (開発中)。設計は [docs/DESIGN.md](docs/DESIGN.md)。

## 入れ方

Node 22 以上。npm には出していないので、GitHub から入れます。測るときに Chromium を使うので、Playwright のブラウザも入れます。

```
npm i -g github:kenimo49/styleruler
npx playwright install chromium
```

## 動く環境

- Node 22 以上
- 確かめたのは Linux (Ubuntu) だけです。macOS・Windows は未確認です

## 使い方 (開発中)

```
styleruler <url|file|/path>... [--serve <dir>] [--sitemap <url|/path>] [--widths 1366,390] [--max-pages 30] [--group-depth <n>] [--delay 3000] [--scale 12,14,16,...] [--baseline <前回の.json>] [--output <file>] [--json | --markdown]
```

- `styleruler --version`: 版 (`package.json` の `version`) だけを1行で出し、終了コード 0 (ほかの引数があっても版だけ)
- `styleruler -h` / `styleruler --help`: 使い方・例 3つ・終了コードの意味を出し、終了コード 0 (`styleruler src --help` も同じ)

`--serve <dir>` を付けると、build したフォルダ `<dir>` を 127.0.0.1 の空いたポートで配り、測り終えたら止めます
(file:// で開くと `/learn/` のようなリンクや CSS の絶対パスが壊れるので)。`/` で始まる引数 (`/`・`/learn/x/`) と `--sitemap /sitemap-index.xml` は
そのサーバの URL になります (`--serve` が無いときの `/` で始まる引数は、今までどおりローカルのファイル)。sitemap の `<loc>` に本番のドメインが
書かれていても、そのサーバのページを開きます。

- パスは、そのままのファイル → 末尾が `/` なら `index.html`、そうでなければ `<パス>.html` → `<パス>/index.html` の順に探します。
  `<dir>` の外を指すパス (`..`・`%2e%2e`) は 404 です
- `--serve` で開いたページが 404 なら、測れなかったページとして `errors` に入れます (終了コード 1。パスを打ち間違えたまま通らないように)。
  `--serve` が無いときの 404 は、今までどおり status のまま測ります
- `<dir>` が無い・ディレクトリでないときは、測らずに終了コード 1 です

`--output <file>` を付けると、標準出力は変えずに (既定の表・`--markdown`・`--json`)、`--json` と同じ中身の JSON を `<file>` にも書きます
(`--baseline` を付けたときは `baseline` も入ります)。そのまま次の `--baseline` に渡せます。書けないとき (ディレクトリが無いなど) は終了コード 1 です。

sitemap のページが `--max-pages` を超えるときは、グループごとに均等に選びます。グループは最初の階層 (`/learn/`) ですが、
最初の階層が言語の接頭辞 (`/ja/`・`/pt-br/` など) なら2階層目まで (`/ja/learn/`) で、言語ごとに均等に回します。
`--group-depth <n>` を付けると言語は見ず、先頭から n 階層までで分けます。

画面だけで測れる観点 (F1 F2 F3 F4 F6 F7 J1 J2 J3 C1 C2 P1) と、ページが読み込んだ CSS のテーマ (CSS 変数) を使う観点
(T2 T3 C3 C4) を判定して ([docs/DESIGN.md](docs/DESIGN.md) §3)、既定は端末の表、`--markdown` は Markdown の表、
`--json` は計測結果に `summary`・`findings`・`groups` を足した JSON で出します。
`findings` は指摘1件ずつ (ページ・幅ごと)、`groups` は同じ観点・同じ値でページ・幅だけが違う指摘を1つにまとめたもので
(F7 は 12px 未満の値ごと)、表はまとめた指摘を1行ずつ出します。

テーマは、各ページ・幅で `<html>` に効いている `--*` の計算値で読み、色 (`theme.colors`、rgb())、文字サイズの目盛り
(`theme.sizes`、名前に text・font・fs・size・leading を含み font-size になる値、px)、長さ (`theme.lengths`、px・rem・em) に分けます。
Tailwind・UnoCSS の内部の値 (`--tw-*`・`--un-*`) は入れません。中を読めないシート (別オリジンで CORS なし、file:// のページの `<link>`) は
`theme.skipped` に URL を残します。テーマに色・文字サイズの定義が無ければ T2 で知らせます。
文字サイズは、テーマに目盛りがあれば T3 (テーマの目盛りに無いサイズ)、無ければ F3 で見ます。
T3 の目盛りには、そのページ・幅の `<html>` の文字サイズ (`theme.rootFontSize`、px) も入れます (本文がブラウザの既定の 16px のままで `--text-base` が無いサイトのため)。
F3 の目盛りは既定で Tailwind の段 (12/14/16/18/20/24/30/36/48/60/72/96/128px)。`--scale` (px、カンマ区切り) を付けると、テーマに目盛りがあっても
その目盛りの F3 で見ます。C3 はテーマの色に無い文字色です。

C4 は、画面に出た文字色 × 背景色の組ごとの WCAG の比で、4.5 未満 (24px 以上か 18.66px 以上の太字は 3 未満) の組を1件ずつ出します。
背景色は祖先を辿って最初の不透明な背景色 (無ければ白) で、透明度のある色は重ねてから比べます。背景画像・グラデーションの上と、
後ろに祖先でない層 (画像・動画・canvas・svg、背景のある要素、位置を決めて置いた `::before`・`::after`) が重なる字は判定せず、
字数を `summary.c4Skipped` に出します。
C2 の ΔE・C4 の比・T5 の ΔE は、小数1桁に切り捨てて出します (判定は切り捨てる前の値。2.98 は「ΔE 2.9」)。

J1 (同じサイズなのに行間が違う組) は、役割 (見出し・本文) で分けて数えます。自分か祖先が `button`・`input`・`textarea`・`select`・
`option`・`label`・`summary`・`[role=button]` の字は操作で、J1 には数えません。操作でなく、いちばん近いブロックの祖先 (自分を含む) が
`h1`〜`h6` か `[role=heading]` の字と、そのブロックの太さが 600 以上の字が見出しで、ほかは本文です (太さは字でなくブロックで見るので、
本文の段落の中の `<b>`・`<strong>` は本文)。役割つきの組は `stats.roleLineHeight` (`heading 16px/1.38`・`control 14px/1.63` など、
操作も入れます) に数え、見出しと本文のそれぞれで、同じサイズで行間が2種類以上のときだけ「同じ 16px の本文で行間が 3 種類」
(値は `16px (本文): 1.50 / 1.63 / 2.00`) と出します。見出しは 1.375、本文は 1.625 のように役割で分けていれば、同じ 16px でも出しません。
`stats.roleLineHeight` の無い前の版の計測結果では、今までどおり役割を見ずにサイズごとに数えます。

終了コード: 0 = 指摘なし / 2 = 指摘あり / 1 = 測れなかったページがある

`--baseline <前回の.json>` を付けると、前に `--json` で保存した結果 (基準) と比べ、新しく増えたものを出します (P4)。
比べるのは、サイト全体の値の集合 (文字サイズ・行間・文字色・組み合わせ・サイズ/行間) と指摘のグループで、
基準の側は両方にあるページ (URL と幅の組) だけ、今回の側は両方にあるページと基準に無いページ (新しく足した記事など。
`pagesAdded` にも出します) で作り直して比べます。新しいページにだけある値 (17px の本文など) も増えた値・新しい指摘になり、
消えたページの値は基準に数えません。`--json` には
`baseline: {file, added, removed, newGroups, pagesAdded, pagesRemoved}` を足し、表は最後に「基準との比較」の節を出します。

- ページの突き合わせ: http(s) は origin を除いた path+search (ポートが違っても同じページ)。file:// はパスの違いを先頭の1か所の置き換え
  (`/wt/main/` → `/wt/pr/` など) とみなし、いちばん多くのページが一致する置き換えを使います。status 400 以上のページは無いページとして扱います
- 新しい指摘: F1・J3・P1 は同じページ・幅の数が基準より増えたとき、F4 は書体の数が増えたとき、J1 は同じ役割・同じサイズに基準に無かった行間が出たとき。
  ほかは観点と値が基準に無いとき。新しいページの F1・J3・P1 は比べる基準が無いので、出たら全部新しい指摘です
  (基準のほかのページに 1行 65 字があっても、新しい記事の 50 字は新しい指摘)
- `--sitemap` のページ数: `--baseline` を付けて `--max-pages` を書かないときは、sitemap のページを全部測ります
  (30 ページより多いサイトで、新しい記事が選ばれずに通らないように)。`--max-pages` を書けば今までどおりその数で選び、
  `--baseline` が無いときの既定は 30 のままです
- テーマを読む前の版の基準: 両方にあるページのうち、基準の側に `theme` か `stats.colorPair` の無いページが1つでもあれば、
  T2・T3・C3・C4 は新しい指摘にせず、`baseline.skippedChecks: ["T2", "T3", "C3", "C4"]` と表の1行で知らせます (値の比較は変えません)
- 役割を見る前の版の基準: 両方にあるページのうち、基準の側に `stats.roleLineHeight` の無いページが1つでもあれば、
  J1 も同じように新しい指摘にせず、`baseline.skippedChecks` に `J1` を足します (表の1行はテーマの理由とは別の行で知らせます)
- 終了コード: 0 = 増えた値も新しい指摘も無い (前からあるずれでは 2 にしない) / 2 = 増えた値か新しい指摘がある /
  1 = 測れなかったページがある・基準のファイルが読めない・基準と同じページが1つも無い

### ソースを数える (画面は開かない)

```
styleruler src <dir> [--min-token-ratio <0〜1>] [--json | --markdown]
```

`<dir>` の下の `.css`・`.scss`・`.astro`・`.vue`・`.svelte`・`.html`・`.jsx`・`.tsx` を読み (`node_modules`・`dist`・`.git`・`build`・`.astro` は除く)、
色・文字サイズ・行間・余白・角丸が、テーマ (CSS 変数・Tailwind のテーマのクラス) で書かれた割合を出します ([docs/DESIGN.md](docs/DESIGN.md) §3 の T1・T4・T5)。

- CSS の宣言は、値が `var(--…)` を含めば変数、`#fff`・`rgb()`・`hsl()`・`white`・`12px`・`1.7`・`calc()` などは直書き。`inherit`・`currentColor`・`transparent`・`auto`・`0` は数えない。
  `border`・`outline`・`font` のまとめ書きの中の色・文字サイズ・行間と、`row-gap`・`column-gap` も数える
- Tailwind のクラス (`class`・`className`・`class:list`・Vue の `:class`。`{…}` の式なら中の文字列を全部) は、
  `text-sm`・`bg-paper` のようなテーマのクラスは変数、`text-[1.0625rem]`・`bg-[#fff]` のような任意値は直書き (`text-[var(--x)]` は変数)。
  `text-<名前>` は、既定のサイズ名か `@theme` の `--text-<名前>` なら文字サイズ、それ以外は色
- T1: 性質ごとの変数の割合 (サイト全体とファイルごと)。T4: 直書きの多いファイルの順位。
  T5: 正規化すると同じか近い直書きの値 (`.85rem` と `0.85rem`、差が 0.5px 未満の `.74rem` と `.76rem`、`#fff` と `white`、ΔE 3 未満の色) と、そのファイル・行

終了コード: 0 = 指摘なし / 2 = T5 があるか、変数の割合が `--min-token-ratio` を下回る性質がある / 1 = 読めない (対象のファイルが無いときも)

## CI で使う

build したフォルダを styleruler が配って測り、repo に commit した基準 (`styleruler-baseline.json`) と比べて、新しいずれがあれば落とします。
GitHub Actions の例 (アプリの devDependencies に styleruler を入れておく):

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

- 基準の作り方: 最初は `--baseline` なしで測り (`styleruler --serve dist --sitemap /sitemap-index.xml --max-pages 0 --output styleruler-baseline.json`)、
  できた `styleruler-baseline.json` を commit してから、CI に `--baseline styleruler-baseline.json` を入れます。
  `--max-pages 0` は、CI の `--baseline` は sitemap のページを全部測るので、基準も全部のページで作るためです (既定の 30 で作ると、入らなかったページが CI で新しいページになり、前からあるずれで落ちます)。
  基準のファイルが無いと終了コード 1 です (自動では作りません)
- 基準の更新: ずれを直した・わざと変えたときは、CI の成果物 (`styleruler-result`) の JSON で `styleruler-baseline.json` を置き換えて commit します。
  CI は `--baseline` 付きで全部のページを測っているので、成果物の JSON はそのまま基準に使えます
- 記事を足したとき: 基準に無い新しいページも比べるので、新しい記事にだけある基準に無い 17px の本文や 1行 40 字超 (J3) で落ちます (sitemap のページは全部測ります)
- 注意: 書体・ブラウザの版が違うと1行の字数などが変わるので、基準は CI と同じ環境で作ります (手元の Mac で作った基準を CI で使うと、
  書体の違いで新しい指摘が出ることがあります。最初の基準も CI の成果物の JSON から作るのが確実です)。
  操作しないと出ない要素 (クリックの後に出る注記など) は測れません

終了コードと CI の成否:

- 0 = 基準から増えた値も新しい指摘も無い → 通す (前からあるずれでは落ちない)
- 2 = 増えた値か新しい指摘がある → 落とす (Markdown の「基準との比較」を見て直すか、わざとなら基準を更新する)
- 1 = 測れなかったページがある (`--serve` で 404 のパスも)・基準のファイルが無い/読めない・基準と同じページが無い・`<dir>` が無い・`--output` を書けない → 落とす (build・パス・基準のファイルを直す)

## 読むもの・書くもの

- 読むのは、指定した URL・ファイル・sitemap と `--baseline` の JSON だけです (`--serve` と `styleruler src` は `<dir>` の下のファイル)
- 書くのは `--output` のファイルだけです
- `--serve` は 127.0.0.1 だけで配ります (ほかの機械からは開けません)
- root は要りません
- 環境変数は読みません
- 測るページ (と sitemap) を開く以外に、外へは何も送りません (テレメトリはありません)

## 速さ

手元の Linux で、12 ページ × 2 幅が約 17 秒、46 ページ × 2 幅が約 70 秒でした (ページによって変わります)。

## 消し方

```
npm rm -g styleruler
```

Playwright のブラウザは `~/.cache/ms-playwright` に入ります。ほかで Playwright を使っていなければ、このフォルダも消してかまいません。

## 貢献

不具合と提案は [issue](https://github.com/kenimo49/styleruler/issues) で受け付けます。外からの PR は受け付けていません (直すのは作者が行います)。
手元でのテストの回し方は [CONTRIBUTING.md](CONTRIBUTING.md) に。脆弱性は issue でなく [SECURITY.md](SECURITY.md) の方法で知らせてください。

## License

MIT
